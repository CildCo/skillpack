import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { extractRepoArchive } from '../../../src/core/archive.js';
import { GitHubFetcher } from '../../../src/core/github-fetcher.js';

function tempDir(prefix: string): string {
  mkdirSync(join(process.cwd(), 'tmp'), { recursive: true });
  return mkdtempSync(join(process.cwd(), 'tmp', prefix));
}

function git(cwd: string, args: string[]): void {
  execFileSync('git', args, { cwd, stdio: 'ignore' });
}

describe('GitHubFetcher sparse archive', () => {
  it('fetches only skill directories from a large repository', async () => {
    const repo = tempDir('sparse-repo-');
    mkdirSync(join(repo, 'skills', 'demo'), { recursive: true });
    writeFileSync(
      join(repo, 'skills', 'demo', 'SKILL.md'),
      '---\nname: demo\ndescription: Demo\n---\n',
    );
    writeFileSync(join(repo, 'skills', 'demo', 'helper.txt'), 'helper');
    writeFileSync(join(repo, 'unrelated.bin'), 'x'.repeat(1024 * 1024));
    git(repo, ['init', '-b', 'main']);
    git(repo, ['config', 'user.email', 'test@example.test']);
    git(repo, ['config', 'user.name', 'Test']);
    git(repo, ['add', '.']);
    git(repo, ['commit', '-m', 'seed']);

    const fetcher = new GitHubFetcher();
    const archive = await fetcher.fetchSparseArchive(
      'example/demo',
      'main',
      undefined,
      { repoUrl: pathToFileURL(repo).href },
    );
    const dest = tempDir('sparse-dest-');
    await extractRepoArchive(archive, dest);
    expect(existsSync(join(dest, 'demo', 'skills', 'demo', 'SKILL.md'))).toBe(
      true,
    );
    expect(existsSync(join(dest, 'demo', 'skills', 'demo', 'helper.txt'))).toBe(
      true,
    );
    expect(existsSync(join(dest, 'demo', 'unrelated.bin'))).toBe(false);
    expect(existsSync(archive)).toBe(true);
    await fetcher.cleanup();
    expect(existsSync(archive)).toBe(false);
  });
});
