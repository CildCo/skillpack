import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  allTargets,
  detectTargets,
  isKnownSkillsDir,
  KNOWN_TARGETS,
  resolveTargetPathInfo,
} from '../../../src/core/targets.js';
import type { SkillpackConfig } from '../../../src/core/types.js';
import { makeTempHome } from '../../helpers/temp-home.js';

describe('KNOWN_TARGETS', () => {
  it('includes only the verified agent targets', () => {
    const ids = KNOWN_TARGETS.map((target) => target.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'claude',
        'codex',
        'opencode',
        'gemini',
        'grok',
        'openclaw',
        'hermes',
        'pi',
        'agents',
      ]),
    );
    for (const id of [
      'continue',
      'cursor',
      'windsurf',
      'cline',
      'roo',
      'workbuddy',
    ]) {
      expect(ids).not.toContain(id);
    }
  });

  it('uses a custom target display name', () => {
    const config: SkillpackConfig = {
      version: 1,
      theme: 'system',
      content: { failOn: 'none' },
      targets: {
        mytool: { name: 'My Tool', skillsDir: 'D:/skills', enabled: true },
      },
    };
    expect(
      allTargets(config).find((target) => target.id === 'mytool')?.name,
    ).toBe('My Tool');
  });

  it('marks Codex .system as protected', () => {
    const codex = KNOWN_TARGETS.find((target) => target.id === 'codex');
    expect(codex?.protectedNames).toContain('.system');
  });
});

describe('detectTargets', () => {
  it('finds existing skills dirs without creating new ones', async () => {
    const home = makeTempHome();
    const statuses = await detectTargets({ home });
    const claude = statuses.find((status) => status.id === 'claude');
    expect(claude?.exists).toBe(true);
    expect(claude?.skillsDir).toContain('.claude');
  });

  it('reports missing targets as not installed', async () => {
    const statuses = await detectTargets({ home: makeTempHome() });
    const gemini = statuses.find((status) => status.id === 'gemini');
    expect(gemini?.exists).toBe(false);
  });

  it('does not count Codex .system skills', async () => {
    const home = makeTempHome();
    mkdirSync(join(home, '.codex', 'skills', '.system'), { recursive: true });
    const statuses = await detectTargets({ home });
    const codex = statuses.find((status) => status.id === 'codex');
    expect(codex?.skillCount).toBe(0);
  });

  it('only allows known skills directories to be opened', async () => {
    const home = makeTempHome();
    const statuses = await detectTargets({ home });
    const claude = statuses.find((status) => status.id === 'claude');
    expect(isKnownSkillsDir(claude?.skillsDir ?? '', statuses)).toBe(true);
    expect(isKnownSkillsDir('/bad/path', statuses)).toBe(false);
  });

  it('reports the path source and known flag', async () => {
    const home = makeTempHome();
    const statuses = await detectTargets({ home });
    const claude = statuses.find((status) => status.id === 'claude');
    expect(claude?.pathSource).toBe('default');
    expect(claude?.known).toBe(true);
  });
});

describe('resolveTargetPathInfo', () => {
  const claude = KNOWN_TARGETS.find((target) => target.id === 'claude');
  const config: SkillpackConfig = {
    version: 1,
    language: 'en',
    theme: 'system',
    content: { failOn: 'none' },
    targets: {},
    registry: { updateCheck: 'off' },
  };

  if (!claude) throw new Error('claude target missing');

  afterEach(() => {
    delete process.env.CLAUDE_CONFIG_DIR;
    delete process.env.CODEX_HOME;
    delete process.env.XDG_CONFIG_HOME;
    delete process.env.SKILLPACK_HOME;
  });

  it('uses the default directory without a config or env override', () => {
    const home = makeTempHome();
    expect(resolveTargetPathInfo(claude, home, config, false)).toEqual({
      skillsDir: join(home, '.claude', 'skills'),
      source: 'default',
    });
  });

  it('prefers an explicit skillsDir from config', () => {
    const home = makeTempHome();
    const custom: SkillpackConfig = {
      ...config,
      targets: { claude: { skillsDir: 'D:/custom/skills', enabled: true } },
    };
    expect(resolveTargetPathInfo(claude, home, custom, true)).toEqual({
      skillsDir: 'D:/custom/skills',
      source: 'custom',
    });
  });

  it('resolves the official Claude config dir from the environment', () => {
    const home = makeTempHome();
    const envDir = join(home, 'profile', '.claude');
    process.env.CLAUDE_CONFIG_DIR = envDir;
    expect(resolveTargetPathInfo(claude, home, config, true)).toEqual({
      skillsDir: join(envDir, 'skills'),
      source: 'env',
      envVar: 'CLAUDE_CONFIG_DIR',
    });
  });

  it('ignores a relative environment override', () => {
    const home = makeTempHome();
    process.env.CLAUDE_CONFIG_DIR = 'relative/.claude';
    expect(resolveTargetPathInfo(claude, home, config, true)).toEqual({
      skillsDir: join(home, '.claude', 'skills'),
      source: 'default',
    });
  });

  it('marks paths as sandboxed under a custom SKILLPACK_HOME', () => {
    const home = makeTempHome();
    process.env.SKILLPACK_HOME = home;
    process.env.CLAUDE_CONFIG_DIR = join(home, 'profile', '.claude');
    expect(resolveTargetPathInfo(claude, home, config, false)).toEqual({
      skillsDir: join(home, '.claude', 'skills'),
      source: 'sandbox',
    });
  });
});
