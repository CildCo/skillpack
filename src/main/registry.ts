import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { SkillpackError } from '../core/errors.js';
import {
  MAX_REGISTRY_PAYLOAD_BYTES,
  parseRegistryIndex,
  registryCachePath,
  registryMetaPath,
} from '../core/registry.js';
import type {
  IndexMeta,
  RegistryEntry,
  RegistryIndex,
  RegistrySkill,
  RegistryStatus,
  RegistryTier,
  RegistryUpdateStatus,
  SkillpackConfig,
} from '../core/types.js';
import { DEFAULT_REGISTRY_URL } from '../shared/registry-defaults.js';

export interface RegistryMeta {
  sourceUrl: string;
  fetchedAt: string | null;
  etag: string | null;
}

export interface RegistryCache {
  index: RegistryIndex | null;
  meta: RegistryMeta | null;
}

const IndexMetaSchema = z.object({
  schemaVersion: z.literal(1),
  generatedAt: z.string().min(1),
  entryCount: z.number().int().nonnegative(),
  tierCounts: z.record(z.string(), z.number().int().nonnegative()),
  sources: z.array(
    z.object({
      id: z.string(),
      type: z.string(),
      count: z.number().int().nonnegative(),
      url: z.string().url().optional(),
    }),
  ),
  indexHash: z.string().regex(/^[0-9a-f]{64}$/),
  indexUrl: z.string().url(),
});

interface RemoteMetaSummary {
  generatedAt: string;
  entryCount: number;
  indexHash: string;
}

interface UpdateState {
  etag?: string | null;
  checkedAt?: string;
  remote?: RemoteMetaSummary;
}

function summarizeMeta(meta: IndexMeta): RemoteMetaSummary {
  return {
    generatedAt: meta.generatedAt,
    entryCount: meta.entryCount,
    indexHash: meta.indexHash,
  };
}

function isUpdateAvailable(
  local: IndexMeta | null,
  remote: RemoteMetaSummary,
): boolean {
  return (
    !local ||
    local.indexHash !== remote.indexHash ||
    local.generatedAt !== remote.generatedAt
  );
}

