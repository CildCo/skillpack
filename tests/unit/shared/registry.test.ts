import { describe, expect, it } from 'vitest';
import type { RegistryEntry } from '../../../src/core/types.js';
import {
  filterRegistryEntries,
  sortRegistryEntries,
} from '../../../src/shared/registry.js';

function entry(overrides: Partial<RegistryEntry>): RegistryEntry {
  return {
    id: 'a',
    name: 'alpha',
    description: 'Alpha skill',
    source: {
      repo: 'o/r',
      path: 'skills/alpha',
      ref: 'main',
      commit: 'a'.repeat(40),
      url: 'https://github.com/o/r',
      archiveUrl: `https://codeload.github.com/o/r/tar.gz/${'a'.repeat(40)}`,
    },
    license: 'MIT',
    stars: 10,
    lastCommit: '2026-12-01T00:00:00Z',
    categories: ['frontend'],
    compatibility: { claude: { support: 'native', tested: true } },
    audit: { high: 0, medium: 0, low: 0, top: [], scannedAt: 'x' },
    hash: 'b'.repeat(64),
    readmeExcerpt: 'x',
    tier: 'verified',
    kind: 'skill',
    hosts: ['claude'],
    files: [],
    ...overrides,
  };
}

describe('registry filtering', () => {
  const entries = [
    entry({ id: 'alpha', name: 'alpha', stars: 10 }),
    entry({
      id: 'beta',
      name: 'beta',
      description: 'Beta',
      stars: 50,
      tier: 'community',
      license: 'unknown',
      categories: ['backend'],
    }),
    entry({
      id: 'gamma',
      name: 'gamma',
      stars: 30,
      tier: 'official',
      compatibility: { codex: { support: 'native', tested: false } },
    }),
  ];

  it('filters by query, tier, agent, category, license, audit, and updated time', () => {
    expect(filterRegistryEntries(entries, { query: 'beta' })).toHaveLength(1);
    expect(
      filterRegistryEntries(entries, { tier: 'verified' }).map(
        (item) => item.id,
      ),
    ).toEqual(['alpha']);
    expect(filterRegistryEntries(entries, { agent: 'codex' })).toHaveLength(1);
    expect(
      filterRegistryEntries(entries, { category: 'backend' }),
    ).toHaveLength(1);
    expect(filterRegistryEntries(entries, { license: 'unknown' })).toHaveLength(
      1,
    );
    expect(
      filterRegistryEntries(entries, { audit: 'clean' }).map((item) => item.id),
    ).toEqual(['alpha', 'beta', 'gamma']);
    const old = entry({
      id: 'old',
      name: 'old',
      lastCommit: '2020-01-01T00:00:00Z',
    });
    expect(
      filterRegistryEntries([...entries, old], { updatedDays: 30 }).map(
        (item) => item.id,
      ),
    ).not.toContain('old');
  });

  it('matches source repository and source id in search', () => {
    const sourced = entry({
      id: 'pstack',
      name: 'pstack',
      description: 'agent workflows',
      sourceId: 'cursor-plugins',
      source: {
        ...entry({}).source,
        repo: 'cursor/plugins',
      },
    });
    expect(
      filterRegistryEntries([sourced], { query: 'cursor/plugins' }).map(
        (item) => item.id,
      ),
    ).toEqual(['pstack']);
    expect(
      filterRegistryEntries([sourced], { query: 'cursor-plugins' }).map(
        (item) => item.id,
      ),
    ).toEqual(['pstack']);
  });

  it('matches localized category labels in search', () => {
    const result = filterRegistryEntries(entries, {
      query: '设计',
      categoryLabels: { frontend: '设计' },
    });
    expect(result.map((item) => item.id)).toEqual(['alpha', 'gamma']);
  });

  it('sorts curated first, then updated, stars, and name', () => {
    expect(sortRegistryEntries(entries, 'curated')[0].tier).toBe('verified');
    expect(sortRegistryEntries(entries, 'stars')[0].id).toBe('beta');
    expect(sortRegistryEntries(entries, 'name')[0].name).toBe('alpha');
    expect(sortRegistryEntries(entries, 'updated')[0].lastCommit).toBe(
      '2026-12-01T00:00:00Z',
    );
  });
});
