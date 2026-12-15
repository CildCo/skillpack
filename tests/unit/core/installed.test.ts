import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addSkill } from '../../../src/core/install.js';
import { listInstalledPackages } from '../../../src/core/installed.js';
import { readLock, writeLock } from '../../../src/core/lockfile.js';
import type {
  ContentProfile,
  RegistryEntry,
  RegistrySkill,
} from '../../../src/core/types.js';
import { makeTempHome } from '../../helpers/temp-home.js';

function makeSkill(home: string, name: string): string {
  const dir = join(home, 'source', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: demo\n---\n`,
  );
  return dir;
}

function registrySkill(id: string, name: string, path: string): RegistrySkill {
  return {
    id,
    name,
    description: `${name} description`,
    path,
    hash: 'a'.repeat(64),
    files: [],
  } as RegistrySkill;
}

function packageEntry(overrides: Partial<RegistryEntry> = {}): RegistryEntry {
  return {
    id: 'pkg-one',
    name: 'Package One',
    description: 'Demo package',
    version: '1.2.3',
    source: {
      repo: 'o/r',
      path: 'packages/one',
      ref: 'main',
      commit: 'a'.repeat(40),
      url: 'https://github.com/o/r',
      archiveUrl: '',
    },
    license: 'MIT',
    stars: 1,
    lastCommit: '2026-12-10T00:00:00Z',
    categories: [],
    compatibility: {},
    hash: 'b'.repeat(64),
    readmeExcerpt: '',
    tier: 'official',
    kind: 'package',
    hosts: ['claude'],
    files: [],
    skills: [
      registrySkill('pkg-one-alpha', 'alpha', 'packages/one/skills/alpha'),
      registrySkill('pkg-one-beta', 'beta', 'packages/one/skills/beta'),
    ],
    ...overrides,
  } as RegistryEntry;
}

function githubSource(
  name: string,
  registryId = 'pkg-one',
  path = `packages/one/skills/${name}`,
) {
  return {
    kind: 'github' as const,
    repo: 'o/r',
    path,
    commit: 'a'.repeat(40),
    registryId,
    url: `https://github.com/o/r/tree/${'a'.repeat(40)}/${path}`,
  };
}

const scripts: ContentProfile = {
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
  summary: { review: 0, notice: 0, info: 0 },
  scannedAt: '2026-12-14T00:00:00Z',
  scannerVersion: 1,
};

