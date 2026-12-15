import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import * as tar from 'tar';
import { afterEach, describe, expect, it } from 'vitest';
import {
  downloadArchive,
  extractRepoArchive,
  extractSkillFromArchive,
  githubArchiveUrl,
  isSafeArchiveEntry,
  isSafeArchivePath,
} from '../../../src/core/archive.js';

function tempDir(prefix: string): string {
  mkdirSync(join(process.cwd(), 'tmp'), { recursive: true });
  return mkdtempSync(join(process.cwd(), 'tmp', prefix));
}

describe('archive path safety', () => {
  it('rejects traversal and absolute paths', () => {
    expect(isSafeArchivePath('../evil')).toBe(false);
    expect(isSafeArchivePath('/etc/passwd')).toBe(false);
    expect(isSafeArchivePath('C:/Windows/system32')).toBe(false);
    expect(isSafeArchivePath('skills/../../evil')).toBe(false);
    expect(isSafeArchivePath('skills/demo/SKILL.md')).toBe(true);
  });

  it('rejects symlink and hardlink entries', () => {
    expect(
      isSafeArchiveEntry({
        path: 'skills/demo/SKILL.md',
        type: 'SymbolicLink',
      }),
    ).toBe(false);
    expect(
      isSafeArchiveEntry({ path: 'skills/demo/SKILL.md', type: 'Link' }),
    ).toBe(false);
    expect(
      isSafeArchiveEntry({ path: 'skills/demo/SKILL.md', type: 'File' }),
    ).toBe(true);
  });

  it('builds a codeload URL only from a valid repo and commit', () => {
    expect(githubArchiveUrl('obra/superpowers', 'a'.repeat(40))).toBe(
      `https://codeload.github.com/obra/superpowers/tar.gz/${'a'.repeat(40)}`,
    );
    expect(() => githubArchiveUrl('../evil', 'a'.repeat(40))).toThrow();
    expect(() => githubArchiveUrl('obra/superpowers', 'main')).toThrow();
  });
});

describe('archive download and extraction', () => {
  let server: ReturnType<typeof createServer> | null = null;

  afterEach(() => {
    server?.close();
    server = null;
  });

  it('downloads a file from a local test server', async () => {
    const payload = Buffer.from('archive-bytes');
    server = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/gzip' });
      response.end(payload);
    });
    await new Promise<void>((resolve) =>
      server?.listen(0, '127.0.0.1', resolve),
    );
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('no port');
    const dir = tempDir('archive-download-');
    const path = join(dir, 'source.tar.gz');
    await downloadArchive(
      `http://127.0.0.1:${address.port}/source.tar.gz`,
      path,
      { allowInsecureLocalhost: true },
    );
    expect(readFileSync(path).toString()).toBe('archive-bytes');
  });

  it('extracts a skill from a repo-shaped archive', async () => {
    const source = tempDir('archive-source-');
    const repoRoot = join(source, 'repo-abc');
    mkdirSync(join(repoRoot, 'skills', 'demo'), { recursive: true });
    writeFileSync(
      join(repoRoot, 'skills', 'demo', 'SKILL.md'),
      '---\nname: demo\ndescription: demo\n---\n',
    );
    const archive = join(source, 'repo.tar.gz');
    await tar.c({ gzip: true, file: archive, cwd: source }, ['repo-abc']);

    const dest = tempDir('archive-dest-');
    const skillDir = await extractSkillFromArchive(
      archive,
      dest,
      'skills/demo',
    );
    expect(readFileSync(join(skillDir, 'SKILL.md'), 'utf8')).toContain(
      'name: demo',
    );
  });

  it('refuses a skill path that escapes the extraction dir', async () => {
    const source = tempDir('archive-source-');
    mkdirSync(join(source, 'repo-abc'), { recursive: true });
    const archive = join(source, 'repo.tar.gz');
    await tar.c({ gzip: true, file: archive, cwd: source }, ['repo-abc']);
    const dest = tempDir('archive-dest-');
    await expect(
      extractSkillFromArchive(archive, dest, '../outside'),
    ).rejects.toThrow(/skill path/i);
  });

  it('allows a large repository archive when the skill folder is small', async () => {
    const source = tempDir('archive-source-');
    const root = join(source, 'repo-abc');
    mkdirSync(join(root, 'skills', 'demo'), { recursive: true });
    writeFileSync(
      join(root, 'skills', 'demo', 'SKILL.md'),
      '---\nname: demo\ndescription: demo\n---\n',
    );
    for (let index = 0; index < 600; index += 1) {
      mkdirSync(join(root, 'filler'), { recursive: true });
      writeFileSync(join(root, 'filler', `file-${index}.txt`), 'x');
    }
    const archive = join(source, 'repo.tar.gz');
    await tar.c({ gzip: true, file: archive, cwd: source }, ['repo-abc']);
    const dest = tempDir('archive-dest-');
    const skillDir = await extractSkillFromArchive(
      archive,
      dest,
      'skills/demo',
    );
    expect(readFileSync(join(skillDir, 'SKILL.md'), 'utf8')).toContain(
      'name: demo',
    );
  }, 60_000);

  it('skips a symlink entry instead of rejecting the repository archive', async () => {
    const source = tempDir('archive-source-');
    const root = join(source, 'repo-abc');
    mkdirSync(join(root, 'skills', 'demo'), { recursive: true });
    writeFileSync(
      join(root, 'skills', 'demo', 'SKILL.md'),
      '---\nname: demo\ndescription: Demo\n---\n',
    );
    const outside = tempDir('archive-outside-');
    symlinkSync(outside, join(root, 'link'), 'junction');
    const archive = join(source, 'repo.tar.gz');
    await tar.c({ gzip: true, file: archive, cwd: source }, ['repo-abc']);
    const dest = tempDir('archive-dest-');
    await extractRepoArchive(archive, dest);
    expect(
      readFileSync(
        join(dest, 'repo-abc', 'skills', 'demo', 'SKILL.md'),
        'utf8',
      ),
    ).toContain('name: demo');
    expect(existsSync(join(dest, 'repo-abc', 'link'))).toBe(false);
  });
});
