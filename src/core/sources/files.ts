import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  isSafeRelativePath,
  verifyFileManifest,
} from '../registry-manifest.js';
import type { RegistryEntry } from '../types.js';
import type { Transport } from './types.js';

const CONCURRENCY = 4;
const FILE_TIMEOUT_MS = 20_000;
const RETRIES = 2;

async function fetchFile(
  url: string,
  fetchImpl: typeof fetch,
): Promise<Buffer> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FILE_TIMEOUT_MS);
    try {
      const response = await fetchImpl(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

async function runPool<T>(
  items: T[],
  worker: (item: T) => Promise<void>,
  limit: number,
): Promise<void> {
  let index = 0;
  const runners = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (index < items.length) {
        const current = items[index];
        index += 1;
        await worker(current);
      }
    },
  );
  await Promise.all(runners);
}

const encodePath = (path: string): string =>
  path.split('/').filter(Boolean).map(encodeURIComponent).join('/');

export function createFileTransport(
  id: 'raw' | 'jsdelivr',
  baseUrl: (entry: RegistryEntry) => string,
): Transport {
  return {
    id,
    async available(ctx) {
      return ctx.entry.files.length > 0;
    },
    async fetch(ctx) {
      const fetchImpl = ctx.fetchImpl ?? fetch;
      const base = baseUrl(ctx.entry).replace(/\/$/, '');
      for (const file of ctx.entry.files) {
        if (!isSafeRelativePath(file.path)) {
          throw new Error(`unsafe file path: ${file.path}`);
        }
      }
      await mkdir(dirname(ctx.cacheDir), { recursive: true });
      const temp = await mkdtemp(join(ctx.cacheDir, '..', `${id}-`));
      try {
        let bytes = 0;
        await runPool(
          ctx.entry.files,
          async (file) => {
            const content = await fetchFile(
              `${base}/${encodePath(file.path)}`,
              fetchImpl,
            );
            bytes += content.byteLength;
            const target = join(temp, file.path);
            await mkdir(dirname(target), { recursive: true });
            await writeFile(target, content);
          },
          CONCURRENCY,
        );
        await verifyFileManifest(temp, ctx.entry.files);
        await rm(ctx.cacheDir, { recursive: true, force: true });
        await mkdir(dirname(ctx.cacheDir), { recursive: true });
        await rename(temp, ctx.cacheDir);
        return { dir: ctx.cacheDir, bytes };
      } finally {
        await rm(temp, { recursive: true, force: true });
      }
    },
  };
}

export const RAW_BASE = (entry: RegistryEntry): string =>
  `https://raw.githubusercontent.com/${entry.source.repo}/${entry.source.commit}/${encodePath(entry.source.path)}`;

export const JSDELIVR_BASE = (entry: RegistryEntry): string =>
  `https://cdn.jsdelivr.net/gh/${entry.source.repo}@${entry.source.commit}/${encodePath(entry.source.path)}`;
