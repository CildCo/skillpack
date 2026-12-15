import { createHash } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createFileTransport,
  JSDELIVR_BASE,
  RAW_BASE,
} from '../../../../src/core/sources/files.js';
import type { RegistryEntry } from '../../../../src/core/types.js';

const body = '---\nname: x\ndescription: x\n---\n';
const sha = createHash('sha256').update(body).digest('hex');

function entry(): RegistryEntry {
  return {
    id: 'x',
    name: 'x',
    description: 'x',
    kind: 'skill',
    hosts: ['claude'],
    files: [{ path: 'SKILL.md', size: Buffer.byteLength(body), sha256: sha }],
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

describe('file transport', () => {
  it('downloads every manifest file and verifies it', async () => {
    const server = createServer((req, res) => {
      if (req.url?.endsWith('/SKILL.md')) {
        res.end(body);
        return;
      }
      res.statusCode = 404;
      res.end('no');
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const port = (server.address() as { port: number }).port;
    const transport = createFileTransport(
      'raw',
      () => `http://127.0.0.1:${port}`,
    );
    const ctx = {
      entry: entry(),
      cacheDir: await mkdtemp(join(process.cwd(), 'tmp', 'files-')),
    };
    const result = await transport.fetch(ctx);
    expect(result.bytes).toBe(Buffer.byteLength(body));
    server.close();
  });

  it('rejects when one file has the wrong bytes', async () => {
    const server = createServer((_req, res) => res.end('tampered'));
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const port = (server.address() as { port: number }).port;
    const transport = createFileTransport(
      'raw',
      () => `http://127.0.0.1:${port}`,
    );
    const ctx = {
      entry: entry(),
      cacheDir: await mkdtemp(join(process.cwd(), 'tmp', 'files-')),
    };
    await expect(transport.fetch(ctx)).rejects.toThrow('file hash mismatch');
    server.close();
  });
});

describe('file transport urls', () => {
  it('points at the skill directory, not the repo root', () => {
    const e = entry();
    e.source.path = 'skills/demo';
    const commit = '0'.repeat(40);
    expect(RAW_BASE(e)).toBe(
      `https://raw.githubusercontent.com/a/b/${commit}/skills/demo`,
    );
    expect(JSDELIVR_BASE(e)).toBe(
      `https://cdn.jsdelivr.net/gh/a/b@${commit}/skills/demo`,
    );
  });

  it('rejects a manifest path that escapes the skill directory', async () => {
    const transport = createFileTransport('raw', () => 'http://127.0.0.1:9');
    const e = entry();
    e.files = [{ path: '../evil.txt', size: 1, sha256: 'a'.repeat(64) }];
    const ctx = {
      entry: e,
      cacheDir: await mkdtemp(join(process.cwd(), 'tmp', 'files-')),
    };
    await expect(transport.fetch(ctx)).rejects.toThrow('unsafe file path');
  });
});
