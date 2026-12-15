import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  opsLockPath,
  withProcessLock,
} from '../../../src/core/process-lock.js';

function tempHome(): string {
  mkdirSync(join(process.cwd(), 'tmp'), { recursive: true });
  const home = mkdtempSync(join(process.cwd(), 'tmp', 'ops-lock-'));
  mkdirSync(join(home, '.skillpack'), { recursive: true });
  return home;
}

function writeOtherLock(home: string, pid: number, host = hostname()): void {
  writeFileSync(
    opsLockPath(home),
    `${JSON.stringify({
      token: 'other',
      pid,
      host,
      startedAt: new Date(0).toISOString(),
    })}\n`,
  );
}

describe('withProcessLock', () => {
  it('serializes operations on the same home', async () => {
    const home = tempHome();
    const order: string[] = [];
    let releaseFirst: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const first = withProcessLock(home, async () => {
      order.push('first-start');
      await gate;
      order.push('first-end');
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const second = withProcessLock(home, async () => {
      order.push('second');
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(order).toEqual(['first-start']);
    releaseFirst();
    await Promise.all([first, second]);
    expect(order).toEqual(['first-start', 'first-end', 'second']);
  });

  it('allows nested calls from the same operation', async () => {
    const home = tempHome();
    const result = await withProcessLock(home, async () =>
      withProcessLock(home, async () => 'inner'),
    );
    expect(result).toBe('inner');
  });

  it('takes over a lock left by a dead process', async () => {
    const home = tempHome();
    writeOtherLock(home, 999999);
    const result = await withProcessLock(home, async () => 'ran');
    expect(result).toBe('ran');
    expect(existsSync(opsLockPath(home))).toBe(false);
  });

  it('reports a busy instance instead of waiting forever', async () => {
    const home = tempHome();
    writeOtherLock(home, process.pid);
    await expect(
      withProcessLock(home, async () => 'never', { timeoutMs: 150 }),
    ).rejects.toThrow(/another skillpack instance/i);
  });

  it('releases the lock when the operation fails', async () => {
    const home = tempHome();
    await expect(
      withProcessLock(home, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    await expect(withProcessLock(home, async () => 'ok')).resolves.toBe('ok');
  });

  it('keeps different homes independent', async () => {
    const first = tempHome();
    const second = tempHome();
    let releaseFirst: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const holding = withProcessLock(first, async () => {
      await gate;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const result = await withProcessLock(second, async () => 'second-home', {
      timeoutMs: 300,
    });
    expect(result).toBe('second-home');
    releaseFirst();
    await holding;
  });
});
