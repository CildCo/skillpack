import { stat } from 'node:fs/promises';
import { verifyFileManifest } from '../registry-manifest.js';
import type { Transport } from './types.js';

async function hasFiles(dir: string): Promise<boolean> {
  try {
    return (await stat(dir)).isDirectory();
  } catch {
    return false;
  }
}

export function createCacheTransport(): Transport {
  return {
    id: 'cache',
    async available(ctx) {
      if (ctx.entry.files.length === 0) return false;
      if (!(await hasFiles(ctx.cacheDir))) return false;
      try {
        await verifyFileManifest(ctx.cacheDir, ctx.entry.files);
        return true;
      } catch {
        return false;
      }
    },
    async fetch(ctx) {
      return {
        dir: ctx.cacheDir,
        bytes: ctx.entry.files.reduce((sum, file) => sum + file.size, 0),
      };
    },
  };
}
