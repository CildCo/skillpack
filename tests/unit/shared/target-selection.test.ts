import { describe, expect, it } from 'vitest';
import type { SkillpackConfig } from '../../../src/core/types';
import { applyCandidateSelections } from '../../../src/shared/target-selection';

const base: SkillpackConfig = {
  version: 1,
  language: 'en',
  theme: 'system',
  content: { failOn: 'none' },
  targets: { existing: { skillsDir: 'D:/old', enabled: true } },
  registry: { updateCheck: 'off' },
} as SkillpackConfig;

describe('applyCandidateSelections', () => {
  it('adds known and custom targets without mutating input', () => {
    const next = applyCandidateSelections(base, [
      {
        path: 'C:/project/.claude/skills',
        targetId: 'claude',
        agentId: 'claude',
      },
      { path: 'D:/skills', targetId: 'work', agentId: null },
    ]);
    expect(next.targets.claude.skillsDir).toBe('C:/project/.claude/skills');
    expect(next.targets.work).toEqual({
      skillsDir: 'D:/skills',
      enabled: true,
    });
    expect(next.targets.existing.skillsDir).toBe('D:/old');
    expect(base.targets.claude).toBeUndefined();
  });

  it('rejects invalid and duplicate ids', () => {
    expect(() =>
      applyCandidateSelections(base, [
        { path: 'D:/a', targetId: 'Bad Id', agentId: null },
      ]),
    ).toThrow();
    expect(() =>
      applyCandidateSelections(base, [
        { path: 'D:/a', targetId: 'work', agentId: null },
        { path: 'D:/b', targetId: 'work', agentId: null },
      ]),
    ).toThrow();
    expect(() =>
      applyCandidateSelections(base, [
        { path: 'D:/new', targetId: 'existing', agentId: null },
      ]),
    ).toThrow();
    expect(() =>
      applyCandidateSelections(base, [
        { path: 'D:/new', targetId: 'existing', agentId: 'existing' },
      ]),
    ).toThrow();
  });
});
