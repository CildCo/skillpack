import { createHash } from 'node:crypto';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  hashSkillDir,
  readManifest,
  validateSkillDir,
} from '../../../src/core/manifest.js';
import { makeTempHome } from '../../helpers/temp-home.js';

const fixture = (name: string) =>
  join(process.cwd(), 'tests', 'fixtures', 'skills', name);

describe('readManifest', () => {
  it('reads name and description from frontmatter', async () => {
    const manifest = await readManifest(fixture('valid'));
    expect(manifest.name).toBe('demo-skill');
    expect(manifest.description).toContain('demo skill');
  });

  it('rejects an empty name or description', async () => {
    await expect(readManifest(fixture('bad-frontmatter'))).rejects.toThrow(
      /name/,
    );
  });
});

describe('validateSkillDir', () => {
  it('accepts a valid skill', async () => {
    await expect(validateSkillDir(fixture('valid'))).resolves.toMatchObject({
      name: 'demo-skill',
    });
  });

  it('rejects a missing SKILL.md', async () => {
    const home = makeTempHome();
    mkdirSync(join(home, 'empty-skill'));
    await expect(validateSkillDir(join(home, 'empty-skill'))).rejects.toThrow(
      /SKILL\.md/,
    );
  });

  it('rejects a symlink inside the skill', async () => {
    const home = makeTempHome();
    const skill = join(home, 'symlink-skill');
    mkdirSync(skill);
    writeFileSync(
      join(skill, 'SKILL.md'),
      '---\nname: linked\ndescription: linked\n---\n',
    );
    const outside = join(home, 'outside-dir');
    mkdirSync(outside);
    const linkPath = join(skill, 'linked-dir');
    if (process.platform === 'win32') {
      symlinkSync(outside, linkPath, 'junction');
    } else {
      symlinkSync(outside, linkPath);
    }
    await expect(validateSkillDir(skill)).rejects.toThrow(/symbolic link/i);
  });
});

describe('hashSkillDir', () => {
  it('is stable and changes with content', async () => {
    const first = await hashSkillDir(fixture('valid'));
    const second = await hashSkillDir(fixture('valid'));
    expect(first).toBe(second);
    const home = makeTempHome();
    const skill = join(home, 'hash-skill');
    mkdirSync(skill);
    writeFileSync(
      join(skill, 'SKILL.md'),
      '---\nname: hash\ndescription: hash\n---\nA\n',
    );
    const before = await hashSkillDir(skill);
    writeFileSync(
      join(skill, 'SKILL.md'),
      '---\nname: hash\ndescription: hash\n---\nB\n',
    );
    expect(await hashSkillDir(skill)).not.toBe(before);
  });

  it('hashes relative paths with forward slashes', async () => {
    const home = makeTempHome();
    const skill = join(home, 'hash-forward');
    mkdirSync(join(skill, 'scripts'), { recursive: true });
    writeFileSync(join(skill, 'SKILL.md'), 'abc');
    writeFileSync(join(skill, 'scripts', 'run.sh'), 'echo hi');
    const expected = createHash('sha256')
      .update('SKILL.md')
      .update('\0')
      .update('abc')
      .update('\0')
      .update('scripts/run.sh')
      .update('\0')
      .update('echo hi')
      .update('\0')
      .digest('hex');
    expect(await hashSkillDir(skill)).toBe(expected);
  });
});
