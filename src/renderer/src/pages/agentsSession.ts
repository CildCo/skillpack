import type {
  AgentLatestVersion,
  AgentProbeResult,
  AgentStatus,
  TargetStatus,
} from '@shared/ipc';
import { api } from '../api';

export const AGENT_LATEST_CACHE_TTL_MS = 10 * 60 * 1000;

interface LatestCacheEntry {
  data: Record<string, AgentLatestVersion>;
  at: number;
}

export interface CachedProbeState {
  cached: AgentProbeResult | null;
}

export interface CachedLatestState {
  cached: Record<string, AgentLatestVersion> | null;
  stale: boolean;
}

let probeCache: AgentProbeResult | null = null;
let probeInflight: Promise<AgentProbeResult> | null = null;
let probeSequence = 0;
let appliedProbeSequence = 0;

let latestCache: LatestCacheEntry | null = null;
let latestInflight: {
  id: number;
  promise: Promise<Record<string, AgentLatestVersion>>;
} | null = null;
let latestSequence = 0;
let appliedLatestSequence = 0;

function fallbackProbe(targets: TargetStatus[]): AgentProbeResult {
  return {
    checkedAt: new Date().toISOString(),
    refreshing: false,
    agents: targets.map((target) => ({
      ...target,
      pathSource: target.pathSource ?? 'default',
      known: target.known ?? true,
      status: target.exists ? 'directory' : 'not-installed',
      cliRunnable: false,
      installations: [],
      conflictReasons: [],
    })),
  };
}

export function getCachedProbeState(): CachedProbeState {
  return { cached: probeCache };
}

export function applyProbeSnapshot(next: AgentProbeResult): void {
  appliedProbeSequence = ++probeSequence;
  probeCache = next;
}

export async function fetchAgentsProbe(
  force = false,
): Promise<AgentProbeResult> {
  if (!force && probeInflight) return probeInflight;
  const probe = api.agentsProbe;
  const id = ++probeSequence;
  const promise = (async () => {
    const next =
      typeof probe === 'function'
        ? await probe({ force })
        : fallbackProbe((await api.detect()) as TargetStatus[]);
    return next;
  })();
  const tracked = promise.then((next) => {
    if (id >= appliedProbeSequence) {
      appliedProbeSequence = id;
      probeCache = next;
    }
    return next;
  });
  probeInflight = tracked;
  try {
    return await tracked;
  } finally {
    if (probeInflight === tracked) probeInflight = null;
  }
}

export function getCachedAgentsLatest(now = Date.now()): CachedLatestState {
  if (!latestCache) return { cached: null, stale: true };
  return {
    cached: latestCache.data,
    stale: now - latestCache.at >= AGENT_LATEST_CACHE_TTL_MS,
  };
}

export async function fetchAgentsLatest(
  force = false,
): Promise<Record<string, AgentLatestVersion>> {
  if (!force) {
    const cached = getCachedAgentsLatest();
    if (cached.cached && !cached.stale) return cached.cached;
    if (latestInflight) return latestInflight.promise;
  }
  const latestVersions = api.agentsLatestVersions;
  if (typeof latestVersions !== 'function') {
    return latestCache?.data ?? {};
  }
  const id = ++latestSequence;
  const entry: {
    id: number;
    promise: Promise<Record<string, AgentLatestVersion>>;
  } = {
    id,
    promise: Promise.resolve({}),
  };
  entry.promise = (async () => {
    const values = await latestVersions({ force });
    const next: Record<string, AgentLatestVersion> = {};
    for (const item of values) next[item.id] = item;
    if (id >= appliedLatestSequence) {
      appliedLatestSequence = id;
      latestCache = { data: next, at: Date.now() };
    }
    return next;
  })();
  latestInflight = entry;
  try {
    return await entry.promise;
  } finally {
    if (latestInflight === entry) latestInflight = null;
  }
}

export function resetAgentsSessionCache() {
  probeCache = null;
  probeInflight = null;
  probeSequence = 0;
  appliedProbeSequence = 0;
  latestCache = null;
  latestInflight = null;
  latestSequence = 0;
  appliedLatestSequence = 0;
}