async function readUpdateState(home: string): Promise<UpdateState> {
  try {
    const parsed = JSON.parse(
      await readFile(updateStatePath(home), 'utf8'),
    ) as UpdateState;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function indexMetaPath(home: string): string {
  return join(home, '.skillpack', 'registry', 'index.meta.json');
}

export function updateStatePath(home: string): string {
  return join(home, '.skillpack', 'registry', 'update.json');
}

export function resolveMetaUrl(
  config: SkillpackConfig,
  indexUrl: string,
): string | null {
  if (config.registry?.metaUrl) return config.registry.metaUrl;
  if (indexUrl.endsWith('/index.json')) {
    return indexUrl.replace(/index\.json$/, 'index.meta.json');
  }
  return null;
}

export async function readIndexMeta(
  home: string,
  bundledMetaPath?: string,
): Promise<IndexMeta | null> {
  const paths = [
    indexMetaPath(home),
    ...(bundledMetaPath ? [bundledMetaPath] : []),
  ];
  for (const path of paths) {
    try {
      return IndexMetaSchema.parse(
        JSON.parse(await readFile(path, 'utf8')),
      ) as IndexMeta;
    } catch {
      // try the next path
    }
  }
  return null;
}

function deriveIndexMeta(index: RegistryIndex): IndexMeta {
  const tierCounts: Record<RegistryTier, number> = {
    official: 0,
    verified: 0,
    community: 0,
    blocked: 0,
  };
  const sourceCounts = new Map<
    string,
    { id: string; type: string; count: number }
  >();
  for (const entry of index.entries) {
    tierCounts[entry.tier] += 1;
    const id = entry.sourceId ?? 'unknown';
    const current = sourceCounts.get(id) ?? { id, type: 'repo', count: 0 };
    current.count += 1;
    sourceCounts.set(id, current);
  }
  return {
    schemaVersion: 1,
    generatedAt: index.generatedAt,
    entryCount: index.entries.length,
    tierCounts,
    sources: [...sourceCounts.values()].sort((a, b) =>
      a.id.localeCompare(b.id),
    ),
    indexHash: createHash('sha256').update(JSON.stringify(index)).digest('hex'),
    indexUrl: index.registryUrl,
  };
}

async function writeIndexMeta(home: string, meta: IndexMeta): Promise<void> {
  await mkdir(join(home, '.skillpack', 'registry'), { recursive: true });
  await writeFile(indexMetaPath(home), `${JSON.stringify(meta, null, 2)}\n`);
}

async function fetchAndStoreIndexMeta(
  home: string,
  config: SkillpackConfig,
  index: RegistryIndex,
  fetchImpl: typeof fetch,
): Promise<IndexMeta> {
  const url = resolveMetaUrl(config, index.registryUrl);
  let meta: IndexMeta | null = null;
  if (url) {
    try {
      assertUrl(url);
      const response = await fetchImpl(url, {
        signal: AbortSignal.timeout(20_000),
      });
      if (response.ok) {
        const text = await response.text();
        if (Buffer.byteLength(text, 'utf8') <= 64 * 1024) {
          meta = IndexMetaSchema.parse(JSON.parse(text)) as IndexMeta;
        }
      }
    } catch {
      // fall back to a meta derived from the index
    }
  }
  const stored = meta ?? deriveIndexMeta(index);
  await writeIndexMeta(home, stored);
  return stored;
}

async function writeUpdateState(
  home: string,
  state: UpdateState,
): Promise<void> {
  await mkdir(join(home, '.skillpack', 'registry'), { recursive: true });
  await writeFile(updateStatePath(home), JSON.stringify(state));
}

export async function checkIndexUpdate(
  home: string,
  config: SkillpackConfig,
  fetchImpl: typeof fetch = fetch,
  bundledMetaPath?: string,
): Promise<RegistryUpdateStatus> {
  const indexUrl = resolveRegistryUrl(config);
  const metaUrl = indexUrl ? resolveMetaUrl(config, indexUrl) : null;
  const local = await readIndexMeta(home, bundledMetaPath);
  const checkedAt = new Date().toISOString();
  const localState = {
    generatedAt: local?.generatedAt ?? null,
    entryCount: local?.entryCount ?? 0,
    indexHash: local?.indexHash ?? null,
  };
  if (!metaUrl) {
    return {
      available: false,
      checkedAt,
      local: localState,
      remote: null,
      error: 'not configured',
    };
  }
  try {
    assertUrl(metaUrl);
    const state = await readUpdateState(home);
    const response = await fetchImpl(metaUrl, {
      headers: state.etag ? { 'if-none-match': state.etag } : {},
      signal: AbortSignal.timeout(20_000),
    });
    if (response.status === 304) {
      const remote = state.remote ?? null;
      await writeUpdateState(home, {
        etag: state.etag ?? null,
        checkedAt,
        remote: remote ?? undefined,
      });
      return {
        available: remote ? isUpdateAvailable(local, remote) : false,
        checkedAt,
        local: localState,
        remote,
      };
    }
    if (!response.ok) {
      return {
        available: false,
        checkedAt,
        local: localState,
        remote: null,
        error: `HTTP ${response.status}`,
      };
    }
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > 64 * 1024) {
      return {
        available: false,
        checkedAt,
        local: localState,
        remote: null,
        error: 'meta too large',
      };
    }
    const remote = IndexMetaSchema.parse(JSON.parse(text)) as IndexMeta;
    const summary = summarizeMeta(remote);
    await writeUpdateState(home, {
      etag: response.headers.get('etag'),
      checkedAt,
      remote: summary,
    });
    return {
      available: isUpdateAvailable(local, summary),
      checkedAt,
      local: localState,
      remote: summary,
    };
  } catch (error) {
    return {
      available: false,
      checkedAt,
      local: localState,
      remote: null,
      error: (error as Error).message,
    };
  }
}

export function resolveRegistryUrl(config: SkillpackConfig): string {
  return (
    config.registry?.url ??
    process.env.SKILLPACK_REGISTRY_URL ??
    DEFAULT_REGISTRY_URL
  );
}

function assertUrl(url: string): void {
  const parsed = new URL(url);
  if (parsed.protocol === 'https:') return;
  const local =
    parsed.protocol === 'http:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
    process.env.SKILLPACK_ALLOW_INSECURE_REGISTRY === '1';
  if (!local) {
    throw new SkillpackError('registry URL must be HTTPS', 'CONFIG');
  }
}

export async function loadBundledIndex(
  appPath: string,
): Promise<RegistryIndex | null> {
  try {
    const raw = await readFile(join(appPath, 'registry', 'index.json'), 'utf8');
    return parseRegistryIndex(raw, 'bundled://registry/index.json');
  } catch {
    return null;
  }
}

interface CachedIndex {
  mtimeMs: number;
  size: number;
  sourceUrl: string;
  index: RegistryIndex;
}

const indexCache = new Map<string, CachedIndex>();

export function clearRegistryIndexCache(): void {
  indexCache.clear();
}

export function slimRegistryIndex(index: RegistryIndex): RegistryIndex {
  return {
    ...index,
    entries: index.entries.map((entry) => {
      const slim: RegistryEntry = { ...entry, files: [], readmeExcerpt: '' };
      delete slim.audit;
      slim.skills = (entry.skills ?? []).map((skill) => {
        const skillSlim: RegistrySkill = { ...skill, files: [] };
        delete skillSlim.audit;
        return skillSlim;
      });
      return slim;
    }),
  };
}

interface TranslationFile {
  texts?: Record<string, string>;
  entries?: Record<string, string>;
  skills?: Record<string, string>;
}

export async function loadRegistryTranslations(
  home: string,
  appPath: string,
): Promise<{
  entries: Record<string, string>;
  skills: Record<string, string>;
}> {
  try {
    const file = JSON.parse(
      await readFile(join(appPath, 'registry', 'i18n', 'zh.json'), 'utf8'),
    ) as TranslationFile;
    const cache = await readRegistryCache(
      home,
      join(appPath, 'registry', 'index.json'),
    );
    if (!cache.index) return { entries: {}, skills: {} };
    const hash = (text: string): string =>
      createHash('sha256').update(text).digest('hex');
    const entries: Record<string, string> = {};
    const skills: Record<string, string> = {};
    for (const entry of cache.index.entries) {
      const entryHash = file.entries?.[entry.id];
      const entryText = entryHash ? file.texts?.[entryHash] : undefined;
      if (entryHash && entryText && hash(entry.description) === entryHash) {
        entries[entry.id] = entryText;
      }
      for (const skill of entry.skills ?? []) {
        const skillHash = file.skills?.[skill.id];
        const skillText = skillHash ? file.texts?.[skillHash] : undefined;
        if (skillHash && skillText && hash(skill.description) === skillHash) {
          skills[skill.id] = skillText;
        }
      }
    }
    return { entries, skills };
  } catch {
    return { entries: {}, skills: {} };
  }
}

async function readIndexFile(
  path: string,
  sourceUrl: string,
): Promise<RegistryIndex> {
  try {
    const info = await stat(path);
    const cached = indexCache.get(path);
    if (
      cached &&
      cached.mtimeMs === info.mtimeMs &&
      cached.size === info.size &&
      cached.sourceUrl === sourceUrl
    ) {
      return cached.index;
    }
    const raw = await readFile(path, 'utf8');
    const index = parseRegistryIndex(raw, sourceUrl);
    indexCache.set(path, {
      mtimeMs: info.mtimeMs,
      size: info.size,
      sourceUrl,
      index,
    });
    return index;
  } catch (error) {
    indexCache.delete(path);
    throw error;
  }
}

export async function readRegistryCache(
  home: string,
  bundledPath?: string,
): Promise<RegistryCache> {
  try {
    const metaRaw = await readFile(registryMetaPath(home), 'utf8');
    const meta = JSON.parse(metaRaw) as RegistryMeta;
    const index = await readIndexFile(registryCachePath(home), meta.sourceUrl);
    return { index, meta };
  } catch {
    if (bundledPath) {
      try {
        const index = await readIndexFile(
          bundledPath,
          'bundled://registry/index.json',
        );
        return {
          index,
          meta: {
            sourceUrl: 'bundled://registry/index.json',
            fetchedAt: null,
            etag: null,
          },
        };
      } catch {
        // fall through to no cache
      }
    }
    return { index: null, meta: null };
  }
}

async function writeRegistryCache(
  home: string,
  index: RegistryIndex,
  meta: RegistryMeta,
): Promise<void> {
  await mkdir(join(home, '.skillpack', 'registry'), { recursive: true });
  const indexTemp = `${registryCachePath(home)}.tmp-${process.pid}`;
  const metaTemp = `${registryMetaPath(home)}.tmp-${process.pid}`;
  await writeFile(indexTemp, `${JSON.stringify(index, null, 2)}\n`);
  await writeFile(metaTemp, `${JSON.stringify(meta, null, 2)}\n`);
  await rename(indexTemp, registryCachePath(home));
  await rename(metaTemp, registryMetaPath(home));
  indexCache.delete(registryCachePath(home));
}

export async function refreshRegistry(
  home: string,
  config: SkillpackConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<RegistryIndex> {
  const url = resolveRegistryUrl(config);
  if (!url) {
    throw new SkillpackError('registry URL is not configured', 'CONFIG');
  }
  assertUrl(url);
  const cached = await readRegistryCache(home);
  const response = await fetchImpl(url, {
    headers: cached.meta?.etag ? { 'if-none-match': cached.meta.etag } : {},
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 304 && cached.index) return cached.index;
  if (!response.ok) {
    throw new SkillpackError(
      `registry refresh failed: HTTP ${response.status}`,
      'ENVIRONMENT',
    );
  }
  const length = Number(response.headers.get('content-length') ?? '0');
  if (length > MAX_REGISTRY_PAYLOAD_BYTES) {
    throw new SkillpackError('registry index is too large', 'CONFIG');
  }
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_REGISTRY_PAYLOAD_BYTES) {
    throw new SkillpackError('registry index is too large', 'CONFIG');
  }
  const index = parseRegistryIndex(text, url);
  const meta: RegistryMeta = {
    sourceUrl: url,
    fetchedAt: new Date().toISOString(),
    etag: response.headers.get('etag'),
  };
  await writeRegistryCache(home, index, meta);
  const storedMeta = await fetchAndStoreIndexMeta(
    home,
    config,
    index,
    fetchImpl,
  );
  await writeUpdateState(home, {
    checkedAt: new Date().toISOString(),
    remote: summarizeMeta(storedMeta),
  });
  return index;
}

export async function getRegistryStatus(
  home: string,
  config: SkillpackConfig,
  bundledPath?: string,
  bundledMetaPath?: string,
): Promise<RegistryStatus> {
  const url = resolveRegistryUrl(config);
  const cache = await readRegistryCache(home, bundledPath);
  const local = await readIndexMeta(home, bundledMetaPath);
  const updateState = await readUpdateState(home);
  const updateAvailable = updateState.remote
    ? isUpdateAvailable(local, updateState.remote)
    : false;
  return {
    configured: Boolean(url),
    sourceUrl: url || null,
    fetchedAt: cache.meta?.fetchedAt ?? null,
    entryCount: cache.index?.entries.length ?? 0,
    fromCache: Boolean(cache.index),
    lastCheckedAt: updateState.checkedAt ?? null,
    updateAvailable,
    remoteEntryCount: updateState.remote?.entryCount ?? null,
  };
}
