import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, unlink } from 'node:fs/promises';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { SkillpackError } from './errors.js';

interface LockRecord {
  token: string;
  pid: number;
  host: string;
  startedAt: string;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const POLL_MIN_MS = 120;
const POLL_JITTER_MS = 120;
const REMOTE_STALE_MS = 15 * 60_000;

const held = new AsyncLocalStorage<true>();
const queues = new Map<string, Promise<unknown>>();

export function opsLockPath(home: string): string {
  return join(home, '.skillpack', 'ops.lock');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function readRecord(path: string): Promise<LockRecord | null> {
  try {
    const raw = JSON.parse(await readFile(path, 'utf8')) as LockRecord;
    if (
      typeof raw.token !== 'string' ||
      typeof raw.pid !== 'number' ||
      typeof raw.host !== 'string' ||
      typeof raw.startedAt !== 'string'
    ) {
      return null;
    }
    return raw;
  } catch {
    return null;
  }
}

async function acquire(home: string, timeoutMs: number): Promise<LockRecord> {
  const path = opsLockPath(home);
  await mkdir(dirname(path), { recursive: true });
  const record: LockRecord = {
    token: randomUUID(),
    pid: process.pid,
    host: hostname(),
    startedAt: new Date().toISOString(),
  };
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const handle = await open(path, 'wx');
      try {
        await handle.writeFile(`${JSON.stringify(record)}\n`);
      } finally {
        await handle.close();
      }
      return record;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const existing = await readRecord(path);
    if (!existing) {
      if (Date.now() >= deadline) {
        throw new SkillpackError(
          'skillpack operation lock is unreadable; remove .skillpack/ops.lock and retry',
          'CONFIG',
        );
      }
      await sleep(POLL_MIN_MS);
      continue;
    }
    const sameHost = existing.host === record.host;
    const startedAt = Date.parse(existing.startedAt);
    const stale = sameHost
      ? !isAlive(existing.pid)
      : !Number.isFinite(startedAt) || Date.now() - startedAt > REMOTE_STALE_MS;
    if (stale) {
      const current = await readRecord(path);
      if (current?.token === existing.token) {
        await unlink(path).catch(() => undefined);
      }
      continue;
    }
    if (Date.now() >= deadline) {
      throw new SkillpackError(
        'another skillpack instance is modifying skills; try again shortly',
        'CONFLICT',
      );
    }
    await sleep(POLL_MIN_MS + Math.floor(Math.random() * POLL_JITTER_MS));
  }
}

async function release(home: string, record: LockRecord): Promise<void> {
  const current = await readRecord(opsLockPath(home));
  if (current?.token !== record.token) return;
  await unlink(opsLockPath(home)).catch(() => undefined);
}

export async function withProcessLock<T>(
  home: string,
  fn: () => Promise<T>,
  options: { timeoutMs?: number } = {},
): Promise<T> {
  if (held.getStore()) return fn();
  const previous = queues.get(home) ?? Promise.resolve();
  const run = previous.then(async () => {
    const record = await acquire(home, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    try {
      return await held.run(true, fn);
    } finally {
      await release(home, record);
    }
  });
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  queues.set(home, tail);
  void tail.then(() => {
    if (queues.get(home) === tail) queues.delete(home);
  });
  return run;
}
