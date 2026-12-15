import { createArchiveTransport } from './archive.js';
import { createCacheTransport } from './cache.js';
import { createFileTransport, JSDELIVR_BASE, RAW_BASE } from './files.js';
import { createGitTransport } from './git.js';
import type {
  AcquireAttempt,
  AcquireContext,
  Transport,
  TransportId,
} from './types.js';

export const DEFAULT_TRANSPORTS: Transport[] = [
  createCacheTransport(),
  createArchiveTransport(),
  createFileTransport('raw', RAW_BASE),
  createFileTransport('jsdelivr', JSDELIVR_BASE),
  createGitTransport(),
];

export async function acquireSkill(
  ctx: AcquireContext,
  transports: Transport[] = DEFAULT_TRANSPORTS,
): Promise<{
  dir: string;
  transport: TransportId;
  attempts: AcquireAttempt[];
}> {
  const attempts: AcquireAttempt[] = [];
  for (const transport of transports) {
    const started = Date.now();
    if (!(await transport.available(ctx))) continue;
    try {
      const result = await transport.fetch(ctx);
      attempts.push({
        transport: transport.id,
        outcome: 'ok',
        bytes: result.bytes,
        elapsedMs: Date.now() - started,
      });
      return { dir: result.dir, transport: transport.id, attempts };
    } catch (error) {
      attempts.push({
        transport: transport.id,
        outcome: 'failed',
        bytes: 0,
        elapsedMs: Date.now() - started,
        error: (error as Error).message,
      });
    }
  }
  const detail = attempts
    .map((attempt) => `${attempt.transport}: ${attempt.error ?? 'failed'}`)
    .join('; ');
  throw new Error(`all transports failed (${detail})`);
}
