import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  getRegistryStatus,
  readRegistryCache,
  refreshRegistry,
} from '../../../src/main/registry.js';
import { startRegistryServer } from '../../helpers/registry-server.js';

process.env.SKILLPACK_ALLOW_INSECURE_REGISTRY = '1';

const indexBody = JSON.stringify({
  schemaVersion: 1,
  generatedAt: '2026-12-10T00:00:00Z',
  registryUrl: 'http://127.0.0.1/index.json',
  entries: [],
});

function home(): string {
  mkdirSync(join(process.cwd(), 'tmp'), { recursive: true });
  return mkdtempSync(join(process.cwd(), 'tmp', 'registry-main-'));
}

describe('registry cache', () => {
  it('stores a fetched index and reuses it on 304', async () => {
    const server = await startRegistryServer(indexBody);
    const temp = home();
    const config = { registry: { url: server.url } } as never;
    const first = await refreshRegistry(temp, config);
    expect(first.entries).toHaveLength(0);
    expect(
      readFileSync(join(temp, '.skillpack', 'registry', 'index.json'), 'utf8'),
    ).toContain('schemaVersion');
    const second = await refreshRegistry(temp, config);
    expect(second.generatedAt).toBe(first.generatedAt);
    const status = await getRegistryStatus(temp, config);
    expect(status.fromCache).toBe(true);
    await server.close();
  });

  it('reads cached data without a network request', async () => {
    const temp = home();
    const cache = await readRegistryCache(temp);
    expect(cache.index).toBeNull();
  });

  it('falls back to a bundled index when no cache exists', async () => {
    const temp = home();
    const bundled = join(temp, 'bundled.json');
    mkdirSync(temp, { recursive: true });
    writeFileSync(bundled, indexBody);
    const cache = await readRegistryCache(temp, bundled);
    expect(cache.index?.entries).toHaveLength(0);
    const status = await getRegistryStatus(temp, {} as never, bundled);
    expect(status.fromCache).toBe(true);
  });

  it('keeps the last good cache when a refresh fails', async () => {
    const server = await startRegistryServer(indexBody);
    const temp = home();
    const first = await refreshRegistry(temp, {
      registry: { url: server.url },
    } as never);
    await server.close();
    const failing = createServer((_request, response) => {
      response.writeHead(500);
      response.end('no');
    });
    await new Promise<void>((resolve) =>
      failing.listen(0, '127.0.0.1', resolve),
    );
    const address = failing.address();
    if (!address || typeof address === 'string') throw new Error('no port');
    await expect(
      refreshRegistry(temp, {
        registry: { url: `http://127.0.0.1:${address.port}/index.json` },
      } as never),
    ).rejects.toThrow(/refresh failed/i);
    const cache = await readRegistryCache(temp);
    expect(cache.index?.generatedAt).toBe(first.generatedAt);
    await new Promise<void>((resolve) => failing.close(() => resolve()));
  });

  it('accepts an index body larger than 16 MB', async () => {
    const server = await startRegistryServer(
      `${indexBody}${' '.repeat(17 * 1024 * 1024)}`,
    );
    const temp = home();
    const index = await refreshRegistry(temp, {
      registry: { url: server.url },
    } as never);
    expect(index.entries).toHaveLength(0);
    await server.close();
  });

  it('rejects an oversized index body', async () => {
    const server = await startRegistryServer('x'.repeat(33 * 1024 * 1024));
    const temp = home();
    await expect(
      refreshRegistry(temp, { registry: { url: server.url } } as never),
    ).rejects.toThrow(/too large/i);
    await server.close();
  });
});
