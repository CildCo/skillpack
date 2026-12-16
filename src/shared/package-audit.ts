import type {
  ContentAttention,
  ContentCapabilities,
  ContentConfidence,
  ContentCoverage,
  ContentFinding,
  ContentProfile,
  InstalledPackage,
} from '../core/types.js';

export interface SkillContentEntry {
  name: string;
  content?: ContentProfile | null;
}

export interface AggregatedFinding extends ContentFinding {
  skill: string;
}

export interface AggregatedContent extends ContentProfile {
  findings: AggregatedFinding[];
}

const LEVEL_RANK: Record<string, number> = {
  docs: 0,
  scripts: 1,
  hooks: 2,
};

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

function emptyCapabilities(): ContentCapabilities {
  return {
    scripts: 0,
    hooks: 0,
    network: false,
    subprocess: false,
    env: false,
    writes: false,
    credentialPaths: false,
  };
}

export function aggregateContent(
  entries: SkillContentEntry[],
): AggregatedContent | null {
  const present = entries.filter(
    (entry): entry is { name: string; content: ContentProfile } =>
      Boolean(entry.content),
  );
  if (present.length === 0) return null;

  const capabilities = emptyCapabilities();
  let level: string = 'docs';
  let scannedAt = '';
  let scannerVersion = 0;
  const findings: AggregatedFinding[] = [];
  const coverage: ContentCoverage = {
    filesTotal: 0,
    filesScanned: 0,
    filesSkipped: 0,
    skipped: [],
  };
  let totalFindings = 0;
  const hashes: string[] = [];

  for (const entry of present) {
    const { content } = entry;
    capabilities.scripts += content.capabilities.scripts;
    capabilities.hooks += content.capabilities.hooks;
    capabilities.network ||= content.capabilities.network;
    capabilities.subprocess ||= content.capabilities.subprocess;
    capabilities.env ||= content.capabilities.env;
    capabilities.writes ||= content.capabilities.writes;
    capabilities.credentialPaths ||= content.capabilities.credentialPaths;
    if ((LEVEL_RANK[content.level] ?? 0) > (LEVEL_RANK[level] ?? 0)) {
      level = content.level;
    }
    if (content.scannedAt > scannedAt) scannedAt = content.scannedAt;
    if (content.scannerVersion > scannerVersion) {
      scannerVersion = content.scannerVersion;
    }
    totalFindings += content.totalFindings ?? content.findings.length;
    if (content.coverage) {
      coverage.filesTotal += content.coverage.filesTotal;
      coverage.filesScanned += content.coverage.filesScanned;
      coverage.filesSkipped += content.coverage.filesSkipped;
      for (const skipped of content.coverage.skipped) {
        if (coverage.skipped.length < 20) coverage.skipped.push(skipped);
      }
    }
    if (content.contentHash) hashes.push(content.contentHash);
    for (const finding of content.findings) {
      findings.push({ ...finding, skill: entry.name });
    }
  }

  if (capabilities.hooks > 0) level = 'hooks';
  else if (capabilities.scripts > 0) level = 'scripts';

  findings.sort(
    (left, right) =>
      ATTENTION_RANK[left.attention] - ATTENTION_RANK[right.attention] ||
      CONFIDENCE_RANK[left.confidence] - CONFIDENCE_RANK[right.confidence] ||
      left.skill.localeCompare(right.skill) ||
      left.file.localeCompare(right.file) ||
      left.line - right.line,
  );

  const summary = { review: 0, notice: 0, info: 0 };
  for (const entry of present) {
    summary.review += entry.content.summary.review;
    summary.notice += entry.content.summary.notice;
    summary.info += entry.content.summary.info;
  }

  return {
    level: level as ContentProfile['level'],
    capabilities,
    findings,
    summary,
    scannedAt,
    scannerVersion,
    totalFindings,
    coverage,
    ...(hashes.length > 0 ? { contentHash: hashes.join(':') } : {}),
  };
}

export function packageHasReviewFindings(pkg: InstalledPackage): boolean {
  return pkg.skills.some((skill) => (skill.content?.summary.review ?? 0) > 0);
}

export function packageHasUncheckedSkills(pkg: InstalledPackage): boolean {
  return pkg.skills.length > 0 && pkg.skills.some((skill) => !skill.content);
}