describe('listInstalledPackages', () => {
  it('groups installed skills by registry package and keeps local skills separate', async () => {
    const home = makeTempHome();
    const alpha = makeSkill(home, 'alpha');
    const beta = makeSkill(home, 'beta');
    const local = makeSkill(home, 'local-one');
    await addSkill({
      home,
      sourcePath: alpha,
      source: githubSource('alpha'),
      targetIds: ['claude'],
      content: scripts,
    });
    await addSkill({
      home,
      sourcePath: beta,
      source: githubSource('beta'),
      targetIds: ['claude', 'codex'],
    });
    await addSkill({
      home,
      sourcePath: local,
      targetIds: ['claude'],
    });

    const overview = await listInstalledPackages({
      home,
      entries: [packageEntry()],
    });
    expect(overview.localSkills.map((skill) => skill.name)).toEqual([
      'local-one',
    ]);
    expect(overview.localSkills[0].description).toBe('demo');
    expect(overview.packages).toHaveLength(1);
    const pkg = overview.packages[0];
    expect(pkg.id).toBe('pkg-one');
    expect(pkg.name).toBe('Package One');
    expect(pkg.version).toBe('1.2.3');
    expect(pkg.description).toBe('Demo package');
    expect(pkg.totalSkills).toBe(2);
    expect(pkg.skills.map((skill) => skill.name)).toEqual(['alpha', 'beta']);
    expect(pkg.skills[0].registrySkillId).toBe('pkg-one-alpha');
    expect(pkg.skills[0].description).toBe('alpha description');
    expect(pkg.skills[1].registrySkillId).toBe('pkg-one-beta');
    expect(pkg.skills[1].description).toBe('beta description');
    expect(pkg.targets.sort()).toEqual(['claude', 'codex']);
    expect(pkg.status).toBe('ok');
    expect(pkg.content?.level).toBe('scripts');
    expect(pkg.source.repo).toBe('o/r');
    expect(pkg.indexed).toBe(true);
    expect(pkg.installedAt).toBe(pkg.skills[1].installedAt);
  });

  it('merges every installed skill check result into the package content', async () => {
    const home = makeTempHome();
    const alpha = makeSkill(home, 'alpha');
    const beta = makeSkill(home, 'beta');
    const docs: ContentProfile = {
      ...scripts,
      level: 'docs',
      capabilities: {
        ...scripts.capabilities,
        scripts: 0,
      },
      findings: [
        {
          ruleId: 'instruction-override',
          category: 'instruction',
          attention: 'notice',
          confidence: 'medium',
          file: 'SKILL.md',
          line: 1,
          snippet: 'note',
          scope: 'docs',
        },
      ],
      summary: { review: 0, notice: 1, info: 0 },
    };
    const risky: ContentProfile = {
      ...scripts,
      findings: [
        {
          ruleId: 'exec-pipe-shell',
          category: 'execution',
          attention: 'review',
          confidence: 'high',
          file: 'scripts/install.sh',
          line: 2,
          snippet: 'curl x | sh',
          scope: 'script',
        },
      ],
      summary: { review: 1, notice: 0, info: 0 },
    };
    await addSkill({
      home,
      sourcePath: alpha,
      source: githubSource('alpha'),
      targetIds: ['claude'],
      content: docs,
    });
    await addSkill({
      home,
      sourcePath: beta,
      source: githubSource('beta'),
      targetIds: ['claude'],
      content: risky,
    });
    const overview = await listInstalledPackages({
      home,
      entries: [packageEntry()],
    });
    const pkg = overview.packages[0];
    expect(pkg.content?.level).toBe('scripts');
    expect(pkg.content?.summary).toEqual({ review: 1, notice: 1, info: 0 });
    expect(pkg.content?.findings).toHaveLength(2);
    expect(pkg.content?.findings.map((item) => item.skillId).sort()).toEqual([
      'alpha',
      'beta',
    ]);
  });

  it('resolves legacy skill registry ids to their package', async () => {
    const home = makeTempHome();
    const alpha = makeSkill(home, 'alpha');
    await addSkill({
      home,
      sourcePath: alpha,
      source: githubSource('alpha', 'pkg-one-alpha'),
      targetIds: ['claude'],
    });
    const overview = await listInstalledPackages({
      home,
      entries: [packageEntry()],
    });
    expect(overview.packages).toHaveLength(1);
    expect(overview.packages[0].id).toBe('pkg-one');
    expect(overview.packages[0].skills[0].name).toBe('alpha');
  });

  it('includes component-only packages and marks drift', async () => {
    const home = makeTempHome();
    const alpha = makeSkill(home, 'alpha');
    await addSkill({
      home,
      sourcePath: alpha,
      source: githubSource('alpha'),
      targetIds: ['claude'],
    });
    writeFileSync(
      join(home, '.claude', 'skills', 'alpha', 'SKILL.md'),
      'changed',
    );
    const lock = await readLock(home);
    lock.packages = {
      'pkg-components': {
        id: 'pkg-components',
        entryId: 'pkg-components',
        name: 'Components Only',
        runtimePath: '/runtime',
        files: [
          {
            targetId: 'claude',
            path: '/cmd/a.md',
            kind: 'command',
          },
          {
            targetId: 'codex',
            path: '/prompt/b.md',
            kind: 'command',
          },
          {
            targetId: 'claude',
            path: '/agent/c.md',
            kind: 'agent',
          },
        ],
        hooks: {
          settingsPath: '/settings.json',
          backupPath: '/backup.json',
          added: { SessionStart: [{}] },
        },
        installedAt: '2026-12-13T00:00:00Z',
      },
    };
    await writeLock(home, lock);

    const overview = await listInstalledPackages({
      home,
      entries: [packageEntry()],
    });
    expect(overview.packages.map((pkg) => pkg.id)).toEqual([
      'pkg-components',
      'pkg-one',
    ]);
    const componentPkg = overview.packages.find(
      (pkg) => pkg.id === 'pkg-components',
    );
    expect(componentPkg?.indexed).toBe(false);
    expect(componentPkg?.name).toBe('Components Only');
    expect(componentPkg?.skills).toEqual([]);
    expect(componentPkg?.components).toEqual({
      commands: 2,
      agents: 1,
      hooks: ['SessionStart'],
      targets: ['claude', 'codex'],
      installedAt: '2026-12-13T00:00:00Z',
    });
    expect(componentPkg?.installedAt).toBe('2026-12-13T00:00:00Z');

    const installed = overview.packages.find((pkg) => pkg.id === 'pkg-one');
    expect(installed?.status).toBe('drift');
  });
});
