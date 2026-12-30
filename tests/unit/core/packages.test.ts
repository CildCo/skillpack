import { describe, expect, it } from 'vitest';
import {
  countComponents,
  findManifestDirs,
  nearestPackageDir,
  packageFilePaths,
  relativeToPackage,
} from '../../../src/core/packages.js';

const paths = [
  '.claude-plugin/plugin.json',
  'skills/tdd/SKILL.md',
  'skills/tdd/notes.md',
  'hooks/check.sh',
  'plugins/team-a/.claude-plugin/plugin.json',
  'plugins/team-a/skills/review/SKILL.md',
  'plugins/team-a/commands/review.md',
  'plugins/team-a/agents/reviewer.md',
  'docs/readme.md',
  'tests/fixture/SKILL.md',
];

describe('findManifestDirs', () => {
  it('finds nested manifest directories', () => {
    expect(findManifestDirs(paths)).toEqual(['', 'plugins/team-a']);
  });

  it('recognizes cursor plugin manifests', () => {
    const cursorPaths = [
      'plugins/pstack/.cursor-plugin/plugin.json',
      'plugins/pstack/skills/one/SKILL.md',
      'docs/guide.md',
    ];
    const dirs = findManifestDirs(cursorPaths);
    expect(dirs).toEqual(['plugins/pstack']);
    expect(nearestPackageDir('plugins/pstack/skills/one', dirs)).toBe(
      'plugins/pstack',
    );
    expect(packageFilePaths('plugins/pstack', cursorPaths, dirs)).toEqual([
      'plugins/pstack/.cursor-plugin/plugin.json',
      'plugins/pstack/skills/one/SKILL.md',
    ]);
  });
});

describe('nearestPackageDir', () => {
  it('assigns a skill to the deepest package', () => {
    const dirs = findManifestDirs(paths);
    expect(nearestPackageDir('plugins/team-a/skills/review', dirs)).toBe(
      'plugins/team-a',
    );
    expect(nearestPackageDir('skills/tdd', dirs)).toBe('');
    expect(nearestPackageDir('tests/fixture', dirs)).toBe('');
  });

  it('returns null when no package contains the skill', () => {
    const dirs = findManifestDirs(['other/.claude-plugin/plugin.json']);
    expect(nearestPackageDir('skills/tdd', dirs)).toBeNull();
  });
});

describe('countComponents', () => {
  it('counts commands, agents, and hooks inside a package', () => {
    const dirs = findManifestDirs(paths);
    expect(countComponents('plugins/team-a', paths, dirs)).toEqual({
      commands: 1,
      agents: 1,
      hooks: 0,
    });
    expect(countComponents('', paths, dirs)).toEqual({
      commands: 0,
      agents: 0,
      hooks: 1,
    });
  });
});

describe('packageFilePaths', () => {
  it('keeps manifests and component folders but drops docs and tests', () => {
    const dirs = findManifestDirs(paths);
    const files = packageFilePaths('', paths, dirs);
    expect(files).toContain('.claude-plugin/plugin.json');
    expect(files).toContain('skills/tdd/SKILL.md');
    expect(files).toContain('hooks/check.sh');
    expect(files).not.toContain('docs/readme.md');
    expect(files).not.toContain('tests/fixture/SKILL.md');
    expect(files).not.toContain('plugins/team-a/skills/review/SKILL.md');
  });
});

describe('relativeToPackage', () => {
  it('returns an empty path when the skill is the package root', () => {
    expect(relativeToPackage('skills/tdd', 'skills/tdd')).toBe('');
  });

  it('returns the path inside the package', () => {
    expect(relativeToPackage('skills/tdd/references/a.md', 'skills/tdd')).toBe(
      'references/a.md',
    );
  });

  it('keeps the path when it is outside the package', () => {
    expect(relativeToPackage('skills/tdd', '')).toBe('skills/tdd');
    expect(relativeToPackage('other/skill', 'skills/tdd')).toBe('other/skill');
  });
});
