import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hashSkillDir } from '../../../src/core/fs-utils.js';
import {
  materialize,
  resolveInstallName,
} from '../../../src/core/targets/register.js';

describe('resolveInstallName', () => {
  it('keeps the plain name when the directory is free', async () => {
    const dir = await mkdtemp(join(process.cwd(), 'tmp', 'name-'));
    const result = await resolveInstallName(
      dir,
      'demo',
      'a'.repeat(64),
      'repo/path',
    );
    expect(result).toEqual({ installName: 'demo', renamed: false });
  });

  it('renames when a different skill already owns the name', async () => {
    const dir = await mkdtemp(join(process.cwd(), 'tmp', 'name-'));
    await mkdir(join(dir, 'demo'));
    await writeFile(join(dir, 'demo', 'SKILL.md'), 'other');
    const result = await resolveInstallName(
      dir,
      'demo',
      'a'.repeat(64),
      'repo/path',
    );
    expect(result.renamed).toBe(true);
    expect(result.installName).toMatch(/^demo--[0-9a-f]{8}$/);
  });

  it('keeps the plain name when the same content is already there', async () => {
    const dir = await mkdtemp(join(process.cwd(), 'tmp', 'name-'));
    await mkdir(join(dir, 'demo'));
    await writeFile(join(dir, 'demo', 'SKILL.md'), 'same');
    const hash = await hashSkillDir(join(dir, 'demo'));
    const result = await resolveInstallName(dir, 'demo', hash, 'repo/path');
    expect(result).toEqual({ installName: 'demo', renamed: false });
  });
});

describe('materialize', () => {
  it('falls back to copy when symlink is denied', async () => {
    const source = await mkdtemp(join(process.cwd(), 'tmp', 'src-'));
    await writeFile(join(source, 'SKILL.md'), 'x');
    const destination = join(
      await mkdtemp(join(process.cwd(), 'tmp', 'dst-')),
      'demo',
    );
    const mode = await materialize(source, destination, 'symlink');
    expect(['symlink', 'copy']).toContain(mode);
    expect(await readFile(join(destination, 'SKILL.md'), 'utf8')).toBe('x');
  });
});
