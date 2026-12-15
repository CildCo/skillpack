import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadBundledIndex } from '../../../src/main/registry.js';

const index = {
  schemaVersion: 2,
  generatedAt: '2026-12-11T00:00:00Z',
  registryUrl: 'https://example.test/index.json',
  entries: [],
};

describe('loadBundledIndex', () => {
  it('reads the bundled index from the app directory', async () => {
    const dir = await mkdtemp(join(process.cwd(), 'tmp', 'bundled-'));
    await mkdir(join(dir, 'registry'), { recursive: true });
    await writeFile(join(dir, 'registry', 'index.json'), JSON.stringify(index));
    const loaded = await loadBundledIndex(dir);
    expect(loaded?.entries).toEqual([]);
    expect(loaded?.schemaVersion).toBe(3);
  });

  it('returns null when no bundled index exists', async () => {
    const dir = await mkdtemp(join(process.cwd(), 'tmp', 'bundled-'));
    expect(await loadBundledIndex(dir)).toBeNull();
  });
});
