import { describe, expect, it } from 'vitest';
import type {
  InstalledPackage,
  InstalledSkill,
} from '../../../src/core/types.js';
import {
  filterInstalledOverview,
  sortInstalledOverview,
} from '../../../src/shared/installed.js';

function skill(overrides: Partial<InstalledSkill> = {}): InstalledSkill {
  return {
    name: 'skill',
    sourcePath: '/source',
    source: { kind: 'local', path: '/source' },
    hash: '1',
    targets: ['claude'],
    installedAt: '2026-12-01T00:00:00.000Z',
    status: 'ok',
    ...overrides,
  };
}

function pkg(overrides: Partial<InstalledPackage> = {}): InstalledPackage {
  return {
    id: 'pkg',
    name: 'Package',
    source: { repo: 'o/r' },
    skills: [skill({ name: 'inside-skill' })],
    targets: ['claude'],
    status: 'ok',
    installedAt: '2026-12-01T00:00:00.000Z',
    indexed: true,
    ...overrides,
  };
}

const overview = {
  packages: [
    pkg({
      id: 'alpha-pack',
      name: 'Alpha Pack',
      source: { repo: 'o/alpha' },
      description: 'Alpha package description',
      skills: [
        skill({
          name: 'alpha-skill',
          description: 'Alpha skill description',
          registrySkillId: 'alpha-skill',
        }),
      ],
      targets: ['claude'],
      installedAt: '2026-12-01T00:00:00.000Z',
    }),
    pkg({
      id: 'beta-pack',
      name: 'Beta Pack',
      source: { repo: 'o/beta' },
      skills: [skill({ name: 'beta-skill', status: 'drift' })],
      targets: ['codex'],
      status: 'drift',
      installedAt: '2026-12-10T00:00:00.000Z',
    }),
  ],
  localSkills: [
    skill({
      name: 'local-one',
      sourcePath: '/local/one',
      source: { kind: 'local', path: '/local/one' },
      targets: ['claude'],
      installedAt: '2026-12-02T00:00:00.000Z',
    }),
    skill({
      name: 'local-two',
      sourcePath: '/local/two',
      source: { kind: 'local', path: '/local/two' },
      targets: ['codex'],
      status: 'drift',
      installedAt: '2026-12-09T00:00:00.000Z',
    }),
  ],
};

describe('filterInstalledOverview', () => {
  it('matches package names, skill names, and repositories', () => {
    expect(
      filterInstalledOverview(overview, { query: 'alpha' }).packages.map(
        (item) => item.id,
      ),
    ).toEqual(['alpha-pack']);
    expect(
      filterInstalledOverview(overview, { query: 'beta-skill' }).packages.map(
        (item) => item.id,
      ),
    ).toEqual(['beta-pack']);
    expect(
      filterInstalledOverview(overview, { query: 'o/beta' }).packages.map(
        (item) => item.id,
      ),
    ).toEqual(['beta-pack']);
    expect(
      filterInstalledOverview(overview, { query: 'local-two' }).localSkills.map(
        (item) => item.name,
      ),
    ).toEqual(['local-two']);
  });

  it('filters packages and local skills by target and status', () => {
    const codex = filterInstalledOverview(overview, { target: 'codex' });
    expect(codex.packages.map((item) => item.id)).toEqual(['beta-pack']);
    expect(codex.localSkills.map((item) => item.name)).toEqual(['local-two']);

    const drift = filterInstalledOverview(overview, { status: 'drift' });
    expect(drift.packages.map((item) => item.id)).toEqual(['beta-pack']);
    expect(drift.localSkills.map((item) => item.name)).toEqual(['local-two']);
  });

  it('matches package and skill descriptions in both languages', () => {
    const byPackageTranslation = filterInstalledOverview(overview, {
      query: '阿尔法包',
      translations: { entries: { 'alpha-pack': '阿尔法包' }, skills: {} },
    });
    expect(byPackageTranslation.packages.map((item) => item.id)).toEqual([
      'alpha-pack',
    ]);

    const bySkillTranslation = filterInstalledOverview(overview, {
      query: '阿尔法技能',
      translations: { entries: {}, skills: { 'alpha-skill': '阿尔法技能' } },
    });
    expect(bySkillTranslation.packages.map((item) => item.id)).toEqual([
      'alpha-pack',
    ]);

    const byDescription = filterInstalledOverview(overview, {
      query: 'Alpha package description',
    });
    expect(byDescription.packages.map((item) => item.id)).toEqual([
      'alpha-pack',
    ]);
  });
});

describe('sortInstalledOverview', () => {
  it('sorts packages and local skills by name, install time, or status', () => {
    const byName = sortInstalledOverview(overview, 'name');
    expect(byName.packages.map((item) => item.id)).toEqual([
      'alpha-pack',
      'beta-pack',
    ]);
    expect(byName.localSkills.map((item) => item.name)).toEqual([
      'local-one',
      'local-two',
    ]);

    const byInstalled = sortInstalledOverview(overview, 'installed');
    expect(byInstalled.packages.map((item) => item.id)).toEqual([
      'beta-pack',
      'alpha-pack',
    ]);
    expect(byInstalled.localSkills.map((item) => item.name)).toEqual([
      'local-two',
      'local-one',
    ]);

    const byStatus = sortInstalledOverview(overview, 'status');
    expect(byStatus.packages.map((item) => item.id)).toEqual([
      'alpha-pack',
      'beta-pack',
    ]);
    expect(byStatus.localSkills.map((item) => item.name)).toEqual([
      'local-one',
      'local-two',
    ]);
  });
});
