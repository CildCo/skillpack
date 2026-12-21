import { join } from 'node:path';
import { z } from 'zod';
import { SkillpackError } from './errors.js';
import type { RegistryIndex } from './types.js';

const SOURCE_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const COMMIT_RE = /^[0-9a-f]{40}$/;
const ID_RE = /^[a-z0-9-]+$/;
const MAX_ENTRIES = 2000;
export const MAX_REGISTRY_PAYLOAD_BYTES = 32 * 1024 * 1024;

const SourceSchema = z.object({
  repo: z.string().regex(SOURCE_RE),
  path: z.string().max(1024),
  ref: z.string().min(1).max(128),
  commit: z.string().regex(COMMIT_RE),
  url: z.string().url(),
  archiveUrl: z.string().url(),
});

const CompatibilitySchema = z.object({
  support: z.enum(['native', 'adapter', 'unknown']),
  tested: z.boolean(),
});

const FileSchema = z.object({
  path: z.string().min(1).max(1024),
  size: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

const SkillSchema = z.object({
  id: z.string().regex(ID_RE).max(256),
  name: z.string().min(1).max(128),
  description: z.string().min(1).max(4096),
  path: z.string().min(1).max(1024),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  files: z.array(FileSchema).max(5000).default([]),
  content: z.lazy(() => ContentSummarySchema).optional(),
  audit: z.lazy(() => LegacyAuditSchema).optional(),
});

const LegacyFindingSchema = z.object({
  ruleId: z.string(),
  severity: z.enum(['high', 'medium', 'low']),
  title: z.string(),
  file: z.string(),
  line: z.number().int().nonnegative(),
  snippet: z.string(),
});

const LegacyAuditSchema = z.object({
  high: z.number().int().nonnegative(),
  medium: z.number().int().nonnegative(),
  low: z.number().int().nonnegative(),
  top: z.array(LegacyFindingSchema).max(15),
  scannedAt: z.string().min(1),
});

const ContentCapabilitiesSchema = z.object({
  scripts: z.number().int().nonnegative(),
  hooks: z.number().int().nonnegative(),
  network: z.boolean(),
  subprocess: z.boolean(),
  env: z.boolean(),
  writes: z.boolean(),
  credentialPaths: z.boolean(),
});

const ContentFindingSchema = z.object({
  ruleId: z.string().min(1).max(64),
  category: z.enum([
    'execution',
    'network',
    'credentials',
    'destructive',
    'obfuscation',
    'instruction',
    'hidden',
    'permissions',
    'hooks',
    'supply-chain',
    'structure',
  ]),
  attention: z.enum(['review', 'notice', 'info']),
  confidence: z.enum(['high', 'medium', 'low']),
  file: z.string().min(1).max(1024),
  line: z.number().int().nonnegative(),
  snippet: z.string().max(200),
  scope: z.enum(['script', 'hook', 'docs', 'manifest']),
  occurrences: z.number().int().positive().optional(),
  skillId: z.string().max(256).optional(),
});

const ContentSummarySchema = z.object({
  level: z.enum(['docs', 'scripts', 'hooks']),
  capabilities: ContentCapabilitiesSchema,
  summary: z.object({
    review: z.number().int().nonnegative(),
    notice: z.number().int().nonnegative(),
    info: z.number().int().nonnegative(),
  }),
});

const ContentSkippedFileSchema = z.object({
  file: z.string().max(1024),
  reason: z.string().max(64),
});

const ContentCoverageSchema = z.object({
  filesTotal: z.number().int().nonnegative(),
  filesScanned: z.number().int().nonnegative(),
  filesSkipped: z.number().int().nonnegative(),
  skipped: z.array(ContentSkippedFileSchema).max(20),
});

const ContentProfileSchema = ContentSummarySchema.extend({
  findings: z.array(ContentFindingSchema).max(20),
  scannedAt: z.string().min(1),
  scannerVersion: z.number().int().positive(),
  totalFindings: z.number().int().nonnegative().optional(),
  coverage: ContentCoverageSchema.optional(),
  contentHash: z.string().max(262144).optional(),
});

const ComponentsSchema = z.object({
  commands: z.number().int().nonnegative(),
  agents: z.number().int().nonnegative(),
  hooks: z.number().int().nonnegative(),
});

const HookSummarySchema = z.object({
  event: z.string().min(1).max(64),
  commands: z.array(z.string().max(4096)).max(64),
});

const EntrySchema = z.object({
  id: z.string().regex(ID_RE).max(256),
  name: z.string().min(1).max(128),
  description: z.string().min(1).max(4096),
  source: SourceSchema,
  license: z.string().min(1).max(128),
  stars: z.number().int().nonnegative(),
  lastCommit: z.string().min(1),
  categories: z.array(z.string().max(64)).max(16),
  compatibility: z.record(z.string(), CompatibilitySchema),
  content: ContentProfileSchema.optional(),
  audit: LegacyAuditSchema.optional(),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  readmeExcerpt: z.string().max(2048),
  tier: z.enum(['official', 'verified', 'community', 'blocked']),
  kind: z.enum(['skill', 'package', 'plugin', 'extension']).default('skill'),
  hosts: z.array(z.string().max(64)).max(32).default([]),
  files: z.array(FileSchema).max(5000).default([]),
  version: z.string().max(64).optional(),
  components: ComponentsSchema.optional(),
  hookPreview: z.array(HookSummarySchema).max(64).optional(),
  skills: z.array(SkillSchema).max(2000).default([]),
  sourceId: z.string().max(128).optional(),
  submittedBy: z.string().max(128).optional(),
  reviewedAt: z.string().max(64).optional(),
  blockedReason: z.string().max(512).optional(),
});

export const RegistryIndexSchema = z.object({
  schemaVersion: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
  ]),
  generatedAt: z.string().min(1),
  registryUrl: z.string().url(),
  entries: z.array(EntrySchema).max(MAX_ENTRIES),
});

