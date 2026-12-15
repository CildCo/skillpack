import { describe, expect, it, vi } from 'vitest';
import type { VerifyResult } from '../../../src/core/targets/verify.js';
import { verifyHostSkill } from '../../../src/main/host-verify.js';

describe('verifyHostSkill', () => {
  it('returns unverified for a target with no native list command', async () => {
    const run = vi.fn();
    const result = await verifyHostSkill('claude', 'demo', run);
    expect(result).toEqual({ status: 'unverified' });
    expect(run).not.toHaveBeenCalled();
  });

  it('runs the native list command for a known target', async () => {
    const run = vi.fn(
      async (): Promise<VerifyResult> => ({
        status: 'visible',
        visibleCount: 3,
      }),
    );
    const result = await verifyHostSkill('gemini', 'demo', run);
    expect(result.status).toBe('visible');
    expect(run).toHaveBeenCalledWith(
      ['gemini', 'skills', 'list', '--all'],
      'demo',
      expect.any(Function),
      15_000,
      process.platform === 'win32',
    );
  });
});
