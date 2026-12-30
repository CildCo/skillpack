import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  extractRepoArchive,
  extractSkillFromArchive,
  githubArchiveUrl,
} from '../archive.js';
import { SkillpackError } from '../errors.js';
import {
  hashFileSet,
  verifyFileManifest,
  verifySkillDir,
} from '../registry-manifest.js';
import type { RegistryEntry } from '../types.js';
import type { Transport } from './types.js';

export interface ArchiveOptions {
  firstByteMs?: number;
  totalMs?: number;
  maxBytes?: number;
}

function readWithTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('first byte timeout')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function downloadWithBudget(
  url: string,
  destination: string,
  options: Required<ArchiveOptions>,
  fetchImpl: typeof fetch,
): Promise<number> {
  const controller = new AbortController();
  const total = setTimeout(() => controller.abort(), options.totalMs);
  try {
    let response: Response;
    try {
      response = await readWithTimeout(
        fetchImpl(url, { signal: controller.signal }),
        options.firstByteMs,
      );
    } catch (error) {
      controller.abort();
      throw error;
    }
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} for ${url}`);
    }
    if (!response.body) throw new Error('empty response body');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    let first = true;
    while (true) {
      const read = reader.read();
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = first
          ? await readWithTimeout(read, options.firstByteMs)
          : await read;
      } catch (error) {
        await reader.cancel().catch(() => undefined);
        controller.abort();
        throw error;
      }
      first = false;
      const { done, value } = chunk;
      if (done) break;
      bytes += value.byteLength;
      if (bytes > options.maxBytes) {
        throw new Error(`archive exceeds ${options.maxBytes} bytes`);
      }
      chunks.push(value);
    }
    await writeFile(destination, Buffer.concat(chunks));
    return bytes;
  } finally {
    clearTimeout(total);
  }
}

async function onlyRepoRoot(dir: string): Promise<string> {
  const entries = await readdir(dir, { withFileTypes: true });
  const dirs = entries.filter((entry) => entry.isDirectory());
  return dirs.length === 1 ? join(dir, dirs[0].name) : dir;
}

export async function materializePackage(
  archive: string,
  temp: string,
  entry: RegistryEntry,
): Promise<string> {
  if (entry.files.length === 0) {
    const skillDir = await extractSkillFromArchive(
      archive,
      temp,
      entry.source.path,
    );
    await verifySkillDir(skillDir, entry);
    return skillDir;
  }
  const repoDir = join(temp, 'repo');
  await mkdir(repoDir, { recursive: true });
  await extractRepoArchive(archive, repoDir);
  const root = await onlyRepoRoot(repoDir);
  const sourceRoot = entry.source.path ? join(root, entry.source.path) : root;
  const stage = join(temp, 'stage');
  for (const file of entry.files) {
    const from = join(sourceRoot, file.path);
    const to = join(stage, file.path);
    await mkdir(dirname(to), { recursive: true });
    await copyFile(from, to);
  }
  await verifyFileManifest(stage, entry.files);
  const actualHash = await hashFileSet(stage, entry.files);
  if (actualHash !== entry.hash) {
    throw new SkillpackError(
      `registry hash mismatch: expected ${entry.hash}, got ${actualHash}`,
      'INVALID_SKILL',
    );
  }
  return stage;
}

export function createArchiveTransport(
  options: ArchiveOptions = {},
): Transport {
  const resolved: Required<ArchiveOptions> = {
    firstByteMs: options.firstByteMs ?? 4_000,
    totalMs: options.totalMs ?? 60_000,
    maxBytes: options.maxBytes ?? 80 * 1024 * 1024,
  };
  return {
    id: 'archive',
    async available() {
      return true;
    },
    async fetch(ctx) {
      const fetchImpl = ctx.fetchImpl ?? fetch;
      await mkdir(dirname(ctx.cacheDir), { recursive: true });
      const temp = await mkdtemp(join(ctx.cacheDir, '..', 'archive-'));
      try {
        const archive = join(temp, 'source.tar.gz');
        const bytes = await downloadWithBudget(
          githubArchiveUrl(ctx.entry.source.repo, ctx.entry.source.commit),
          archive,
          resolved,
          fetchImpl,
        );
        const skillDir = await materializePackage(archive, temp, ctx.entry);
        await rm(ctx.cacheDir, { recursive: true, force: true });
        await mkdir(dirname(ctx.cacheDir), { recursive: true });
        await rename(skillDir, ctx.cacheDir);
        return { dir: ctx.cacheDir, bytes };
      } finally {
        await rm(temp, { recursive: true, force: true });
      }
    },
  };
}
