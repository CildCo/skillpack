// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  RegistryIndex,
  RegistryStatus,
} from '../../../src/core/types.js';
import {
  clearRegistryIndex,
  clearRegistryStatus,
  getCachedRegistryStatus,
  loadRegistryIndex,
  loadRegistryStatus,
  setRegistryIndex,
  setRegistryStatus,
} from '../../../src/renderer/src/registry-store';

function index(): RegistryIndex {
  return {
    schemaVersion: 3,
    generatedAt: '2026-01-01T00:00:00Z',
    registryUrl: 'https://example.test/index.json',
    entries: [],
  };
}

function installApi(load: () => Promise<RegistryIndex | null>): void {
  (window as unknown as { skillpack: unknown }).skillpack = {
    registryIndex: vi.fn(load),
  };
}

describe('registry store', () => {
  beforeEach(() => {
    clearRegistryIndex();
  });

  it('loads the index once and shares it', async () => {
    const value = index();
    const load = vi.fn(async () => value);
    installApi(load);

    const first = await loadRegistryIndex();
    const second = await loadRegistryIndex();

    expect(first).toBe(value);
    expect(second).toBe(value);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('shares one in-flight request', async () => {
    const value = index();
    const load = vi.fn(async () => value);
    installApi(load);

    const [first, second] = await Promise.all([
      loadRegistryIndex(),
      loadRegistryIndex(),
    ]);

    expect(first).toBe(value);
    expect(second).toBe(value);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('keeps an index set by a refresh', async () => {
    const refreshed = index();
    const load = vi.fn(async () => index());
    installApi(load);

    setRegistryIndex(refreshed);
    expect(await loadRegistryIndex()).toBe(refreshed);
    expect(load).not.toHaveBeenCalled();
  });

  it('reloads after the cache is cleared or forced', async () => {
    const load = vi.fn(async () => index());
    installApi(load);

    await loadRegistryIndex();
    clearRegistryIndex();
    await loadRegistryIndex();
    await loadRegistryIndex({ force: true });

    expect(load).toHaveBeenCalledTimes(3);
  });
});

function status(overrides: Partial<RegistryStatus> = {}): RegistryStatus {
  return {
    configured: true,
    custom: false,
    bundled: false,
    sourceUrl: 'https://example.test/index.json',
    fetchedAt: '2026-12-16T00:00:00Z',
    entryCount: 2,
    fromCache: true,
    lastCheckedAt: null,
    updateAvailable: false,
    remoteEntryCount: null,
    ...overrides,
  };
}

describe('registry status store', () => {
  beforeEach(() => {
    clearRegistryStatus();
  });

  it('loads once and caches the status', async () => {
    const value = status();
    const load = vi.fn().mockResolvedValue(value);
    (window as unknown as { skillpack: unknown }).skillpack = {
      registryStatus: load,
    };
    const first = await loadRegistryStatus();
    const second = await loadRegistryStatus();
    expect(first).toBe(value);
    expect(second).toBe(value);
    expect(getCachedRegistryStatus()).toBe(value);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('shares one in-flight request', async () => {
    const value = status();
    let resolve: (value: RegistryStatus) => void = () => undefined;
    const pending = new Promise<RegistryStatus>((done) => {
      resolve = done;
    });
    const load = vi.fn().mockReturnValue(pending);
    (window as unknown as { skillpack: unknown }).skillpack = {
      registryStatus: load,
    };
    const a = loadRegistryStatus();
    const b = loadRegistryStatus();
    resolve(value);
    expect(await a).toBe(await b);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('force reload bypasses and updates the cache', async () => {
    const first = status({ entryCount: 1 });
    const second = status({ entryCount: 2 });
    const load = vi
      .fn()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);
    (window as unknown as { skillpack: unknown }).skillpack = {
      registryStatus: load,
    };
    expect(await loadRegistryStatus()).toEqual(first);
    expect(await loadRegistryStatus({ force: true })).toEqual(second);
    expect(getCachedRegistryStatus()).toEqual(second);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('supports set and clear', async () => {
    const value = status();
    setRegistryStatus(value);
    expect(await loadRegistryStatus()).toBe(value);
    clearRegistryStatus();
    expect(getCachedRegistryStatus()).toBeNull();
  });
});