export function parseRegistryIndex(
  raw: unknown,
  sourceUrl: string,
): RegistryIndex {
  if (
    typeof raw === 'string' &&
    Buffer.byteLength(raw, 'utf8') > MAX_REGISTRY_PAYLOAD_BYTES
  ) {
    throw new SkillpackError('registry index is too large', 'CONFIG');
  }
  const input =
    typeof raw === 'string'
      ? JSON.parse(raw)
      : (raw as Record<string, unknown>);
  const inputEntries = (input as { entries?: unknown }).entries;
  if (Array.isArray(inputEntries) && inputEntries.length > MAX_ENTRIES) {
    throw new SkillpackError('registry index has too many entries', 'CONFIG');
  }
  const parsed = RegistryIndexSchema.safeParse({
    ...input,
    registryUrl: sourceUrl,
  });
  if (!parsed.success) {
    throw new SkillpackError(
      `Invalid registry index: ${parsed.error.issues[0]?.message ?? 'unknown'}`,
      'CONFIG',
    );
  }
  const index = parsed.data as RegistryIndex;
  if (index.schemaVersion < 3) {
    index.entries = index.entries.map((entry) => ({
      ...entry,
      kind: 'skill',
      skills: entry.skills?.length
        ? entry.skills
        : [
            {
              id: entry.id,
              name: entry.name,
              description: entry.description,
              path: entry.source.path,
              hash: entry.hash,
              files: entry.files,
              audit: entry.audit,
            },
          ],
    }));
    index.schemaVersion = 3;
  }
  index.entries = index.entries.map((entry) =>
    entry.tier === 'verified'
      ? { ...entry, tier: 'community' as const }
      : entry,
  );
  const seen = new Set<string>();
  for (const entry of index.entries) {
    const sourcePath = entry.source.path.replace(/\\/g, '/');
    if (
      sourcePath.startsWith('/') ||
      /^[A-Za-z]:\//.test(sourcePath) ||
      sourcePath.split('/').includes('..')
    ) {
      throw new SkillpackError(
        `invalid source path: ${entry.source.path}`,
        'CONFIG',
      );
    }
    if (seen.has(entry.id)) {
      throw new SkillpackError(`duplicate registry id: ${entry.id}`, 'CONFIG');
    }
    seen.add(entry.id);
  }
  return index;
}

export function registryCachePath(home: string): string {
  return join(home, '.skillpack', 'registry', 'index.json');
}

export function registryMetaPath(home: string): string {
  return join(home, '.skillpack', 'registry', 'meta.json');
}

export function registrySourceCacheDir(home: string, hash: string): string {
  return join(home, '.skillpack', 'cache', 'sources', hash);
}
