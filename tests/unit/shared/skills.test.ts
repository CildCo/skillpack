import { describe, expect, it } from 'vitest';
import type { InstalledSkill } from '../../../src/core/types';
import {
  filterInstalledSkills,
  sortInstalledSkills,
} from '../../../src/shared/skills';

function skill(overrides: Partial<InstalledSkill> = {}): InstalledSkill {
  return {
    name: 'alpha',
    sourcePath: '/cache/alpha',
    source: { kind: 'local', path: '/cache/alpha' },
    hash: 'h',
    targets: ['claude'],
    installedAt: '2026-12-01T00:00:00.000Z',
    status: 'ok',
    ...overrides,
  };
}

describe('filterInstalledSkills', () => {
  const rows = [
    skill({ name: 'alpha', targets: ['claude'] }),
    skill({
      name: 'beta',
      targets: ['codex'],
      status: 'drift',
      source: {
        kind: 'github',
        repo: 'obra/superpowers',
        path: 'skills/beta',
        commit: 'a',
        registryId: 'obra-beta',
        url: 'https://github.com/obra/superpowers',
      },
    }),
    skill({
      name: 'gamma',
      sourcePath: '/cache/gamma',
      source: { kind: 'local', path: '/cache/gamma' },
      targets: ['claude'],
      status: 'unmanaged',
    }),
  ];

  it('matches name, github repo/path, and target id', () => {
    expect(
      filterInstalledSkills(rows, { query: 'alp' }).map((item) => item.name),
    ).toEqual(['alpha']);
    expect(
      filterInstalledSkills(rows, { query: 'obra/superpowers' }).map(
        (item) => item.name,
      ),
    ).toEqual(['beta']);
    expect(
      filterInstalledSkills(rows, { query: 'codex' }).map((item) => item.name),
    ).toEqual(['beta']);
  });

  it('filters by target and status', () => {
    expect(
      filterInstalledSkills(rows, { target: 'claude' }).map(
        (item) => item.name,
      ),
    ).toEqual(['alpha', 'gamma']);
    expect(
      filterInstalledSkills(rows, { status: 'drift' }).map((item) => item.name),
    ).toEqual(['beta']);
    expect(
      filterInstalledSkills(rows, { status: 'ok' }).map((item) => item.name),
    ).toEqual(['alpha']);
  });

  it('returns everything for an empty query', () => {
    expect(filterInstalledSkills(rows, {})).toHaveLength(3);
  });
});

describe('sortInstalledSkills', () => {
  it('sorts by name, install date, and status', () => {
    const rows = [
      skill({ name: 'b', installedAt: '2026-12-01T00:00:00.000Z' }),
      skill({ name: 'a', installedAt: '2026-12-03T00:00:00.000Z' }),
      skill({
        name: 'c',
        installedAt: '2026-12-02T00:00:00.000Z',
        status: 'drift',
      }),
    ];
    expect(sortInstalledSkills(rows, 'name').map((item) => item.name)).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(
      sortInstalledSkills(rows, 'installed').map((item) => item.name),
    ).toEqual(['a', 'c', 'b']);
    expect(
      sortInstalledSkills(rows, 'status').map((item) => item.name),
    ).toEqual(['a', 'b', 'c']);
  });

  it('does not mutate the input', () => {
    const rows = [skill({ name: 'b' }), skill({ name: 'a' })];
    sortInstalledSkills(rows, 'name');
    expect(rows.map((item) => item.name)).toEqual(['b', 'a']);
  });
});
