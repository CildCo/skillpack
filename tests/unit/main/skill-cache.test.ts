import { describe, expect, it, vi } from 'vitest';
import { createSkillListCache } from '../../../src/main/skill-cache';

describe('createSkillListCache', () => {
  it('reuses the loader result within the ttl and reloads after expiry', async () => {
    const loader = vi.fn().mockResolvedValue(['a']);
    let now = 0;
    const cache = createSkillListCache(loader, 2000, () => now);

    await expect(cache.get()).resolves.toEqual(['a']);
    now = 1999;
    await cache.get();
    expect(loader).toHaveBeenCalledTimes(1);

    now = 2001;
    await cache.get();
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('reloads after clear', async () => {
    const loader = vi.fn().mockResolvedValue([]);
    const cache = createSkillListCache(loader);
    await cache.get();
    cache.clear();
    await cache.get();
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('does not cache a rejection', async () => {
    const loader = vi
      .fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue(['ok']);
    const cache = createSkillListCache(loader);

    await expect(cache.get()).rejects.toThrow('boom');
    await expect(cache.get()).resolves.toEqual(['ok']);
    expect(loader).toHaveBeenCalledTimes(2);
  });
});
