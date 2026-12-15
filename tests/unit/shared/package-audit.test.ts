import { describe, expect, it } from 'vitest';
import type {
  ContentFinding,
  ContentProfile,
  InstalledPackage,
} from '../../../src/core/types.js';
import {
  aggregateContent,
  packageHasReviewFindings,
  packageHasUncheckedSkills,
} from '../../../src/shared/package-audit.js';

function profile(
  level: ContentProfile['level'],
  findings: ContentFinding[],
): ContentProfile {
  const summary = { review: 0, notice: 0, info: 0 };
  for (const finding of findings) summary[finding.attention] += 1;
  return {
    level,
    capabilities: {
      scripts: level === 'docs' ? 0 : 1,
      hooks: level === 'hooks' ? 1 : 0,
      network: false,
      subprocess: false,
      env: false,
      writes: false,
      credentialPaths: false,
    },
    findings,
    summary,
    scannedAt: '2026-12-14T00:00:00Z',
    scannerVersion: 1,
  };
}

function finding(
  ruleId: string,
  attention: ContentFinding['attention'],
  file = 'scripts/run.sh',
): ContentFinding {
  return {
    ruleId,
    category: 'execution',
    attention,
    confidence: 'medium',
    file,
    line: 1,
    snippet: 'snippet',
    scope: 'script',
  };
}

describe('package audit aggregation', () => {
  it('merges every skill profile without truncating findings', () => {
    const aggregated = aggregateContent([
      {
        name: 'alpha',
        content: profile('docs', [finding('notice', 'notice')]),
      },
      {
        name: 'beta',
        content: profile('scripts', [
          finding('review', 'review'),
          finding('second', 'review', 'lib/a.sh'),
        ]),
      },
    ]);
    expect(aggregated?.level).toBe('scripts');
    expect(aggregated?.summary).toEqual({ review: 2, notice: 1, info: 0 });
    expect(aggregated?.findings).toHaveLength(3);
    expect(aggregated?.findings.map((item) => item.skill)).toEqual([
      'beta',
      'beta',
      'alpha',
    ]);
    expect(aggregated?.capabilities.scripts).toBe(1);
  });

  it('keeps hooks as the highest level when any skill has hooks', () => {
    const aggregated = aggregateContent([
      { name: 'a', content: profile('scripts', []) },
      { name: 'b', content: profile('hooks', []) },
    ]);
    expect(aggregated?.level).toBe('hooks');
  });

  it('returns null when no skill has a check result', () => {
    expect(aggregateContent([{ name: 'a' }])).toBeNull();
  });

  it('detects package review findings and unchecked skills', () => {
    const pkg = {
      skills: [
        { content: profile('scripts', [finding('review', 'review')]) },
        { content: undefined },
      ],
    } as unknown as InstalledPackage;
    expect(packageHasReviewFindings(pkg)).toBe(true);
    expect(packageHasUncheckedSkills(pkg)).toBe(true);
  });
});
