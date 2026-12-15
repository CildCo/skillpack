import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { readHooksManifest } from '../components.js';
import { walkSkillFiles } from '../fs-utils.js';
import type {
  ContentAttention,
  ContentCapabilities,
  ContentConfidence,
  ContentFinding,
  ContentProfile,
} from '../types.js';
import {
  classifyFile,
  detectSignals,
  evaluateRules,
  hookFinding,
  SCANNER_VERSION,
  type TextSignals,
} from './rules.js';

const MAX_SCAN_BYTES = 1024 * 1024;
const DEFAULT_LIMIT = 5;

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

export interface ScanOptions {
  skillId?: string;
  includeHooks?: boolean;
  limit?: number;
}

export function emptyCapabilities(): ContentCapabilities {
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

function mergeSignals(
  capabilities: ContentCapabilities,
  signals: TextSignals,
): void {
  capabilities.network ||= signals.network;
  capabilities.subprocess ||= signals.subprocess;
  capabilities.env ||= signals.env;
  capabilities.writes ||= signals.writes;
  capabilities.credentialPaths ||= signals.credentialPaths;
}

function isProbablyText(buffer: Buffer): boolean {
  return !buffer.includes(0);
}

const SKIP_SEGMENTS = new Set([
  'node_modules',
  '.git',
  'tests',
  'test',
  '__tests__',
  'examples',
  'example',
  'fixtures',
  'benchmarks',
  '.github',
  '.opencode',
  '.claude-plugin',
  '.codex-plugin',
  '.cursor-plugin',
  '.copilot-plugin',
]);

function shouldSkip(path: string): boolean {
  const normalized = path.replace(/\\/g, '/');
  return normalized.split('/').some((segment) => SKIP_SEGMENTS.has(segment));
}

export async function scanPaths(
  root: string,
  paths: string[],
  options: ScanOptions = {},
): Promise<ContentProfile> {
  const capabilities = emptyCapabilities();
  const findings = new Map<string, ContentFinding>();

  const addFinding = (finding: ContentFinding): void => {
    const key = `${finding.ruleId}:${finding.file}:${finding.scope}`;
    const existing = findings.get(key);
    if (existing) {
      existing.occurrences = (existing.occurrences ?? 1) + 1;
      return;
    }
    findings.set(key, finding);
  };

  if (options.includeHooks) {
    const manifest = await readHooksManifest(root);
    if (manifest) {
      for (const matchers of Object.values(manifest.hooks)) {
        for (const matcher of matchers) {
          for (const hook of matcher.hooks ?? []) {
            if (typeof hook.command !== 'string') continue;
            capabilities.hooks += 1;
            const signals = detectSignals(hook.command);
            mergeSignals(capabilities, signals);
            addFinding(
              hookFinding({
                command: hook.command,
                file: 'hooks/hooks.json',
                line: 0,
              }),
            );
            for (const finding of evaluateRules({
              text: hook.command,
              file: 'hooks/hooks.json',
              scope: 'hook',
              signals,
              skillId: options.skillId,
            })) {
              addFinding(finding);
            }
          }
        }
      }
    }
  }

  for (const relative of paths) {
    if (shouldSkip(relative)) continue;
    if (
      options.includeHooks &&
      relative.replace(/\\/g, '/') === 'hooks/hooks.json'
    ) {
      continue;
    }
    const kind = classifyFile(relative);
    if (kind !== 'script' && kind !== 'docs') continue;
    const full = join(root, relative);
    let info: Awaited<ReturnType<typeof stat>>;
    try {
      info = await stat(full);
    } catch {
      continue;
    }
    if (!info.isFile() || info.size > MAX_SCAN_BYTES) continue;
    const buffer = await readFile(full);
    if (!isProbablyText(buffer)) continue;
    const text = buffer.toString('utf8');
    const signals = detectSignals(text);
    if (kind === 'script') {
      capabilities.scripts += 1;
      mergeSignals(capabilities, signals);
    }
    for (const finding of evaluateRules({
      text,
      file: relative.replace(/\\/g, '/'),
      scope: kind,
      signals,
      skillId: options.skillId,
    })) {
      addFinding(finding);
    }
  }

  const allFindings = [...findings.values()].sort((left, right) => {
    const attention =
      ATTENTION_RANK[left.attention] - ATTENTION_RANK[right.attention];
    if (attention !== 0) return attention;
    const confidence =
      CONFIDENCE_RANK[left.confidence] - CONFIDENCE_RANK[right.confidence];
    if (confidence !== 0) return confidence;
    return left.file.localeCompare(right.file) || left.line - right.line;
  });

  const limit = options.limit ?? DEFAULT_LIMIT;
  const visible = allFindings.slice(0, limit);
  const summary = { review: 0, notice: 0, info: 0 };
  for (const finding of visible) summary[finding.attention] += 1;

  return {
    level:
      capabilities.hooks > 0
        ? 'hooks'
        : capabilities.scripts > 0
          ? 'scripts'
          : 'docs',
    capabilities,
    findings: visible,
    summary,
    scannedAt: new Date().toISOString(),
    scannerVersion: SCANNER_VERSION,
  };
}

export async function checkContent(
  dir: string,
  options: ScanOptions = {},
): Promise<ContentProfile> {
  const files = await walkSkillFiles(dir);
  return scanPaths(
    dir,
    files.map((file) => file.relativePath.replace(/\\/g, '/')),
    options,
  );
}
