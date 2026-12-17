import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addSkill } from '../../../src/core/install.js';
import { readLock } from '../../../src/core/lockfile.js';
import { syncSkills } from '../../../src/core/operations.js';
import { opsLockPath } from '../../../src/core/process-lock.js';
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

describe('addSkill', () => {
  it('installs into selected targets and writes the lockfile', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    const results = await addSkill({
      home,
      sourcePath: source,
      targetIds: ['claude', 'codex'],
    });
    expect(results.every((result) => result.ok)).toBe(true);
    expect(readdirSync(join(home, '.claude', 'skills'))).toContain(
      'demo-skill',
    );
    expect(readdirSync(join(home, '.codex', 'skills'))).toContain('demo-skill');
    const lock = await readLock(home);
    expect(lock.skills['demo-skill'].targets).toEqual(['claude', 'codex']);
  });

  it('renames a same-named skill from another source instead of overwriting', async () => {
    const home = makeTempHome();
    const first = makeSkill(home, 'shared-name');
    await addSkill({ home, sourcePath: first, targetIds: ['claude'] });
    const second = join(home, 'other', 'shared-name');
    mkdirSync(second, { recursive: true });
    writeFileSync(
      join(second, 'SKILL.md'),
      '---\nname: shared-name\ndescription: other\n---\n',
    );
    const results = await addSkill({
      home,
      sourcePath: second,
      targetIds: ['claude'],
      force: true,
    });
    expect(results[0].renamed).toBe(true);
    const installed = readdirSync(join(home, '.claude', 'skills'));
    expect(installed).toContain('shared-name');
    expect(
      installed.some((name) => /^shared-name--[0-9a-f]{8}$/.test(name)),
    ).toBe(true);
    const lock = await readLock(home);
    expect(
      Object.keys(lock.skills).filter((key) => key.startsWith('shared-name')),
    ).toHaveLength(2);
  });

  it('skips an identical reinstall and requires force for a different hash', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    await addSkill({ home, sourcePath: source, targetIds: ['claude'] });
    const again = await addSkill({
      home,
      sourcePath: source,
      targetIds: ['claude'],
    });
    expect(again[0].action).toBe('skipped');
    writeFileSync(
      join(source, 'SKILL.md'),
      '---\nname: demo-skill\ndescription: changed\n---\n',
    );
    await expect(
      addSkill({ home, sourcePath: source, targetIds: ['claude'] }),
    ).rejects.toThrow(/force/);
    const forced = await addSkill({
      home,
      sourcePath: source,
      targetIds: ['claude'],
      force: true,
    });
    expect(forced[0].action).toBe('installed');
    expect(forced[0].renamed).toBe(false);
    expect(readdirSync(join(home, '.claude', 'skills'))).toEqual([
      'demo-skill',
    ]);
    expect(
      readFileSync(
        join(home, '.claude', 'skills', 'demo-skill', 'SKILL.md'),
        'utf8',
      ),
    ).toContain('changed');
  });

  it('installs to a newly selected target on a second add', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    await addSkill({ home, sourcePath: source, targetIds: ['claude'] });
    const results = await addSkill({
      home,
      sourcePath: source,
      targetIds: ['codex'],
    });
    expect(results[0].action).toBe('installed');
    expect(readdirSync(join(home, '.codex', 'skills'))).toContain('demo-skill');
  });

  it('installs into a custom target from config', async () => {
    const home = makeTempHome();
    const customDir = join(home, 'custom-skills');
    mkdirSync(customDir);
    const { saveConfig } = await import('../../../src/core/config.js');
    await saveConfig(home, {
      targets: { mytool: { skillsDir: customDir, enabled: true } },
    });
    const source = makeSkill(home);
    const results = await addSkill({
      home,
      sourcePath: source,
      targetIds: ['mytool'],
    });
    expect(results[0].ok).toBe(true);
    expect(readdirSync(customDir)).toContain('demo-skill');
  });

  it('rejects a skill named .system before it reaches Codex', async () => {
    const home = makeTempHome();
    const source = makeSkill(home, '.system');
    await expect(
      addSkill({ home, sourcePath: source, targetIds: ['codex'] }),
    ).rejects.toThrow(/name/);
  });

  it('records only successful targets when one target fails', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    rmSync(join(home, '.gemini', 'skills'), {
      recursive: true,
      force: true,
    });
    mkdirSync(join(home, '.gemini'), { recursive: true });
    writeFileSync(join(home, '.gemini', 'skills'), 'not a dir');
    const results = await addSkill({
      home,
      sourcePath: source,
      targetIds: ['claude', 'gemini'],
    });
    expect(results.find((result) => result.targetId === 'claude')?.ok).toBe(
      true,
    );
    expect(results.find((result) => result.targetId === 'gemini')?.ok).toBe(
      false,
    );
    const lock = await readLock(home);
    expect(lock.skills['demo-skill'].targets).toEqual(['claude']);
  });

  it('writes the provided source into the lockfile', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    await addSkill({
      home,
      sourcePath: source,
      targetIds: ['claude'],
      source: {
        kind: 'github',
        repo: 'obra/superpowers',
        path: 'skills/brainstorming',
        commit: 'a'.repeat(40),
        registryId: 'obra-superpowers-brainstorming',
        url: 'https://github.com/obra/superpowers',
      },
    });
    const lock = await readLock(home);
    expect(lock.skills['demo-skill'].source).toMatchObject({
      kind: 'github',
      registryId: 'obra-superpowers-brainstorming',
    });
  });

  it('takes over a stale operation lock before installing', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    mkdirSync(join(home, '.skillpack'), { recursive: true });
    writeFileSync(
      opsLockPath(home),
      `${JSON.stringify({
        token: 'stale',
        pid: 999999,
        host: hostname(),
        startedAt: new Date(0).toISOString(),
      })}\n`,
    );
    const results = await addSkill({
      home,
      sourcePath: source,
      targetIds: ['claude'],
    });
    expect(results.every((result) => result.ok)).toBe(true);
    expect(existsSync(opsLockPath(home))).toBe(false);
  });

  it('replaces a changed local skill across all installed targets', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    await addSkill({
      home,
      sourcePath: source,
      targetIds: ['claude', 'codex'],
    });
    writeFileSync(
      join(source, 'SKILL.md'),
      '---\nname: demo-skill\ndescription: changed\n---\n',
    );
    const results = await addSkill({
      home,
      sourcePath: source,
      targetIds: ['claude'],
      force: true,
    });
    expect(results.every((result) => result.ok)).toBe(true);
    expect(results.some((result) => result.targetId === 'codex')).toBe(true);
    const lock = await readLock(home);
    expect(lock.skills['demo-skill'].targets).toEqual(['claude', 'codex']);
    for (const target of ['.claude', '.codex']) {
      expect(
        readFileSync(
          join(home, target, 'skills', 'demo-skill', 'SKILL.md'),
          'utf8',
        ),
      ).toContain('changed');
    }
  });

  it('drops a failed old target from the lock on replace', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    await addSkill({
      home,
      sourcePath: source,
      targetIds: ['claude', 'codex'],
    });
    rmSync(join(home, '.codex', 'skills'), { recursive: true, force: true });
    writeFileSync(join(home, '.codex', 'skills'), 'not a directory');
    writeFileSync(
      join(source, 'SKILL.md'),
      '---\nname: demo-skill\ndescription: changed\n---\n',
    );
    const results = await addSkill({
      home,
      sourcePath: source,
      targetIds: ['claude'],
      force: true,
    });
    expect(
      results.some((result) => result.targetId === 'codex' && !result.ok),
    ).toBe(true);
    const lock = await readLock(home);
    expect(lock.skills['demo-skill'].targets).toEqual(['claude']);
  });

  it('keeps a foreign same-name skill when replacing a renamed install', async () => {
    const home = makeTempHome();
    const first = makeSkill(home, 'shared-name');
    await addSkill({ home, sourcePath: first, targetIds: ['claude'] });
    const foreignPath = join(
      home,
      '.claude',
      'skills',
      'shared-name',
      'SKILL.md',
    );
    const foreignBefore = readFileSync(foreignPath, 'utf8');

    const second = join(home, 'other', 'shared-name');
    mkdirSync(second, { recursive: true });
    writeFileSync(
      join(second, 'SKILL.md'),
      '---\nname: shared-name\ndescription: other\n---\n',
    );
    const firstOther = await addSkill({
      home,
      sourcePath: second,
      targetIds: ['claude'],
      force: true,
    });
    const installName = firstOther[0].installName as string;
    expect(firstOther[0].renamed).toBe(true);
    expect(installName).not.toBe('shared-name');

    writeFileSync(
      join(second, 'SKILL.md'),
      '---\nname: shared-name\ndescription: other changed\n---\n',
    );
    const replaced = await addSkill({
      home,
      sourcePath: second,
      targetIds: ['claude'],
      force: true,
    });
    expect(replaced[0].ok).toBe(true);
    expect(replaced[0].installName).toBe(installName);
    expect(replaced[0].renamed).toBe(true);
    expect(readFileSync(foreignPath, 'utf8')).toBe(foreignBefore);
    expect(
      readFileSync(
        join(home, '.claude', 'skills', installName, 'SKILL.md'),
        'utf8',
      ),
    ).toContain('other changed');
  });

  it('repairs a tampered copy in place when the source hash is unchanged', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    await addSkill({ home, sourcePath: source, targetIds: ['claude'] });
    const installedPath = join(
      home,
      '.claude',
      'skills',
      'demo-skill',
      'SKILL.md',
    );
    writeFileSync(installedPath, 'tampered');
    await syncSkills({
      home,
      skills: [{ name: 'demo-skill', targetIds: ['claude'] }],
    });
    expect(readdirSync(join(home, '.claude', 'skills'))).toEqual([
      'demo-skill',
    ]);
    expect(readFileSync(installedPath, 'utf8')).toContain('description: demo');
  });

  it('syncs all installed targets when the local source hash changed', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    await addSkill({
      home,
      sourcePath: source,
      targetIds: ['claude', 'codex'],
    });
    writeFileSync(
      join(source, 'SKILL.md'),
      '---\nname: demo-skill\ndescription: synced\n---\n',
    );
    const results = await syncSkills({
      home,
      targetIds: ['claude'],
      check: false,
    });
    expect(results.every((result) => result.ok)).toBe(true);
    expect(results.map((result) => result.targetId).sort()).toEqual([
      'claude',
      'codex',
    ]);
    expect(results.every((result) => !result.drift)).toBe(true);
  });

  it('reports drift only for tampered targets when the local source hash changed', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    await addSkill({
      home,
      sourcePath: source,
      targetIds: ['claude', 'codex'],
    });
    writeFileSync(
      join(home, '.codex', 'skills', 'demo-skill', 'SKILL.md'),
      'tampered local copy',
    );
    writeFileSync(
      join(source, 'SKILL.md'),
      '---\nname: demo-skill\ndescription: synced again\n---\n',
    );
    const results = await syncSkills({ home, check: false });
    expect(results.find((r) => r.targetId === 'claude')?.drift).toBe(false);
    expect(results.find((r) => r.targetId === 'codex')?.drift).toBe(true);
    for (const target of ['.claude', '.codex']) {
      expect(
        readFileSync(
          join(home, target, 'skills', 'demo-skill', 'SKILL.md'),
          'utf8',
        ),
      ).toContain('synced again');
    }
  });
});
