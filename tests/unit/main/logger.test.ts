import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../../../src/main/logger';
import { makeTempHome } from '../../helpers/temp-home';

describe('createLogger', () => {
  it('writes JSON lines with fields and errors', async () => {
    const home = makeTempHome();
    const logger = createLogger(home);
    logger.log('info', 'skills.add', { count: 2, ok: true });
    logger.log(
      'error',
      'ipc.error',
      { channel: 'skills:add' },
      new Error('boom'),
    );
    await logger.flush();

    const lines = readFileSync(logger.file, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    const first = JSON.parse(lines[0]) as Record<string, unknown>;
    expect(first).toMatchObject({
      level: 'info',
      event: 'skills.add',
      count: 2,
      ok: true,
    });
    expect(typeof first.time).toBe('string');
    const second = JSON.parse(lines[1]) as {
      error: { message: string; stack?: string };
    };
    expect(second.error.message).toBe('boom');
    expect(second.error.stack).toBeTruthy();
  });

  it('rotates the log when it grows past the limit', async () => {
    const home = makeTempHome();
    const logger = createLogger(home, { maxBytes: 300 });
    for (let index = 0; index < 8; index += 1) {
      logger.log('info', 'walkthrough.step', { index, note: 'x'.repeat(40) });
    }
    await logger.flush();
    expect(existsSync(join(home, '.skillpack', 'logs', 'app.log.1'))).toBe(
      true,
    );
  });

  it('creates the logs directory lazily', async () => {
    const home = makeTempHome();
    const logger = createLogger(home);
    expect(existsSync(logger.dir)).toBe(false);
    logger.log('info', 'app.start');
    await logger.flush();
    expect(existsSync(logger.file)).toBe(true);
  });
});
