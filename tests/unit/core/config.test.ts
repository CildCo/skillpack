import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  diffTargetPaths,
  loadConfig,
  parseConfig,
  resetConfig,
  saveConfig,
  writeConfig,
} from '../../../src/core/config.js';
import { makeTempHome } from '../../helpers/temp-home.js';

describe('config', () => {
  it('returns defaults when the file is missing', async () => {
    const home = makeTempHome();
    const config = await loadConfig(home);
    expect(config.theme).toBe('system');
    expect(config.content.failOn).toBe('none');
  });

  it('round-trips target overrides', async () => {
    const home = makeTempHome();
    await saveConfig(home, {
      theme: 'dark',
      audit: { failOn: 'high' },
      targets: { custom: { skillsDir: 'D:/skills', enabled: true } },
    });
    const config = await loadConfig(home);
    expect(config.theme).toBe('dark');
    expect(config.targets.custom.skillsDir).toBe('D:/skills');
  });

  it('round-trips a custom target display name', async () => {
    const home = makeTempHome();
    await saveConfig(home, {
      targets: {
        mytool: { name: 'My Tool', skillsDir: 'D:/skills', enabled: true },
      },
    });
    const config = await loadConfig(home);
    expect(config.targets.mytool.name).toBe('My Tool');
  });

  it('persists the update check frequency and meta URL', async () => {
    const home = makeTempHome();
    await saveConfig(home, {
      registry: {
        url: 'https://example.test/index.json',
        metaUrl: 'https://example.test/index.meta.json',
        updateCheck: 'weekly',
      },
    });
    const config = await loadConfig(home);
    expect(config.registry?.updateCheck).toBe('weekly');
    expect(config.registry?.metaUrl).toBe(
      'https://example.test/index.meta.json',
    );
  });

  it('rejects an invalid config file', async () => {
    const home = makeTempHome();
    mkdirSync(join(home, '.skillpack'), { recursive: true });
    writeFileSync(join(home, '.skillpack', 'config.json'), '{ bad json');
    await expect(loadConfig(home)).rejects.toThrow(/config\.json/);
  });

  it('resetConfig clears target overrides', async () => {
    const home = makeTempHome();
    await saveConfig(home, {
      targets: { mytool: { skillsDir: 'D:/skills', enabled: true } },
    });
    const config = await resetConfig(home);
    expect(config.targets).toEqual({});
  });

  it('persists registry URLs and merges them independently', async () => {
    const home = makeTempHome();
    await saveConfig(home, {
      registry: { url: 'https://example.test/index.json' },
    });
    await saveConfig(home, { registry: { repoUrl: 'https://github.com/o/r' } });
    const config = await loadConfig(home);
    expect(config.registry).toEqual({
      url: 'https://example.test/index.json',
      repoUrl: 'https://github.com/o/r',
      updateCheck: 'daily',
    });
  });

  it('defaults to English and persists Chinese', async () => {
    const home = makeTempHome();
    expect((await loadConfig(home)).language).toBe('en');
    await saveConfig(home, { language: 'zh-CN' });
    expect((await loadConfig(home)).language).toBe('zh-CN');
  });

  it('writeConfig replaces the file instead of merging', async () => {
    const home = makeTempHome();
    await saveConfig(home, {
      targets: {
        a: { skillsDir: 'D:/a', enabled: true },
        b: { skillsDir: 'D:/b', enabled: true },
      },
    });
    const next = parseConfig({
      ...(await loadConfig(home)),
      targets: { a: { skillsDir: 'D:/a2', enabled: true } },
    });

    await writeConfig(home, next);

    const loaded = await loadConfig(home);
    expect(Object.keys(loaded.targets)).toEqual(['a']);
    expect(loaded.targets.a.skillsDir).toBe('D:/a2');
  });

  it('writeConfig can overwrite a corrupted config file', async () => {
    const home = makeTempHome();
    mkdirSync(join(home, '.skillpack'), { recursive: true });
    writeFileSync(join(home, '.skillpack', 'config.json'), '{ bad');
    await writeConfig(home, parseConfig({}));
    expect((await loadConfig(home)).theme).toBe('system');
  });

  it('writeConfig rejects invalid input and leaves the file untouched', async () => {
    const home = makeTempHome();
    await saveConfig(home, { theme: 'dark' });
    const before = readFileSync(
      join(home, '.skillpack', 'config.json'),
      'utf8',
    );

    await expect(
      writeConfig(home, { ...parseConfig({}), theme: 'neon' } as never),
    ).rejects.toThrow();
    expect(readFileSync(join(home, '.skillpack', 'config.json'), 'utf8')).toBe(
      before,
    );
  });

  it('writeConfig leaves no temp file behind', async () => {
    const home = makeTempHome();
    await writeConfig(home, parseConfig({}));
    expect(
      readdirSync(join(home, '.skillpack')).filter((name) =>
        name.includes('.tmp-'),
      ),
    ).toEqual([]);
  });

  it('differences target paths as added, changed, and removed', () => {
    const current = parseConfig({
      targets: {
        a: { skillsDir: 'D:/a', enabled: true },
        b: { skillsDir: 'D:/b', enabled: true },
      },
    });
    const next = parseConfig({
      targets: {
        a: { skillsDir: 'D:/a2', enabled: true },
        c: { skillsDir: 'D:/c', enabled: true },
      },
    });

    expect(diffTargetPaths(current, next)).toEqual({
      added: ['c: D:/c'],
      changed: ['a: D:/a → D:/a2'],
      removed: ['b: D:/b'],
    });
  });
});
