import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { walkSkillFiles } from '../fs-utils.js';
import type {
  ContentAttention,
  ContentCapabilities,
  ContentConfidence,
  ContentCoverage,
  ContentFinding,
  ContentProfile,
  ContentSkippedFile,
} from '../types.js';
import {
  classifyFile,
  detectSignals,
  evaluateRules,
  hasHiddenCharacters,
  hookFinding,
  LOOP_KEY_RE,
  REMOTE_DEP_RE,
  SCANNER_VERSION,
  type TextSignals,
  VALID_HOOK_EVENTS,
} from './rules.js';

const MAX_SCAN_BYTES = 1024 * 1024;
const DEFAULT_LIMIT = 20;
const MAX_SKIPPED_LIST = 20;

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

function pushSkipped(
  coverage: ContentCoverage,
  file: string,
  reason: string,
): void {
  coverage.filesSkipped += 1;
  if (coverage.skipped.length < MAX_SKIPPED_LIST) {
    const entry: ContentSkippedFile = { file, reason };
    coverage.skipped.push(entry);
  }
}

function finding(
  ruleId: string,
  category: ContentFinding['category'],
  attention: ContentAttention,
  confidence: ContentConfidence,
  file: string,
  line: number,
  snippet: string,
  scope: ContentFinding['scope'],
  skillId?: string,
): ContentFinding {
  return {
    ruleId,
    category,
    attention,
    confidence,
    file,
    line,
    snippet,
    scope,
    ...(skillId ? { skillId } : {}),
  };
}

function lineContaining(lines: string[], needle: string): number {
  if (!needle) return 0;
  const index = lines.findIndex((line) => line.includes(needle));
  return index >= 0 ? index + 1 : 0;
}

function lineSnippet(lines: string[], line: number): string {
  return (lines[line - 1] ?? '').trim().slice(0, 160);
}

