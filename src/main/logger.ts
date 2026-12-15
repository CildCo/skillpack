import { appendFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

export type LogLevel = 'info' | 'warn' | 'error';

export type LogFields = Record<string, unknown>;

export interface Logger {
  readonly dir: string;
  readonly file: string;
  log: (
    level: LogLevel,
    event: string,
    fields?: LogFields,
    error?: unknown,
  ) => void;
  flush: () => Promise<void>;
}

function serialize(entry: Record<string, unknown>): string {
  try {
    return `${JSON.stringify(entry)}\n`;
  } catch {
    return `${JSON.stringify({
      time: entry.time,
      level: entry.level,
      event: entry.event,
      note: 'unserializable fields',
    })}\n`;
  }
}

export function createLogger(
  home: string,
  options: { maxBytes?: number } = {},
): Logger {
  const maxBytes = options.maxBytes ?? 1024 * 1024;
  const dir = join(home, '.skillpack', 'logs');
  const file = join(dir, 'app.log');
  let queue: Promise<void> = Promise.resolve();

  const log = (
    level: LogLevel,
    event: string,
    fields: LogFields = {},
    error?: unknown,
  ) => {
    const entry: Record<string, unknown> = {
      time: new Date().toISOString(),
      level,
      event,
      ...fields,
    };
    if (error !== undefined) {
      const value = error instanceof Error ? error : new Error(String(error));
      entry.error = {
        name: value.name,
        message: value.message,
        stack: value.stack?.slice(0, 8000),
      };
    }
    const line = serialize(entry);
    queue = queue
      .then(async () => {
        await mkdir(dir, { recursive: true });
        const info = await stat(file).catch(() => null);
        if (info && info.size > maxBytes) {
          await rm(`${file}.1`, { force: true });
          await rename(file, `${file}.1`);
        }
        await appendFile(file, line, 'utf8');
      })
      .catch(() => undefined);
  };

  return {
    dir,
    file,
    log,
    flush: () => queue,
  };
}
