import { describe, expect, it } from 'vitest';
import type { RegistryIndex } from '../../../src/core/types.js';
import { readSkillContent } from '../../../src/main/skill-content.js';

const index = {
  schemaVersion: 3,
  generatedAt: 'x',
  registryUrl: 'https://example.test/index.json',
  entries: [
    {
      id: 'pkg',
      name: 'pkg',
      description: 'pkg',
      kind: 'package',
      hosts: ['claude'],
      files: [],
      hash: 'a'.repeat(64),
      source: {
        repo: 'o/r',
        path: '',
        ref: 'main',
        commit: 'b'.repeat(40),
        url: '',
        archiveUrl: '',
      },
      license: 'MIT',
      stars: 0,
      lastCommit: '',
      categories: [],
      compatibility: {},
      audit: { high: 0, medium: 0, low: 0, top: [], scannedAt: 'x' },
      readmeExcerpt: '',
      tier: 'community',
      skills: [
        {
          id: 'skill',
          name: 'skill',
          description: 'skill',
          path: 'skills/skill',
          hash: 'c'.repeat(64),
          files: [],
          audit: { high: 0, medium: 0, low: 0, top: [], scannedAt: 'x' },
        },
      ],
    },
  ],
} as RegistryIndex;

describe('readSkillContent', () => {
  it('fetches the pinned SKILL.md', async () => {
    const seen: string[] = [];
    const fetchImpl = (async (url: string) => {
      seen.push(url);
      return new Response('# Hello', { status: 200 });
    }) as unknown as typeof fetch;
    const result = await readSkillContent({
      index,
      packageId: 'pkg',
      skillId: 'skill',
      fetchImpl,
    });
    expect(result.text).toBe('# Hello');
    expect(seen[0]).toBe(
      `https://raw.githubusercontent.com/o/r/${'b'.repeat(40)}/skills/skill/SKILL.md`,
    );
  });

  it('rejects an unknown package', async () => {
    const result = await readSkillContent({
      index,
      packageId: 'nope',
      skillId: 'skill',
    });
    expect(result.text).toBeNull();
    expect(result.error).toBe('package not found');
  });

  it('rejects path traversal', async () => {
    const hostile = JSON.parse(JSON.stringify(index)) as RegistryIndex;
    const hostileSkills = hostile.entries[0].skills ?? [];
    hostileSkills[0].path = '../escape';
    const result = await readSkillContent({
      index: hostile,
      packageId: 'pkg',
      skillId: 'skill',
    });
    expect(result.text).toBeNull();
    expect(result.error).toBe('invalid skill path');
  });
});
