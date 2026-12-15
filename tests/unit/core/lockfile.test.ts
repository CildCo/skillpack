import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lockPath, readLock, writeLock } from '../../../src/core/lockfile.js';
import { makeTempHome } from '../../helpers/temp-home.js';

describe('lockfile v2', () => {
  it('migrates a v1 lock entry to a local source in memory', async () => {
    const home = makeTempHome();
    mkdirSync(join(home, '.skillpack'), { recursive: true });
    writeFileSync(
      lockPath(home),
      JSON.stringify({
        version: 1,
        skills: {
          demo: {
            name: 'demo',
            sourcePath: '/tmp/demo',
            hash: 'a'.repeat(64),
            targets: ['claude'],
            installedAt: '2026-12-10T00:00:00Z',
          },
        },
      }),
    );
    const lock = await readLock(home);
    expect(lock.version).toBe(3);
    expect(lock.skills.demo.source).toEqual({
      kind: 'local',
      path: '/tmp/demo',
    });
  });

  it('round-trips a GitHub source and writes version 3', async () => {
    const home = makeTempHome();
    await writeLock(home, {
      version: 2,
      skills: {
        demo: {
          name: 'demo',
          sourcePath: '/tmp/cache/demo',
          source: {
            kind: 'github',
            repo: 'obra/superpowers',
            path: 'skills/brainstorming',
            commit: 'a'.repeat(40),
            registryId: 'obra-superpowers-brainstorming',
            url: 'https://github.com/obra/superpowers',
          },
          hash: 'b'.repeat(64),
          targets: ['claude'],
          installedAt: '2026-12-10T00:00:00Z',
        },
      },
    });
    const raw = JSON.parse(readFileSync(lockPath(home), 'utf8'));
    expect(raw.version).toBe(3);
    const lock = await readLock(home);
    expect(lock.skills.demo.source).toMatchObject({
      kind: 'github',
      commit: 'a'.repeat(40),
    });
  });
});
