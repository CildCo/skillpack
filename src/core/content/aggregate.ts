import type {
  ContentAttention,
  ContentCapabilities,
  ContentConfidence,
  ContentFinding,
  ContentLevel,
  ContentProfile,
  ContentSummary,
} from '../types.js';
import { SCANNER_VERSION } from './rules.js';
import { emptyCapabilities } from './scan.js';

const ATTENTION_RANK: Record<ContentAttention, number> = {
  review: 0,
  notice: 1,
  info: 2,
};
const CONFIDENCE_RANK: Record<ContentConfidence, number> = {
  high: 0,
  medium: 1,
  low: 2,
};
const LEVEL_RANK: Record<ContentLevel, number> = {
  docs: 0,
  scripts: 1,
  hooks: 2,
};

function mergeCapabilities(
  target: ContentCapabilities,
  source: ContentCapabilities,
): void {
  target.scripts += source.scripts;
  target.hooks += source.hooks;
  target.network ||= source.network;
  target.subprocess ||= source.subprocess;
  target.env ||= source.env;
  target.writes ||= source.writes;
  target.credentialPaths ||= source.credentialPaths;
}

export function summarizeContent(profile: ContentProfile): ContentSummary {
  return {
    level: profile.level,
    capabilities: profile.capabilities,
    summary: profile.summary,
  };
}

export function mergeContentProfiles(
  profiles: ContentProfile[],
  extras?: ContentProfile,
  limit = 10,
): ContentProfile {
  const capabilities = emptyCapabilities();
  let level: ContentLevel = 'docs';
  const findings = new Map<string, ContentFinding>();

  for (const profile of [...profiles, ...(extras ? [extras] : [])]) {
    mergeCapabilities(capabilities, profile.capabilities);
    if (LEVEL_RANK[profile.level] > LEVEL_RANK[level]) level = profile.level;
    for (const finding of profile.findings) {
      const key = `${finding.skillId ?? ''}:${finding.ruleId}:${finding.file}`;
      const existing = findings.get(key);
      if (existing) {
        existing.occurrences =
          (existing.occurrences ?? 1) + (finding.occurrences ?? 1);
        continue;
      }
      findings.set(key, { ...finding });
    }
  }

  if (capabilities.hooks > 0) level = 'hooks';
  else if (capabilities.scripts > 0) level = 'scripts';

  const sorted = [...findings.values()]
    .sort((left, right) => {
      const attention =
        ATTENTION_RANK[left.attention] - ATTENTION_RANK[right.attention];
      if (attention !== 0) return attention;
      const confidence =
        CONFIDENCE_RANK[left.confidence] - CONFIDENCE_RANK[right.confidence];
      if (confidence !== 0) return confidence;
      return left.file.localeCompare(right.file) || left.line - right.line;
    })
    .slice(0, limit);

  const summary = { review: 0, notice: 0, info: 0 };
  for (const finding of sorted) summary[finding.attention] += 1;

  return {
    level,
    capabilities,
    findings: sorted,
    summary,
    scannedAt: new Date().toISOString(),
    scannerVersion: SCANNER_VERSION,
  };
}
