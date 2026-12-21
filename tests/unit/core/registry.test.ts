import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseRegistryIndex,
  registryCachePath,
  registryMetaPath,
  registrySourceCacheDir,
} from '../../../src/core/registry.js';

function entry(overrides: Record<string, unknown> = {}) {
  return {
    id: 'obra-superpowers-brainstorming',
    name: 'brainstorming',
    description: 'Turn ideas into designs',
    source: {
      repo: 'obra/superpowers',
      path: 'skills/brainstorming',
      ref: 'main',
      commit: 'a'.repeat(40),
      url: `https://github.com/obra/superpowers/tree/${'a'.repeat(40)}/skills/brainstorming`,
      archiveUrl: `https://codeload.github.com/obra/superpowers/tar.gz/${'a'.repeat(40)}`,
    },
    license: 'MIT',
    stars: 1,
    lastCommit: '2026-12-10T00:00:00Z',
    categories: ['planning'],
    compatibility: {
      claude: { support: 'native', tested: true },
      codex: { support: 'unknown', tested: false },
    },
    audit: {
      high: 0,
      medium: 0,
      low: 0,
      top: [],
      scannedAt: '2026-12-10T00:00:00Z',
    },
    hash: 'b'.repeat(64),
    readmeExcerpt: 'Ask questions.',
    tier: 'verified',
    ...overrides,
  };
}

describe('registry schema', () => {
  it('parses a valid index', () => {
    const index = parseRegistryIndex(
      {
        schemaVersion: 1,
        generatedAt: '2026-12-10T00:00:00Z',
        registryUrl: 'https://example.test/index.json',
        entries: [entry()],
      },
      'https://example.test/index.json',
    );
    expect(index.entries).toHaveLength(1);
    expect(index.entries[0].source.commit).toHaveLength(40);
  });

  it('rejects an unknown tier', () => {
    expect(() =>
      parseRegistryIndex(
        {
          schemaVersion: 1,
          generatedAt: '2026-12-10T00:00:00Z',
          registryUrl: 'https://example.test/index.json',
          entries: [entry({ tier: 'trusted' })],
        },
        'https://example.test/index.json',
      ),
    ).toThrow();
  });

  it('rejects an invalid commit and a missing source', () => {
    expect(() =>
      parseRegistryIndex(
        {
          schemaVersion: 1,
          generatedAt: 'https://example.test/index.json',
          registryUrl: 'https://example.test/index.json',
          entries: [entry({ source: { ...entry().source, commit: 'main' } })],
        },
        'https://example.test/index.json',
      ),
    ).toThrow();
    expect(() =>
      parseRegistryIndex(
        {
          schemaVersion: 1,
          generatedAt: 'https://example.test/index.json',
          registryUrl: 'https://example.test/index.json',
          entries: [{ id: 'x' }],
        },
        'https://example.test/index.json',
      ),
    ).toThrow();
  });

  it('rejects path traversal in the source path', () => {
    expect(() =>
      parseRegistryIndex(
        {
          schemaVersion: 1,
          generatedAt: 'https://example.test/index.json',
          registryUrl: 'https://example.test/index.json',
          entries: [entry({ source: { ...entry().source, path: '../evil' } })],
        },
        'https://example.test/index.json',
      ),
    ).toThrow(/source path/i);
    expect(() =>
      parseRegistryIndex(
        {
          schemaVersion: 1,
          generatedAt: 'https://example.test/index.json',
          registryUrl: 'https://example.test/index.json',
          entries: [entry({ source: { ...entry().source, path: 'C:/evil' } })],
        },
        'https://example.test/index.json',
      ),
    ).toThrow(/source path/i);
  });

  it('rejects an oversized index', () => {
    const entries = Array.from({ length: 2001 }, (_, index) =>
      entry({ id: `entry-${index}` }),
    );
    expect(() =>
      parseRegistryIndex(
        {
          schemaVersion: 1,
          generatedAt: 'https://example.test/index.json',
          registryUrl: 'https://example.test/index.json',
          entries,
        },
        'https://example.test/index.json',
      ),
    ).toThrow(/too many/i);
  });

  it('accepts index payloads up to 32 MB and rejects larger ones', () => {
    const url = 'https://example.test/index.json';
    const base = JSON.stringify({
      schemaVersion: 4,
      generatedAt: '2026-12-21T00:00:00Z',
      registryUrl: url,
      entries: [],
    });
    expect(
      parseRegistryIndex(`${base}${' '.repeat(17 * 1024 * 1024)}`, url).entries,
    ).toEqual([]);
    expect(() => parseRegistryIndex('x'.repeat(33 * 1024 * 1024), url)).toThrow(
      /too large/i,
    );
  });
});

describe('registry cache paths', () => {
  it('places the index, meta, and source cache under the skillpack home', () => {
    mkdirSync(join(process.cwd(), 'tmp'), { recursive: true });
    const home = mkdtempSync(join(process.cwd(), 'tmp', 'registry-home-'));
    expect(registryCachePath(home)).toBe(
      join(home, '.skillpack', 'registry', 'index.json'),
    );
    expect(registryMetaPath(home)).toBe(
      join(home, '.skillpack', 'registry', 'meta.json'),
    );
    expect(registrySourceCacheDir(home, 'c'.repeat(64))).toBe(
      join(home, '.skillpack', 'cache', 'sources', 'c'.repeat(64)),
    );
  });
});

describe('package index v3', () => {
  it('accepts a root package with an empty source path', async () => {
    const { parseRegistryIndex } = await import(
      '../../../src/core/registry.js'
    );
    const raw = JSON.stringify({
      schemaVersion: 3,
      generatedAt: '2026-12-11T00:00:00Z',
      registryUrl: 'https://example.test/index.json',
      entries: [
        {
          id: 'obra-package-root',
          name: 'superpowers',
          description: 'Core skills',
          source: {
            repo: 'obra/superpowers',
            path: '',
            ref: 'main',
            commit: 'a'.repeat(40),
            url: 'https://github.com/obra/superpowers',
            archiveUrl: `https://codeload.github.com/obra/superpowers/tar.gz/${'a'.repeat(40)}`,
          },
          license: 'MIT',
          stars: 1,
          lastCommit: '2026-12-10T00:00:00Z',
          categories: [],
          compatibility: {},
          audit: { high: 0, medium: 0, low: 0, top: [], scannedAt: 'x' },
          hash: 'b'.repeat(64),
          readmeExcerpt: '',
          tier: 'verified',
          kind: 'package',
          hosts: ['claude'],
          files: [],
          components: { commands: 0, agents: 1, hooks: 0 },
          skills: [
            {
              id: 'obra-skill-a',
              name: 'a',
              description: 'A',
              path: 'skills/a',
              hash: 'c'.repeat(64),
              files: [],
              audit: { high: 0, medium: 0, low: 0, top: [], scannedAt: 'x' },
            },
          ],
        },
      ],
    });
    const index = parseRegistryIndex(raw, 'https://example.test/index.json');
    expect(index.entries[0].skills).toHaveLength(1);
    expect(index.entries[0].components?.agents).toBe(1);
  });
});
