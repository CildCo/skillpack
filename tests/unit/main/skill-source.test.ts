import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { addSkill } from '../../../src/core/install.js';
import {
  openSkillSource,
  resolveRevealTarget,
  resolveSkillSource,
} from '../../../src/main/skill-source.js';
import { makeTempHome } from '../../helpers/temp-home.js';

function makeSkill(home: string, name = 'demo-skill'): string {
  const dir = join(home, 'source', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: demo\n---\n`,
  );
  return dir;
}

describe('resolveSkillSource', () => {
  it('prefers the lock source when it still exists', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    await addSkill({ home, sourcePath: source, targetIds: ['claude'] });

    await expect(resolveSkillSource(home, 'demo-skill')).resolves.toEqual({
      dir: source,
      kind: 'source',
    });
  });

  it('falls back to the installed copy when the source is gone', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    await addSkill({ home, sourcePath: source, targetIds: ['claude'] });
    rmSync(source, { recursive: true, force: true });

    await expect(resolveSkillSource(home, 'demo-skill')).resolves.toEqual({
      dir: join(home, '.claude', 'skills', 'demo-skill'),
      kind: 'installed',
    });
  });

  it('returns null when neither the source nor an installed copy is usable', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    await addSkill({ home, sourcePath: source, targetIds: ['claude'] });
    rmSync(source, { recursive: true, force: true });
    rmSync(join(home, '.claude', 'skills', 'demo-skill'), {
      recursive: true,
      force: true,
    });

    await expect(resolveSkillSource(home, 'demo-skill')).resolves.toBeNull();
  });

  it('returns null for an unknown skill', async () => {
    const home = makeTempHome();
    await expect(resolveSkillSource(home, 'nope')).resolves.toBeNull();
  });
});

describe('openSkillSource', () => {
  it('passes the resolved directory to the opener', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    await addSkill({ home, sourcePath: source, targetIds: ['claude'] });
    const open = vi.fn().mockResolvedValue('');

    await openSkillSource(home, 'demo-skill', open);

    expect(open).toHaveBeenCalledWith(source);
  });

  it('throws when the skill cannot be resolved', async () => {
    const home = makeTempHome();
    await expect(
      openSkillSource(home, 'nope', vi.fn().mockResolvedValue('')),
    ).rejects.toThrow(/source unavailable/i);
  });

  it('throws when the opener reports an error', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    await addSkill({ home, sourcePath: source, targetIds: ['claude'] });

    await expect(
      openSkillSource(home, 'demo-skill', vi.fn().mockResolvedValue('denied')),
    ).rejects.toThrow(/denied/);
  });
});

describe('resolveRevealTarget', () => {
  it('returns a nested file inside the skill', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    mkdirSync(join(source, 'scripts'), { recursive: true });
    const file = join(source, 'scripts', 'run.sh');
    writeFileSync(file, 'echo hi');
    await addSkill({ home, sourcePath: source, targetIds: ['claude'] });

    const target = await resolveRevealTarget(
      home,
      'demo-skill',
      'scripts/run.sh',
    );
    expect(target.endsWith(join('scripts', 'run.sh'))).toBe(true);
  });

  it('rejects traversal and absolute paths', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    writeFileSync(join(home, 'secret.txt'), 'secret');
    await addSkill({ home, sourcePath: source, targetIds: ['claude'] });

    await expect(
      resolveRevealTarget(home, 'demo-skill', '../secret.txt'),
    ).rejects.toThrow(/outside/i);
    await expect(
      resolveRevealTarget(home, 'demo-skill', join(home, 'secret.txt')),
    ).rejects.toThrow(/outside/i);
    await expect(
      resolveRevealTarget(home, 'demo-skill', 'a\0b'),
    ).rejects.toThrow(/outside/i);
  });

  it('rejects a symlink that escapes the skill directory', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    const outside = join(home, 'outside');
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, 'secret.txt'), 'secret');
    await addSkill({ home, sourcePath: source, targetIds: ['claude'] });
    symlinkSync(outside, join(source, 'link'), 'junction');

    await expect(
      resolveRevealTarget(home, 'demo-skill', 'link/secret.txt'),
    ).rejects.toThrow(/outside/i);
  });

  it('rejects a missing file', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    await addSkill({ home, sourcePath: source, targetIds: ['claude'] });

    await expect(
      resolveRevealTarget(home, 'demo-skill', 'missing.txt'),
    ).rejects.toThrow(/not found/i);
  });
});
