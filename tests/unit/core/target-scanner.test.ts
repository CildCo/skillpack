import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverSkillDirs } from '../../../src/core/target-scanner';
import type { SkillpackConfig } from '../../../src/core/types';

function tempDir(prefix: string): string {
  mkdirSync(join(process.cwd(), 'tmp'), { recursive: true });
  return mkdtempSync(join(process.cwd(), 'tmp', prefix));
}

function skillDir(path: string): void {
  mkdirSync(path, { recursive: true });
  writeFileSync(
    join(path, 'SKILL.md'),
    '---\nname: demo\ndescription: demo\n---\n',
  );
}

function config(overrides: Partial<SkillpackConfig> = {}): SkillpackConfig {
  return {
    version: 1,
    language: 'en',
    theme: 'system',
    audit: { failOn: 'none' },
    targets: {},
    registry: { updateCheck: 'off' },
    ...overrides,
  } as SkillpackConfig;
}

describe('discoverSkillDirs', () => {
  it('finds known, skills, and parent candidates', async () => {
    const home = tempDir('scan-home-');
    skillDir(join(home, '.claude', 'skills', 'alpha'));
    mkdirSync(join(home, '.codex', 'skills'), { recursive: true });
    skillDir(join(home, 'project', '.claude', 'skills', 'alpha'));
    skillDir(join(home, 'project', 'work', 'skills', 'beta'));
    skillDir(join(home, 'project', 'bundle', 'gamma'));
    mkdirSync(join(home, 'empty-custom'), { recursive: true });
    const result = await discoverSkillDirs({
      home,
      roots: [home],
      config: config(),
    });
    const byPath = Object.fromEntries(
      result.candidates.map((item) => [item.path, item]),
    );
    expect(byPath[join(home, '.claude', 'skills')]).toMatchObject({
      suggestedAgentId: 'claude',
      isKnownDefault: true,
      skillCount: 1,
    });
    expect(byPath[join(home, '.codex', 'skills')]).toMatchObject({
      suggestedAgentId: 'codex',
      isKnownDefault: true,
      skillCount: 0,
    });
    expect(byPath[join(home, 'project', '.claude', 'skills')]).toMatchObject({
      suggestedAgentId: 'claude',
      isKnownDefault: false,
      skillCount: 1,
    });
    expect(byPath[join(home, 'project', 'work', 'skills')]).toMatchObject({
      source: 'skills-dir',
      skillCount: 1,
    });
    expect(byPath[join(home, 'project', 'bundle')]).toMatchObject({
      source: 'skill-md-parent',
      skillCount: 1,
    });
    expect(byPath[join(home, 'empty-custom')]).toBeUndefined();
  });

  it('skips excluded directories and symlinks', async () => {
    const home = tempDir('scan-home-');
    skillDir(join(home, 'node_modules', 'pkg', 'skills', 'alpha'));
    skillDir(join(home, 'AppData', 'work', 'skills', 'beta'));
    skillDir(join(home, '.skillpack', 'cache', 'sources', 'gamma'));
    const outside = tempDir('scan-outside-');
    skillDir(join(outside, 'skills', 'gamma'));
    symlinkSync(outside, join(home, 'linked'), 'junction');
    const result = await discoverSkillDirs({
      home,
      roots: [home],
      config: config(),
    });
    expect(result.candidates.map((item) => item.path)).not.toContain(
      join(home, 'node_modules', 'pkg', 'skills'),
    );
    expect(result.candidates.map((item) => item.path)).not.toContain(
      join(home, 'AppData', 'work', 'skills'),
    );
    expect(result.candidates.map((item) => item.path)).not.toContain(
      join(home, 'linked', 'skills'),
    );
    expect(
      result.candidates.some((item) => item.path.includes('.skillpack')),
    ).toBe(false);
  });

  it('marks configured paths, respects depth, and truncates at maxDirs', async () => {
    const home = tempDir('scan-home-');
    skillDir(join(home, '.claude', 'skills', 'alpha'));
    skillDir(join(home, 'deep', 'one', 'two', 'skills', 'beta'));
    const configured = await discoverSkillDirs({
      home,
      roots: [home],
      config: config({
        targets: {
          claude: { skillsDir: join(home, '.claude', 'skills'), enabled: true },
        },
      }),
    });
    expect(
      configured.candidates.find((item) => item.isKnownDefault)?.configured,
    ).toBe(true);

    const shallow = await discoverSkillDirs({
      home,
      roots: [home],
      config: config(),
      maxDepth: 2,
    });
    expect(shallow.candidates.map((item) => item.path)).not.toContain(
      join(home, 'deep', 'one', 'two', 'skills'),
    );

    const truncated = await discoverSkillDirs({
      home,
      roots: [home],
      config: config(),
      maxDirs: 1,
    });
    expect(truncated.truncated).toBe(true);
  });

  it('stops counting when the deadline is exceeded', async () => {
    const home = tempDir('scan-home-');
    skillDir(join(home, 'project', 'skills', 'alpha'));
    const times = [0, 0, 100];
    const result = await discoverSkillDirs({
      home,
      roots: [home],
      config: config(),
      timeoutMs: 5,
      now: () => times.shift() ?? 100,
    });
    expect(result.truncated).toBe(true);
  });

  it('marks a disabled known target path as configured', async () => {
    const home = tempDir('scan-home-');
    skillDir(join(home, '.claude', 'skills', 'alpha'));
    const result = await discoverSkillDirs({
      home,
      roots: [home],
      config: config({
        targets: {
          claude: {
            skillsDir: join(home, '.claude', 'skills'),
            enabled: false,
          },
        },
      }),
    });
    expect(
      result.candidates.find((item) => item.isKnownDefault)?.configured,
    ).toBe(true);
  });

  it('rejects relative scan roots', async () => {
    const home = tempDir('scan-home-');
    await expect(
      discoverSkillDirs({
        home,
        roots: ['relative/path'],
        config: config(),
      }),
    ).rejects.toThrow(/absolute/);
  });
});
