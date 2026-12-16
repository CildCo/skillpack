import type { InstalledOverview, TargetStatus } from '@shared/ipc';
import { useCallback, useEffect, useState } from 'react';
import { api } from './api';

export interface InstalledData {
  overview: InstalledOverview;
  targets: TargetStatus[];
}

export interface InstalledStoreState {
  data: InstalledData | null;
  loading: boolean;
  error: string | null;
}

const STALE_MS = 5_000;
const EMPTY_OVERVIEW: InstalledOverview = { packages: [], localSkills: [] };

let current: InstalledStoreState = {
  data: null,
  loading: false,
  error: null,
};
let loadedAt: number | null = null;
let generation = 0;
let inflight: { promise: Promise<InstalledData> } | null = null;
const listeners = new Set<() => void>();

function notify(next: InstalledStoreState): void {
  current = next;
  for (const listener of listeners) listener();
}

function hasApi(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean((window as { skillpack?: unknown }).skillpack)
  );
}

async function fetchData(): Promise<InstalledData> {
  if (!hasApi()) {
    return { overview: EMPTY_OVERVIEW, targets: [] };
  }
  const [overview, targets] = await Promise.all([
    typeof api.listPackages === 'function'
      ? (api.listPackages() as Promise<InstalledOverview>)
      : Promise.resolve(EMPTY_OVERVIEW),
    typeof api.detect === 'function'
      ? (api.detect() as Promise<TargetStatus[]>)
      : Promise.resolve<TargetStatus[]>([]),
  ]);
  return { overview: overview ?? EMPTY_OVERVIEW, targets: targets ?? [] };
}

function startFetch(): Promise<InstalledData> {
  if (inflight) return inflight.promise;
  const requestGeneration = generation;
  const run = async (): Promise<InstalledData> => {
    if (current.data === null) {
      notify({ ...current, loading: true, error: null });
    }
    try {
      const data = await fetchData();
      if (requestGeneration === generation) {
        loadedAt = Date.now();
        notify({ data, loading: false, error: null });
      }
      return data;
    } catch (error) {
      if (requestGeneration === generation) {
        notify({
          ...current,
          loading: false,
          error: (error as Error).message,
        });
      }
      throw error;
    }
  };
  const promise = run();
  const entry = { promise };
  inflight = entry;
  const clear = () => {
    if (inflight === entry) inflight = null;
  };
  void promise.then(clear, clear);
  return promise;
}

export function loadInstalledData(
  options: { force?: boolean; revalidate?: boolean } = {},
): Promise<InstalledData | null> {
  const { force = false, revalidate = false } = options;
  if (!force && current.data) {
    if (
      revalidate &&
      (loadedAt === null || Date.now() - loadedAt >= STALE_MS)
    ) {
      void startFetch().catch(() => undefined);
    }
    return Promise.resolve(current.data);
  }
  if (force) {
    const run = async (): Promise<InstalledData> => {
      if (inflight) await inflight.promise.catch(() => undefined);
      return startFetch();
    };
    return run();
  }
  if (inflight) return inflight.promise;
  return startFetch();
}

export function invalidateInstalledData(): void {
  generation += 1;
  loadedAt = null;
  inflight = null;
  notify({ data: null, loading: false, error: null });
}

export function resetInstalledStore(): void {
  invalidateInstalledData();
}

export async function reloadInstalledData(force = false): Promise<void> {
  if (force) invalidateInstalledData();
  try {
    await loadInstalledData({ force, revalidate: !force });
  } catch {
    // Error is kept in the shared state for the page to render.
  }
}

export function useInstalledData(): InstalledStoreState & {
  reload: (force?: boolean) => Promise<void>;
} {
  const [state, setState] = useState<InstalledStoreState>(current);
  useEffect(() => {
    const listener = () => setState(current);
    listeners.add(listener);
    setState(current);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  const reload = useCallback(
    (force = false) => reloadInstalledData(force),
    [],
  );
  return { ...state, reload };
}
