import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hashSkillDir } from '../../../src/core/fs-utils.js';
import {
  buildFileManifest,
  verifyFileManifest,
  verifySkillDir,
} from '../../../src/core/registry-manifest.js';

describe('buildFileManifest', () => {
  it('lists every file with size and sha256, sorted by path', async () => {
    const dir = await mkdtemp(join(process.cwd(), 'tmp', 'manifest-'));
    await mkdir(join(dir, 'scripts'), { recursive: true });
    await writeFile(join(dir, 'SKILL.md'), 'abc');
    await writeFile(join(dir, 'scripts', 'run.sh'), 'echo hi');
    const files = await buildFileManifest(dir);
    expect(files.map((file) => file.path)).toEqual([
      'SKILL.md',
      'scripts/run.sh',
    ]);
    expect(files[0].size).toBe(3);
    expect(files[0].sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('rejects a directory whose file changed', async () => {
    const dir = await mkdtemp(join(process.cwd(), 'tmp', 'manifest-'));
    await writeFile(join(dir, 'SKILL.md'), 'abc');
    const files = await buildFileManifest(dir);
    await writeFile(join(dir, 'SKILL.md'), 'changed');
    await expect(verifyFileManifest(dir, files)).rejects.toThrow(
      'file hash mismatch: SKILL.md',
    );
  });

  it('rejects a directory with an extra file', async () => {
    const dir = await mkdtemp(join(process.cwd(), 'tmp', 'manifest-'));
    await writeFile(join(dir, 'SKILL.md'), 'abc');
    const files = await buildFileManifest(dir);
    await writeFile(join(dir, 'extra.txt'), 'x');
    await expect(verifyFileManifest(dir, files)).rejects.toThrow(
      'unexpected file: extra.txt',
    );
  });
});

describe('verifySkillDir', () => {
  it('falls back to the directory hash when the manifest is empty', async () => {
    const dir = await mkdtemp(join(process.cwd(), 'tmp', 'manifest-'));
    await writeFile(join(dir, 'SKILL.md'), 'abc');
    const hash = await hashSkillDir(dir);
    await expect(verifySkillDir(dir, { files: [], hash })).resolves.toBe(
      undefined,
    );
    await expect(
      verifySkillDir(dir, { files: [], hash: 'a'.repeat(64) }),
    ).rejects.toThrow('directory hash mismatch');
  });
});
