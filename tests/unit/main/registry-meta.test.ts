import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkIndexUpdate } from '../../../src/main/registry.js';

process.env.SKILLPACK_ALLOW_INSECURE_REGISTRY = '1';

function tempHome(): string {
  mkdirSync(join(process.cwd(), 'tmp'), { recursive: true });
  return mkdtempSync(join(process.cwd(), 'tmp', 'meta-home-'));
}

function metaBody(hash: string) {
  return JSON.stringify({
    schemaVersion: 1,
    generatedAt: '2026-12-10T00:00:00Z',
    entryCount: 3,
    tierCounts: { verified: 1, official: 1, community: 1, blocked: 0 },
    sources: [{ id: 'example', type: 'github-repo', count: 3 }],
    indexHash: hash,
    indexUrl: 'http://127.0.0.1/index.json',
  });
}

describe('checkIndexUpdate', () => {
  it('reports available when the meta hash differs from the local meta', async () => {
    const home = tempHome();
    mkdirSync(join(home, '.skillpack', 'registry'), { recursive: true });
    writeFileSync(
      join(home, '.skillpack', 'registry', 'index.meta.json'),
      metaBody('a'.repeat(64)),
    );
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(metaBody('b'.repeat(64)));
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('no port');
    const result = await checkIndexUpdate(home, {
      registry: { url: `http://127.0.0.1:${address.port}/index.json` },
    } as never);
    expect(result.available).toBe(true);
    expect(result.remote?.indexHash).toBe('b'.repeat(64));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('keeps the update available across 304 until the local index refreshes', async () => {
    const home = tempHome();
    const server = createServer((req, res) => {
      if (req.headers['if-none-match'] === '"v1"') {
        res.writeHead(304);
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json', etag: '"v1"' });
      res.end(metaBody('c'.repeat(64)));
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('no port');
    const config = {
      registry: { url: `http://127.0.0.1:${address.port}/index.json` },
    } as never;
    const first = await checkIndexUpdate(home, config);
    expect(first.available).toBe(true);
    const second = await checkIndexUpdate(home, config);
    expect(second.available).toBe(true);
    expect(second.remote?.indexHash).toBe('c'.repeat(64));
    mkdirSync(join(home, '.skillpack', 'registry'), { recursive: true });
    writeFileSync(
      join(home, '.skillpack', 'registry', 'index.meta.json'),
      metaBody('c'.repeat(64)),
    );
    const third = await checkIndexUpdate(home, config);
    expect(third.available).toBe(false);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('uses a bundled meta as the local baseline', async () => {
    const home = tempHome();
    const bundled = join(home, 'bundled.meta.json');
    writeFileSync(bundled, metaBody('a'.repeat(64)));
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(metaBody('b'.repeat(64)));
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('no port');
    const result = await checkIndexUpdate(
      home,
      {
        registry: { url: `http://127.0.0.1:${address.port}/index.json` },
      } as never,
      fetch,
      bundled,
    );
    expect(result.local.entryCount).toBe(3);
    expect(result.local.indexHash).toBe('a'.repeat(64));
    expect(result.available).toBe(true);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('rejects an oversized meta', async () => {
    const home = tempHome();
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('x'.repeat(65 * 1024));
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('no port');
    const result = await checkIndexUpdate(home, {
      registry: { url: `http://127.0.0.1:${address.port}/index.json` },
    } as never);
    expect(result.error).toMatch(/too large/i);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
});
