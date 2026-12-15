import { mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gateSkillDir } from '../../../scripts/registry-gate.js';
import { buildFileManifest } from '../../../src/core/registry-manifest.js';
import type { RegistryEntry } from '../../../src/core/types.js';

function entry(overrides: Partial<RegistryEntry> = {}): RegistryEntry {
  return {
    id: 'x',
    name: 'x',
    description: 'x',
    kind: 'skill',
    hosts: ['claude'],
    files: [{ path: 'SKILL.md', size: 3, sha256: 'a'.repeat(64) }],
    hash: 'b'.repeat(64),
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
    ...overrides,
  };
}

describe('gateSkillDir', () => {
  it('fails when a file hash does not match', async () => {
    const dir = await mkdtemp(join(process.cwd(), 'tmp', 'gate-'));
    await writeFile(join(dir, 'SKILL.md'), 'changed');
    await expect(gateSkillDir(dir, entry())).rejects.toThrow(
      'file hash mismatch',
    );
  });

  it('fails when the directory hash does not match', async () => {
    const dir = await mkdtemp(join(process.cwd(), 'tmp', 'gate-'));
    await writeFile(join(dir, 'SKILL.md'), 'abc');
    const files = await buildFileManifest(dir);
    await expect(gateSkillDir(dir, entry({ files }))).rejects.toThrow(
      'directory hash mismatch',
    );
  });
});
