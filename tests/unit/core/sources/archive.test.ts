import { mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createArchiveTransport } from '../../../../src/core/sources/archive.js';
import type { AcquireContext } from '../../../../src/core/sources/types.js';
import type { RegistryEntry } from '../../../../src/core/types.js';

function entry(): RegistryEntry {
  return {
    id: 'x',
    name: 'x',
    description: 'x',
    kind: 'skill',
    hosts: ['claude'],
    files: [],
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

describe('archive transport', () => {
  it('aborts when the first byte arrives after the budget', async () => {
    const server = createServer((_req, res) => {
      setTimeout(() => res.end('late'), 500);
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const port = (server.address() as { port: number }).port;
    const ctx: AcquireContext = {
      entry: entry(),
      cacheDir: await mkdtemp(join(process.cwd(), 'tmp', 'archive-')),
      fetchImpl: (input, init) =>
        fetch(
          String(input).replace(
            'https://codeload.github.com',
            `http://127.0.0.1:${port}`,
          ),
          init,
        ),
    };
    const transport = createArchiveTransport({
      firstByteMs: 100,
      totalMs: 5_000,
    });
    await expect(transport.fetch(ctx)).rejects.toThrow('first byte timeout');
    server.close();
  });
});
