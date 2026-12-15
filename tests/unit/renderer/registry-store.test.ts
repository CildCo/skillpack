// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RegistryIndex } from '../../../src/core/types.js';
import {
  clearRegistryIndex,
  loadRegistryIndex,
  setRegistryIndex,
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
