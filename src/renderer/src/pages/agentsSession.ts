import type {
  AgentLatestVersion,
  AgentProbeResult,
  AgentStatus,
  TargetStatus,
} from '@shared/ipc';
import { api } from '../api';

export const AGENT_PROBE_CACHE_TTL_MS = 10 * 60 * 1000;
export const AGENT_FAILED_PROBE_RETRY_MS = 30 * 1000;
export const AGENT_LATEST_CACHE_TTL_MS = 10 * 60 * 1000;

interface ProbeCacheEntry {
  probe: AgentProbeResult;
  at: number;
}

interface LatestCacheEntry {
  data: Record<string, AgentLatestVersion>;
  at: number;
}

export interface CachedProbeState {
  cached: AgentProbeResult | null;
  stale: boolean;
}

export interface CachedLatestState {
  cached: Record<string, AgentLatestVersion> | null;
  stale: boolean;
}

let probeCache: ProbeCacheEntry | null = null;
let probeInflight: { id: number; promise: Promise<AgentProbeResult> } | null =
  null;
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

function agentProbeFailed(agent: AgentStatus): boolean {
  return (
    agent.status === 'installed-broken' ||
    Boolean(agent.cliError) ||
    agent.installations.some((installation) => !installation.runnable)
  );
}

export function getCachedProbeState(now = Date.now()): CachedProbeState {
  if (!probeCache) return { cached: null, stale: true };
  const age = Math.max(0, now - probeCache.at);
  const hasFailure = probeCache.probe.agents.some(agentProbeFailed);
  const stale =
    age >= AGENT_PROBE_CACHE_TTL_MS ||
    (hasFailure && age >= AGENT_FAILED_PROBE_RETRY_MS);
  return { cached: probeCache.probe, stale };
}

export async function fetchAgentsProbe(
  force = false,
): Promise<AgentProbeResult> {
  if (!force && probeInflight) return probeInflight.promise;

  const probe = api.agentsProbe;
  const id = ++probeSequence;
  const promise = (async () => {
    const next =
      typeof probe === 'function'
        ? await probe()
        : fallbackProbe((await api.detect()) as TargetStatus[]);
    if (id >= appliedProbeSequence) {
      appliedProbeSequence = id;
      probeCache = { probe: next, at: Date.now() };
    }
    return next;
  })();

  const entry = { id, promise };
  probeInflight = entry;
  try {
    return await promise;
  } finally {
    if (probeInflight === entry) probeInflight = null;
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
  const promise = (async () => {
    const values = await latestVersions({ force });
    const next: Record<string, AgentLatestVersion> = {};
    for (const item of values) next[item.id] = item;
    if (id >= appliedLatestSequence) {
      appliedLatestSequence = id;
      latestCache = { data: next, at: Date.now() };
    }
    return next;
  })();

  const entry = { id, promise };
  latestInflight = entry;
  try {
    return await promise;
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
