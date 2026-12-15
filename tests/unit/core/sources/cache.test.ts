import { mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildFileManifest } from '../../../../src/core/registry-manifest.js';
import { createCacheTransport } from '../../../../src/core/sources/cache.js';
import type { RegistryEntry } from '../../../../src/core/types.js';

async function entryFor(dir: string): Promise<RegistryEntry> {
  const files = await buildFileManifest(dir);
  return {
    id: 'x',
    name: 'x',
    description: 'x',
    kind: 'skill',
    hosts: ['claude'],
    files,
    hash: '0'.repeat(64),
    source: {
      repo: 'a/b',
      path: 'x',
      ref: 'main',
      commit: '0'.repeat(40),
      url: '',
      archiveUrl: '',
    },
    license: 'MIT',
    stars: 0,
    lastCommit: '',
    categories: [],
    compatibility: {},
    audit: { high: 0, medium: 0, low: 0, top: [], scannedAt: '' },
    readmeExcerpt: '',
    tier: 'community',
  };
}

describe('cache transport', () => {
  it('reports unavailable when the cache dir is missing', async () => {
    const home = await mkdtemp(join(process.cwd(), 'tmp', 'cache-'));
    const entry = await entryFor(home);
    const transport = createCacheTransport();
    expect(
      await transport.available({ entry, cacheDir: join(home, 'none') }),
    ).toBe(false);
  });

  it('returns the cached dir when every file matches', async () => {
    const home = await mkdtemp(join(process.cwd(), 'tmp', 'cache-'));
    await writeFile(join(home, 'SKILL.md'), 'abc');
    const entry = await entryFor(home);
    const transport = createCacheTransport();
    const result = await transport.fetch({ entry, cacheDir: home });
    expect(result.dir).toBe(home);
  });

  it('reports unavailable when a cached file was modified', async () => {
    const home = await mkdtemp(join(process.cwd(), 'tmp', 'cache-'));
    await writeFile(join(home, 'SKILL.md'), 'abc');
    const entry = await entryFor(home);
    await writeFile(join(home, 'SKILL.md'), 'tampered');
    const transport = createCacheTransport();
    expect(await transport.available({ entry, cacheDir: home })).toBe(false);
  });
});
