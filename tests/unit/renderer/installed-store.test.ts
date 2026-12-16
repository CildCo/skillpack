// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  invalidateInstalledData,
  loadInstalledData,
  resetInstalledStore,
} from '../../../src/renderer/src/installed-store';

function installApi(
  overrides: {
    listPackages?: ReturnType<typeof vi.fn>;
    detect?: ReturnType<typeof vi.fn>;
  } = {},
) {
  const api = {
    listPackages:
      overrides.listPackages ??
      vi.fn().mockResolvedValue({ packages: [], localSkills: [] }),
    detect: overrides.detect ?? vi.fn().mockResolvedValue([]),
  };
  (window as unknown as { skillpack: unknown }).skillpack = api;
  return api;
}

async function waitForCalls(fn: ReturnType<typeof vi.fn>, count: number) {
  for (let i = 0; i < 20 && fn.mock.calls.length < count; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

describe('installed store', () => {
  beforeEach(() => {
    resetInstalledStore();
  });

  it('loads once, shares the cache, and shares in-flight requests', async () => {
    const api = installApi();
    const [a, b] = await Promise.all([
      loadInstalledData(),
      loadInstalledData(),
    ]);
    expect(a).toBe(b);
    const c = await loadInstalledData();
    expect(c).toBe(a);
    expect(api.listPackages).toHaveBeenCalledTimes(1);
    expect(api.detect).toHaveBeenCalledTimes(1);
  });

  it('force reload bypasses the cache and replaces data', async () => {
    const listPackages = vi
      .fn()
      .mockResolvedValueOnce({ packages: [], localSkills: [] })
      .mockResolvedValueOnce({ packages: [{ id: 'pkg' }], localSkills: [] });
    const api = installApi({ listPackages });
    await loadInstalledData();
    const next = await loadInstalledData({ force: true });
    expect(next?.overview.packages).toHaveLength(1);
    expect(api.listPackages).toHaveBeenCalledTimes(2);
  });

  it('invalidate clears cached data so the next load refetches', async () => {
    const api = installApi();
    await loadInstalledData();
    invalidateInstalledData();
    await loadInstalledData();
    expect(api.listPackages).toHaveBeenCalledTimes(2);
  });

  it('revalidate triggers a background refresh only after the stale window', async () => {
    const now = vi.spyOn(Date, 'now');
    let time = 1_700_000_000_000;
    now.mockImplementation(() => time);
    try {
      const api = installApi();
      await loadInstalledData();
      const cached = await loadInstalledData({ revalidate: true });
      expect(cached).not.toBeNull();
      expect(api.listPackages).toHaveBeenCalledTimes(1);
      time += 6_000;
      await loadInstalledData({ revalidate: true });
      await waitForCalls(api.listPackages, 2);
      expect(api.listPackages).toHaveBeenCalledTimes(2);
      await loadInstalledData({ revalidate: true });
      expect(api.listPackages).toHaveBeenCalledTimes(2);
    } finally {
      now.mockRestore();
    }
  });

  it('keeps the latest response when an older request resolves late', async () => {
    let resolveFirst: (value: unknown) => void = () => undefined;
    let resolveSecond: (value: unknown) => void = () => undefined;
    const first = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    const second = new Promise((resolve) => {
      resolveSecond = resolve;
    });
    const listPackages = vi
      .fn()
      .mockReturnValueOnce(first)
      .mockReturnValueOnce(second);
    installApi({ listPackages });
    const firstLoad = loadInstalledData();
    invalidateInstalledData();
    const secondLoad = loadInstalledData();
    resolveSecond({ packages: [{ id: 'new' }], localSkills: [] });
    await secondLoad;
    resolveFirst({ packages: [{ id: 'old' }], localSkills: [] });
    await firstLoad;
    const state = await loadInstalledData();
    expect(state?.overview.packages[0].id).toBe('new');
  });
});
