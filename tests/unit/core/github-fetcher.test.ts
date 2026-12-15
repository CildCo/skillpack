import { describe, expect, it, vi } from 'vitest';
import { GitHubFetcher } from '../../../src/core/github-fetcher.js';

describe('GitHubFetcher', () => {
  it('resolves a ref and reads repo metadata through the injected fetch', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith('/commits/main')) {
        return new Response(JSON.stringify({ sha: 'a'.repeat(40) }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          stargazers_count: 10,
          pushed_at: '2026-12-10T00:00:00Z',
          license: { spdx_id: 'MIT' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    const fetcher = new GitHubFetcher({ fetchImpl: fetchImpl as typeof fetch });
    await expect(
      fetcher.resolveCommit('obra/superpowers', 'main'),
    ).resolves.toBe('a'.repeat(40));
    await expect(fetcher.repoMeta('obra/superpowers')).resolves.toEqual({
      stars: 10,
      license: 'MIT',
      pushedAt: '2026-12-10T00:00:00Z',
    });
  });

  it('rejects a non-GitHub repo', async () => {
    const fetcher = new GitHubFetcher({ fetchImpl: vi.fn() as typeof fetch });
    await expect(fetcher.resolveCommit('../evil', 'main')).rejects.toThrow();
  });
});
