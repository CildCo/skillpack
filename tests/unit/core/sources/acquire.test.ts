import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { acquireSkill } from '../../../../src/core/sources/acquire.js';
import type { Transport } from '../../../../src/core/sources/types.js';

function ctx() {
  return {
    entry: { id: 'x', name: 'x', files: [], hash: '0'.repeat(64) } as never,
    cacheDir: join(process.cwd(), 'tmp', 'acquire-cache'),
  };
}

function transport(
  id: Transport['id'],
  behaviour: 'ok' | 'fail' | 'unavailable',
): Transport {
  return {
    id,
    available: async () => behaviour !== 'unavailable',
    fetch: async () => {
      if (behaviour === 'fail') throw new Error(`${id} failed`);
      return { dir: `/tmp/${id}`, bytes: 1 };
    },
  };
}

describe('acquireSkill', () => {
  it('falls through to the next transport', async () => {
    const result = await acquireSkill(ctx(), [
      transport('archive', 'fail'),
      transport('raw', 'ok'),
      transport('jsdelivr', 'ok'),
    ]);
    expect(result.transport).toBe('raw');
    expect(result.attempts.map((attempt) => attempt.outcome)).toEqual([
      'failed',
      'ok',
    ]);
  });

  it('skips unavailable transports without an attempt', async () => {
    const result = await acquireSkill(ctx(), [
      transport('cache', 'unavailable'),
      transport('raw', 'ok'),
    ]);
    expect(result.attempts).toHaveLength(1);
    expect(result.transport).toBe('raw');
  });

  it('throws with every failure when all transports fail', async () => {
    await expect(
      acquireSkill(ctx(), [
        transport('archive', 'fail'),
        transport('raw', 'fail'),
      ]),
    ).rejects.toThrow('all transports failed');
  });
});
