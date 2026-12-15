import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RegistryEntry, RegistryIndex } from '../../../src/core/types.js';
import {
  clearRegistryIndexCache,
  readRegistryCache,
  slimRegistryIndex,
} from '../../../src/main/registry.js';
import { makeTempHome } from '../../helpers/temp-home.js';

function entry(id: string): RegistryEntry {
  return {
    id,
    name: id,
    description: 'demo',
    source: {
      repo: 'example/skills',
      path: '',
      ref: 'main',
      commit: 'a'.repeat(40),
      url: 'https://github.com/example/skills',
      archiveUrl: `https://codeload.github.com/example/skills/tar.gz/${'a'.repeat(40)}`,
    },
    license: 'MIT',
    stars: 1,
    lastCommit: '2026-01-01T00:00:00Z',
    categories: [],
    compatibility: {},
    content: {
      level: 'scripts',
      capabilities: {
        scripts: 1,
        hooks: 0,
        network: true,
        subprocess: false,
        env: true,
        writes: false,
        credentialPaths: false,
      },
      findings: [
        {
          ruleId: 'external-endpoint',
          category: 'network',
          attention: 'notice',
          confidence: 'medium',
          file: `skills/${id}/a.js`,
          line: 1,
          snippet: "fetch('https://example.test')",
          scope: 'script',
          skillId: id,
        },
      ],
      summary: { review: 0, notice: 1, info: 0 },
      scannedAt: 'x',
      scannerVersion: 1,
    },
    hash: 'b'.repeat(64),
    readmeExcerpt: 'readme text',
    tier: 'community',
    kind: 'package',
    hosts: [],
    files: [{ path: 'SKILL.md', size: 10, sha256: 'c'.repeat(64) }],
    skills: [
      {
        id,
        name: id,
        description: 'demo',
        path: `skills/${id}`,
        hash: 'd'.repeat(64),
        files: [{ path: 'SKILL.md', size: 10, sha256: 'c'.repeat(64) }],
        content: {
          level: 'scripts',
          capabilities: {
            scripts: 1,
            hooks: 0,
            network: true,
            subprocess: false,
            env: true,
            writes: false,
            credentialPaths: false,
          },
          summary: { review: 0, notice: 1, info: 0 },
        },
      },
    ],
  };
}

function index(entries: RegistryEntry[]): RegistryIndex {
  return {
    schemaVersion: 3,
    generatedAt: '2026-01-01T00:00:00Z',
    registryUrl: 'https://example.test/index.json',
    entries,
  };
}

function writeIndex(home: string, value: RegistryIndex): void {
  const dir = join(home, '.skillpack', 'registry');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.json'), JSON.stringify(value));
  writeFileSync(
    join(dir, 'meta.json'),
    JSON.stringify({
      sourceUrl: value.registryUrl,
      fetchedAt: null,
      etag: null,
    }),
  );
}

describe('slimRegistryIndex', () => {
  it('drops install-only data without mutating the source', () => {
    const original = index([entry('one')]);
    const slim = slimRegistryIndex(original);

    expect(slim.entries[0].files).toEqual([]);
    expect(slim.entries[0].readmeExcerpt).toBe('');
    expect(slim.entries[0].audit).toBeUndefined();
    expect(slim.entries[0].content?.findings).toHaveLength(1);
    expect(slim.entries[0].skills?.[0].files).toEqual([]);
    expect(slim.entries[0].skills?.[0].content?.summary.notice).toBe(1);
    expect(slim.entries[0].name).toBe('one');

    expect(original.entries[0].files).toHaveLength(1);
    expect(original.entries[0].readmeExcerpt).toBe('readme text');
    expect(original.entries[0].content?.findings).toHaveLength(1);
  });
});

describe('registry index cache', () => {
  it('reuses the parsed index until the file changes', async () => {
    const home = makeTempHome();
    writeIndex(home, index([entry('one')]));

    const first = await readRegistryCache(home);
    const second = await readRegistryCache(home);
    expect(second.index).toBe(first.index);

    writeIndex(home, index([entry('one'), entry('two')]));
    const changed = await readRegistryCache(home);
    expect(changed.index).not.toBe(first.index);
    expect(changed.index?.entries).toHaveLength(2);
  });

  it('parses again after the cache is cleared', async () => {
    const home = makeTempHome();
    writeIndex(home, index([entry('one')]));

    const first = await readRegistryCache(home);
    clearRegistryIndexCache();
    const second = await readRegistryCache(home);
    expect(second.index).not.toBe(first.index);
    expect(second.index?.entries).toHaveLength(1);
  });
});
