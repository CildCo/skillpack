import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createGitTransport } from '../../../../src/core/sources/git.js';
import type { RegistryEntry } from '../../../../src/core/types.js';

const body = '---\nname: demo\ndescription: demo\n---\n';
const sha = createHash('sha256').update(body).digest('hex');

function entry(): RegistryEntry {
  return {
    id: 'demo',
    name: 'demo',
    description: 'demo',
    kind: 'package',
    hosts: ['claude'],
    files: [{ path: 'SKILL.md', size: Buffer.byteLength(body), sha256: sha }],
    skills: [],
    hash: '0'.repeat(64),
    source: {
      repo: 'a/b',
      path: 'skills/demo',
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

describe('git transport', () => {
  it('fetches the pinned commit and materializes the package files', async () => {
    const calls: string[][] = [];
    const runCommand = async (
      _file: string,
      args: string[],
      options: { cwd: string },
    ) => {
      calls.push(args);
      if (args[0] === 'checkout') {
        const dir = join(options.cwd, 'skills', 'demo');
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, 'SKILL.md'), body);
      }
      return {};
    };
    const transport = createGitTransport({ runCommand });
    const cacheDir = join(
      await mkdtemp(join(process.cwd(), 'tmp', 'git-')),
      'cache',
    );
    const result = await transport.fetch({
      entry: entry(),
      cacheDir,
    });
    expect(result.dir).toBe(cacheDir);
    expect(calls[0]).toEqual(['init', '--quiet']);
    expect(calls.some((args) => args[0] === 'fetch')).toBe(true);
  });

  it('is unavailable without a file manifest', async () => {
    const transport = createGitTransport();
    const item = entry();
    item.files = [];
    expect(await transport.available({ entry: item, cacheDir: 'x' })).toBe(
      false,
    );
  });
});