function externalUrlInLine(line: string): boolean {
  const match = line.match(/https?:\/\/[^\s'"`)\]]+/i);
  if (!match) return false;
  const rest = match[0].split('://')[1]?.toLowerCase() ?? '';
  return !(
    rest.startsWith('localhost') ||
    rest.startsWith('127.0.0.1') ||
    rest.startsWith('[::1]')
  );
}

function hookTypeAndContent(hook: Record<string, unknown>): {
  kind: string;
  content?: string;
} {
  const kind =
    typeof hook.type === 'string' && hook.type ? hook.type : 'command';
  if (kind === 'command') {
    return {
      kind,
      content: typeof hook.command === 'string' ? hook.command : undefined,
    };
  }
  if (kind === 'http') {
    return {
      kind,
      content: typeof hook.url === 'string' ? hook.url : undefined,
    };
  }
  if (kind === 'prompt' || kind === 'agent') {
    return {
      kind,
      content: typeof hook.prompt === 'string' ? hook.prompt : undefined,
    };
  }
  return { kind };
}

function scanPackageJson(
  value: Record<string, unknown>,
  file: string,
): ContentFinding[] {
  const findings: ContentFinding[] = [];
  const scripts = value.scripts;
  if (scripts && typeof scripts === 'object') {
    for (const [name, script] of Object.entries(
      scripts as Record<string, unknown>,
    )) {
      if (!LOOP_KEY_RE.test(name) || typeof script !== 'string') continue;
      const attention: ContentAttention =
        /curl|wget|powershell|invoke-|nc\s|rm\s+-[a-z]*r/i.test(script)
          ? 'review'
          : 'notice';
      findings.push(
        finding(
          'package-lifecycle-script',
          'supply-chain',
          attention,
          'high',
          file,
          0,
          `${name}: ${script.trim().slice(0, 120)}`,
          'manifest',
        ),
      );
    }
  }
  for (const section of [
    'dependencies',
    'devDependencies',
    'optionalDependencies',
    'peerDependencies',
  ]) {
    const deps = value[section];
    if (!deps || typeof deps !== 'object') continue;
    for (const [name, spec] of Object.entries(
      deps as Record<string, unknown>,
    )) {
      if (typeof spec !== 'string' || !REMOTE_DEP_RE.test(spec)) continue;
      findings.push(
        finding(
          'remote-dependency',
          'supply-chain',
          'notice',
          'medium',
          file,
          0,
          `${section}.${name}: ${spec}`,
          'manifest',
        ),
      );
    }
  }
  return findings;
}

function scanRequirements(text: string, file: string): ContentFinding[] {
  const findings: ContentFinding[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    if (!REMOTE_DEP_RE.test(trimmed)) return;
    findings.push(
      finding(
        'remote-dependency',
        'supply-chain',
        'notice',
        'medium',
        file,
        index + 1,
        trimmed.slice(0, 160),
        'manifest',
      ),
    );
  });
  return findings;
}

interface ManifestInfo {
  findings: ContentFinding[];
  allowedTools?: string;
  allowedToolsLine: number;
}

const WILDCARD_PERMISSION_RE =
  /\b(Bash|Write|Edit|Read|Execute|WebFetch|WebSearch|Glob|Grep)\s*(\(\s*\*\s*\)|:\s*\*)|allowed[-_]tools\s*:\s*\[?\s*['"]?\*['"]?/i;
const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---/;

function scanSkillManifest(root: string): ManifestInfo {
  let raw: string;
  try {
    raw = readFileSync(join(root, 'SKILL.md'), 'utf8');
  } catch {
    return { findings: [], allowedToolsLine: 0 };
  }
  const match = FRONTMATTER_RE.exec(raw);
  if (!match) return { findings: [], allowedToolsLine: 0 };
  const lines = raw.split(/\r?\n/);
  const fmLines = match[1].split(/\r?\n/);
  const findings: ContentFinding[] = [];
  const allowedToolsLine =
    lines.findIndex((line) => /allowed[-_]tools/i.test(line)) + 1 || 1;
  let value: Record<string, unknown> | null = null;
  try {
    const parsed = parseYaml(match[1]);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      value = parsed as Record<string, unknown>;
    }
  } catch {
    value = null;
  }
  if (!value) {
    findings.push(
      finding(
        'manifest-invalid',
        'structure',
        'notice',
        'medium',
        'SKILL.md',
        allowedToolsLine,
        lineSnippet(lines, allowedToolsLine),
        'manifest',
      ),
    );
    return { findings, allowedToolsLine };
  }
  const nameOk = typeof value.name === 'string' && value.name.trim().length > 0;
  const descriptionOk =
    typeof value.description === 'string' &&
    value.description.trim().length > 0;
  if (!nameOk || !descriptionOk) {
    findings.push(
      finding(
        'manifest-missing-field',
        'structure',
        'notice',
        'medium',
        'SKILL.md',
        1,
        'name / description',
        'manifest',
      ),
    );
  }
  const wildcardLineIndex = fmLines.findIndex((line) =>
    WILDCARD_PERMISSION_RE.test(line),
  );
  if (wildcardLineIndex >= 0) {
    const actualLine = wildcardLineIndex + 2;
    findings.push(
      finding(
        'wildcard-permission',
        'permissions',
        'notice',
        'high',
        'SKILL.md',
        actualLine,
        lineSnippet(lines, actualLine),
        'manifest',
      ),
    );
  }
  const allowedValue = value['allowed-tools'] ?? value.allowed_tools;
  let allowedTools: string | undefined;
  if (typeof allowedValue === 'string') allowedTools = allowedValue;
  else if (Array.isArray(allowedValue)) {
    allowedTools = allowedValue
      .filter((item): item is string => typeof item === 'string')
      .join(' ');
  }
  return { findings, allowedTools, allowedToolsLine };
}

function addUndeclaredCapability(
  manifest: ManifestInfo,
  capabilities: ContentCapabilities,
  target: ContentFinding[],
): void {
  if (manifest.allowedTools == null) return;
  const lower = manifest.allowedTools.toLowerCase();
  const missing: string[] = [];
  if (
    capabilities.subprocess &&
    !['bash', 'shell', 'exec', 'terminal', 'command', 'run'].some((tool) =>
      lower.includes(tool),
    )
  ) {
    missing.push('command execution');
  }
  if (
    capabilities.network &&
    !['webfetch', 'websearch', 'fetch', 'http', 'curl', 'network', 'web'].some(
      (tool) => lower.includes(tool),
    )
  ) {
    missing.push('network access');
  }
  if (
    capabilities.writes &&
    !['write', 'edit', 'create', 'modify', 'delete'].some((tool) =>
      lower.includes(tool),
    )
  ) {
    missing.push('file changes');
  }
  if (missing.length > 0) {
    target.push(
      finding(
        'undeclared-capability',
        'permissions',
        'notice',
        'medium',
        'SKILL.md',
        manifest.allowedToolsLine,
        `allowed-tools: ${manifest.allowedTools}`,
        'manifest',
      ),
    );
  }
}

export async function scanPaths(
  root: string,
  paths: string[],
  options: ScanOptions = {},
): Promise<ContentProfile> {
  const capabilities = emptyCapabilities();
  const findings = new Map<string, ContentFinding>();
  const addFinding = (item: ContentFinding): void => {
    const key = `${item.ruleId}:${item.file}:${item.scope}`;
    const existing = findings.get(key);
    if (existing) {
      existing.occurrences = (existing.occurrences ?? 1) + 1;
      return;
    }
    findings.set(key, item);
  };
  const coverage: ContentCoverage = {
    filesTotal: paths.length,
    filesScanned: 0,
    filesSkipped: 0,
    skipped: [],
  };
  const hasher = createHash('sha256');
  const includeHooks = options.includeHooks ?? true;

  if (includeHooks) {
    let raw: string | null = null;
    try {
      raw = await readFile(join(root, 'hooks', 'hooks.json'), 'utf8');
    } catch {
      raw = null;
    }
    if (raw != null) {
      hasher.update('hooks/hooks.json\0');
      hasher.update(raw);
      hasher.update('\0');
      const hookLines = raw.split(/\r?\n/);
      const hookFindings: ContentFinding[] = [];
      let invalidHooks = 0;
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(raw);
      } catch {
        invalidHooks += 1;
      }
      const hooks =
        parsed &&
        typeof parsed === 'object' &&
        (parsed as { hooks?: unknown }).hooks &&
        typeof (parsed as { hooks?: unknown }).hooks === 'object'
          ? ((parsed as { hooks: Record<string, unknown> }).hooks ?? null)
          : null;
      if (parsed != null && hooks == null) invalidHooks += 1;
      if (hooks) {
        for (const [event, matchersValue] of Object.entries(hooks)) {
          if (!VALID_HOOK_EVENTS.has(event)) {
            hookFindings.push(
              finding(
                'hook-unknown-event',
                'hooks',
                'notice',
                'medium',
                'hooks/hooks.json',
                lineContaining(hookLines, event),
                event,
                'hook',
                options.skillId,
              ),
            );
          }
          if (!Array.isArray(matchersValue)) {
            invalidHooks += 1;
            continue;
          }
          for (const matcher of matchersValue) {
            if (
              !matcher ||
              typeof matcher !== 'object' ||
              !Array.isArray((matcher as { hooks?: unknown }).hooks)
            ) {
              invalidHooks += 1;
              continue;
            }
            const items = (matcher as { hooks: unknown[] }).hooks;
            for (const hookValue of items) {
              const hook =
                hookValue && typeof hookValue === 'object'
                  ? (hookValue as Record<string, unknown>)
                  : {};
              const { kind, content } = hookTypeAndContent(hook);
              if (!['command', 'http', 'prompt', 'agent'].includes(kind)) {
                hookFindings.push(
                  finding(
                    'hook-unknown-type',
                    'hooks',
                    'notice',
                    'medium',
                    'hooks/hooks.json',
                    lineContaining(hookLines, kind),
                    kind,
                    'hook',
                    options.skillId,
                  ),
                );
                invalidHooks += 1;
                continue;
              }
              if (!content || !content.trim()) {
                invalidHooks += 1;
                continue;
              }
              capabilities.hooks += 1;
              const line = lineContaining(hookLines, content);
              hookFindings.push({
                ...hookFinding({
                  command: content,
                  file: 'hooks/hooks.json',
                  line,
                }),
                ...(options.skillId ? { skillId: options.skillId } : {}),
              });
              if (kind === 'http') {
                if (externalUrlInLine(content)) {
                  hookFindings.push(
                    finding(
                      'hook-external-endpoint',
                      'hooks',
                      'notice',
                      'high',
                      'hooks/hooks.json',
                      line,
                      `http: ${content}`,
                      'hook',
                      options.skillId,
                    ),
                  );
                }
                continue;
              }
              const signals = detectSignals(content);
              mergeSignals(capabilities, signals);
              hookFindings.push(
                ...evaluateRules({
                  text: content,
                  file: 'hooks/hooks.json',
                  scope: kind === 'command' ? 'hook' : 'docs',
                  signals,
                  skillId: options.skillId,
                }),
              );
            }
          }
        }
      }
      for (let index = 0; index < invalidHooks; index += 1) {
        hookFindings.push(
          finding(
            'hook-config-invalid',
            'hooks',
            'notice',
            'medium',
            'hooks/hooks.json',
            1,
            'hooks/hooks.json',
            'hook',
            options.skillId,
          ),
        );
      }
      for (const item of hookFindings) addFinding(item);
    }
  }

  const manifestInfo = scanSkillManifest(root);
  for (const item of manifestInfo.findings) addFinding(item);

  for (const relative of paths) {
    const normalized = relative.replace(/\\/g, '/');
    hasher.update(normalized);
    hasher.update('\0');
    if (normalized === 'hooks/hooks.json') {
      if (includeHooks) coverage.filesScanned += 1;
      else pushSkipped(coverage, normalized, 'unsupported');
      continue;
    }
    if (shouldSkip(normalized)) {
      pushSkipped(coverage, normalized, 'excluded');
      continue;
    }
    const lower = normalized.toLowerCase();
    const fileName = lower.split('/').pop() ?? '';
    if (fileName === 'package.json' || fileName === 'requirements.txt') {
      const full = join(root, normalized);
      let info: Awaited<ReturnType<typeof stat>>;
      try {
        info = await stat(full);
      } catch {
        pushSkipped(coverage, normalized, 'unreadable');
        continue;
      }
      if (!info.isFile() || info.size > MAX_SCAN_BYTES) {
        pushSkipped(coverage, normalized, 'too-large');
        continue;
      }
      let buffer: Buffer;
      try {
        buffer = await readFile(full);
      } catch {
        pushSkipped(coverage, normalized, 'unreadable');
        continue;
      }
      if (!isProbablyText(buffer)) {
        pushSkipped(coverage, normalized, 'binary');
        continue;
      }
      coverage.filesScanned += 1;
      hasher.update(buffer);
      hasher.update('\0');
      const text = buffer.toString('utf8');
      if (fileName === 'package.json') {
        try {
          const parsed = JSON.parse(text) as unknown;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            for (const item of scanPackageJson(
              parsed as Record<string, unknown>,
              normalized,
            )) {
              addFinding(item);
            }
          }
        } catch {
          // Invalid JSON is not a content finding here.
        }
      } else {
        for (const item of scanRequirements(text, normalized)) {
          addFinding(item);
        }
      }
      continue;
    }
    const kind = classifyFile(normalized);
    if (kind !== 'script' && kind !== 'docs') {
      pushSkipped(coverage, normalized, 'unsupported');
      continue;
    }
    const full = join(root, normalized);
    let info: Awaited<ReturnType<typeof stat>>;
    try {
      info = await stat(full);
    } catch {
      pushSkipped(coverage, normalized, 'unreadable');
      continue;
    }
    if (!info.isFile() || info.size > MAX_SCAN_BYTES) {
      pushSkipped(coverage, normalized, 'too-large');
      continue;
    }
    let buffer: Buffer;
    try {
      buffer = await readFile(full);
    } catch {
      pushSkipped(coverage, normalized, 'unreadable');
      continue;
    }
    if (!isProbablyText(buffer)) {
      pushSkipped(coverage, normalized, 'binary');
      continue;
    }
    const text = buffer.toString('utf8');
    const signals = detectSignals(text);
    coverage.filesScanned += 1;
    hasher.update(buffer);
    hasher.update('\0');
    if (kind === 'script') {
      capabilities.scripts += 1;
      mergeSignals(capabilities, signals);
    }
    for (const item of evaluateRules({
      text,
      file: normalized,
      scope: kind,
      signals,
      skillId: options.skillId,
    })) {
      addFinding(item);
    }
  }

  const manifestFindings: ContentFinding[] = [];
  addUndeclaredCapability(manifestInfo, capabilities, manifestFindings);
  for (const item of manifestFindings) addFinding(item);

  const allFindings = [...findings.values()].sort((left, right) => {
    const attention =
      ATTENTION_RANK[left.attention] - ATTENTION_RANK[right.attention];
    if (attention !== 0) return attention;
    const confidence =
      CONFIDENCE_RANK[left.confidence] - CONFIDENCE_RANK[right.confidence];
    if (confidence !== 0) return confidence;
    return left.file.localeCompare(right.file) || left.line - right.line;
  });
  const totalFindings = allFindings.length;
  const limit = options.limit ?? DEFAULT_LIMIT;
  const visible = allFindings.slice(0, limit);
  const summary = { review: 0, notice: 0, info: 0 };
  for (const item of allFindings) summary[item.attention] += 1;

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
    totalFindings,
    coverage,
    contentHash: hasher.digest('hex'),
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

export { hasHiddenCharacters };
