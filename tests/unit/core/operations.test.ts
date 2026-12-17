import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addSkill } from '../../../src/core/install.js';
import {
  listInstalled,
  removeSkill,
  syncSkills,
} from '../../../src/core/operations.js';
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

describe('operations', () => {
  it('lists installed skills and detects drift', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    await addSkill({ home, sourcePath: source, targetIds: ['claude'] });
    const skills = await listInstalled({ home });
    expect(skills.find((skill) => skill.name === 'demo-skill')?.status).toBe(
      'ok',
    );
    writeFileSync(
      join(home, '.claude', 'skills', 'demo-skill', 'SKILL.md'),
      'changed',
    );
    const drifted = await listInstalled({ home });
    expect(drifted.find((skill) => skill.name === 'demo-skill')?.status).toBe(
      'drift',
    );
  });

  it('removes only target copies and the lock entry', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    await addSkill({ home, sourcePath: source, targetIds: ['claude'] });
    await removeSkill({
      home,
      name: 'demo-skill',
      targetIds: ['claude'],
      yes: true,
    });
    expect(readdirSync(join(home, '.claude', 'skills'))).not.toContain(
      'demo-skill',
    );
    expect(readdirSync(source)).toContain('SKILL.md');
  });

  it('refuses to remove without yes', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    await addSkill({ home, sourcePath: source, targetIds: ['claude'] });
    await expect(
      removeSkill({ home, name: 'demo-skill', targetIds: ['claude'] }),
    ).rejects.toThrow(/yes/);
  });

  it('sync check reports a missing target without writing', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    await addSkill({ home, sourcePath: source, targetIds: ['claude'] });
    rmSync(join(home, '.claude', 'skills', 'demo-skill'), {
      recursive: true,
      force: true,
    });
    const results = await syncSkills({
      home,
      targetIds: ['claude'],
      check: true,
    });
    expect(results.find((result) => result.targetId === 'claude')?.ok).toBe(
      false,
    );
    expect(readdirSync(join(home, '.claude', 'skills'))).not.toContain(
      'demo-skill',
    );
  });

  it('sync reports a missing source per skill instead of aborting', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    await addSkill({ home, sourcePath: source, targetIds: ['claude'] });
    rmSync(source, { recursive: true, force: true });
    const results = await syncSkills({ home, targetIds: ['claude'] });
    expect(results.find((result) => result.targetId === 'claude')?.ok).toBe(
      false,
    );
  });

  it('returns the lock source in listInstalled', async () => {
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
    const skills = await listInstalled({ home });
    expect(skills[0].source).toMatchObject({
      kind: 'github',
      registryId: 'obra-superpowers-brainstorming',
    });
  });

  it('reports a missing remote cache during sync instead of aborting', async () => {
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
    rmSync(source, { recursive: true, force: true });
    const results = await syncSkills({ home, targetIds: ['claude'] });
    const failed = results.find((result) => result.targetId === 'claude');
    expect(failed?.ok).toBe(false);
    expect(failed?.message).toMatch(/refresh/i);
  });

  it('syncs only the requested skill and its own targets', async () => {
    const home = makeTempHome();
    const alpha = makeSkill(home, 'alpha');
    const beta = makeSkill(home, 'beta');
    await addSkill({
      home,
      sourcePath: alpha,
      targetIds: ['claude', 'codex'],
    });
    await addSkill({ home, sourcePath: beta, targetIds: ['codex'] });

    const results = await syncSkills({
      home,
      skills: [{ name: 'alpha', targetIds: ['claude', 'codex'] }],
      check: true,
    });

    expect(new Set(results.map((result) => result.name))).toEqual(
      new Set(['alpha']),
    );
    expect(new Set(results.map((result) => result.targetId))).toEqual(
      new Set(['claude', 'codex']),
    );
  });

  it('skips a requested target the skill was not installed to', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    await addSkill({ home, sourcePath: source, targetIds: ['claude'] });

    const results = await syncSkills({
      home,
      skills: [{ name: 'demo-skill', targetIds: ['codex'] }],
      check: true,
    });

    expect(results).toEqual([]);
    expect(readdirSync(join(home, '.codex', 'skills'))).not.toContain(
      'demo-skill',
    );
  });

  it('returns nothing for an empty selection and reports unknown skills', async () => {
    const home = makeTempHome();
    await addSkill({
      home,
      sourcePath: makeSkill(home),
      targetIds: ['claude'],
    });

    await expect(
      syncSkills({ home, skills: [], check: true }),
    ).resolves.toEqual([]);
    await expect(
      syncSkills({ home, skills: [{ name: 'nope', targetIds: ['claude'] }] }),
    ).resolves.toEqual([
      {
        name: 'nope',
        targetId: 'claude',
        ok: false,
        message: 'skill not installed',
        drift: false,
      },
    ]);
  });

  it('preserves the content snapshot when syncing', async () => {
    const home = makeTempHome();
    const source = makeSkill(home);
    await addSkill({
      home,
      sourcePath: source,
      targetIds: ['claude'],
      content: {
        level: 'scripts',
        capabilities: {
          scripts: 1,
          hooks: 0,
          network: false,
          subprocess: false,
          env: false,
          writes: false,
          credentialPaths: false,
        },
        findings: [],
        summary: { review: 2, notice: 0, info: 0 },
        scannedAt: 'x',
        scannerVersion: 1,
      },
    });

    await syncSkills({
      home,
      skills: [{ name: 'demo-skill', targetIds: ['claude'] }],
    });

    const lock = JSON.parse(
      readFileSync(join(home, '.skillpack', 'lock.json'), 'utf8'),
    ) as {
      skills: Record<string, { content?: { summary: { review: number } } }>;
    };
    expect(lock.skills['demo-skill'].content?.summary.review).toBe(2);
  });
});

describe('renamed installs', () => {
  it('lists and removes a renamed install in its real directory', async () => {
    const home = makeTempHome();
    mkdirSync(join(home, '.claude', 'skills', 'shared-name'), {
      recursive: true,
    });
    writeFileSync(
      join(home, '.claude', 'skills', 'shared-name', 'SKILL.md'),
      'foreign',
    );

    const source = makeSkill(home, 'shared-name');
    const results = await addSkill({
      home,
      sourcePath: source,
      targetIds: ['claude'],
      force: true,
    });
    expect(results[0].renamed).toBe(true);
    const installName = results[0].installName as string;

    const list = await listInstalled({ home });
    const entry = list.find((item) => item.name === 'shared-name');
    expect(entry?.status).toBe('ok');

    await removeSkill({
      home,
      name: 'shared-name',
      targetIds: ['claude'],
      yes: true,
    });
    const dirs = readdirSync(join(home, '.claude', 'skills'));
    expect(dirs).toContain('shared-name');
    expect(dirs).not.toContain(installName);
  });
});
