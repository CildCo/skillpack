export type AppLanguage = 'en' | 'zh-CN';

export interface SkillpackConfig {
  version: 1;
  language?: AppLanguage;
  theme: 'system' | 'light' | 'dark';
  closeBehavior?: 'quit' | 'minimize' | 'tray';
  content: {
    failOn: 'none' | 'review';
    trusted?: Record<string, string>;
  };
  audit?: { failOn: 'none' | 'high' | 'medium' | 'low' };
  targets: Record<
    string,
    { name?: string; skillsDir?: string; enabled: boolean }
  >;
  registry?: {
    url?: string | null;
    repoUrl?: string | null;
    metaUrl?: string | null;
    updateCheck?: 'daily' | 'weekly' | 'off';
  };
}

export interface TargetDefinition {
  id: string;
  name: string;
  defaultSkillsDir: (home: string) => string;
  protectedNames?: string[];
}

export type TargetPathSource = 'default' | 'env' | 'custom' | 'sandbox';

export interface TargetStatus {
  id: string;
  name: string;
  skillsDir: string;
  pathSource?: TargetPathSource;
  envVar?: string;
  known?: boolean;
  exists: boolean;
  writable: boolean;
  skillCount: number;
}

export type AgentErrorKind =
  | 'timeout'
  | 'spawn-failed'
  | 'exit-nonzero'
  | 'version-unparsed'
  | 'other';

export interface AgentInstallation {
  path: string;
  realPath?: string;
  version?: string;
  runnable: boolean;
  source: string;
  isPathDefault: boolean;
  error?: string;
  probed?: boolean;
  errorKind?: AgentErrorKind;
  checkedAt?: string;
}

export type AgentEnvironmentStatus =
  | 'installed'
  | 'installed-broken'
  | 'directory'
  | 'directory-only'
  | 'not-installed'
  | 'checking';

export interface AgentStatus extends TargetStatus {
  pathSource: TargetPathSource;
  known: boolean;
  status: AgentEnvironmentStatus;
  currentVersion?: string;
  latestVersion?: string;
  cliPath?: string;
  cliRunnable: boolean;
  cliError?: string;
  cliErrorKind?: AgentErrorKind;
  installations: AgentInstallation[];
  conflictReasons: string[];
}

export interface AgentProbeResult {
  checkedAt: string;
  agents: AgentStatus[];
  refreshing?: boolean;
}

export interface AgentLatestVersion {
  id: string;
  latestVersion?: string;
  source: string;
  error?: string;
}

export interface TargetCandidate {
  path: string;
  suggestedAgentId: string | null;
  suggestedLabel: string;
  skillCount: number;
  writable: boolean;
  configured: boolean;
  isKnownDefault: boolean;
  source: 'known-path' | 'skills-dir' | 'skill-md-parent';
}

export interface DiscoveryResult {
  candidates: TargetCandidate[];
  scannedRoots: string[];
  truncated: boolean;
}

export interface SkillManifest {
  name: string;
  description: string;
  raw: Record<string, unknown>;
}

export interface SkillSource {
  path: string;
  name: string;
  description: string;
  hash: string;
}

export interface InstalledSkill {
  name: string;
  sourcePath: string;
  source: LockSource;
  hash: string;
  targets: string[];
  installedAt: string;
  status: 'ok' | 'drift' | 'unmanaged';
  content?: ContentProfile;
  audit?: AuditSummary;
  description?: string;
  registrySkillId?: string;
  updateAvailable?: boolean;
  upstreamMissing?: boolean;
  latestCommit?: string;
  latestHash?: string;
}

export interface InstalledPackageSource {
  repo?: string;
  path?: string;
  commit?: string;
  url?: string;
}

export interface InstalledPackageComponents {
  commands: number;
  agents: number;
  hooks: string[];
  targets: string[];
  installedAt?: string;
}

export interface InstalledPackage {
  id: string;
  name: string;
  version?: string;
  description?: string;
  source: InstalledPackageSource;
  skills: InstalledSkill[];
  totalSkills?: number;
  targets: string[];
  status: 'ok' | 'drift';
  installedAt: string;
  content?: ContentProfile;
  components?: InstalledPackageComponents;
  indexed: boolean;
  updateAvailable?: boolean;
  componentsUpdateAvailable?: boolean;
  updateRisky?: boolean;
  updateRequiresContentConfirmation?: boolean;
  latestVersion?: string;
  latestCommit?: string;
}

export interface InstalledOverview {
  packages: InstalledPackage[];
  localSkills: InstalledSkill[];
}

export type LockSource =
  | { kind: 'local'; path: string }
  | {
      kind: 'github';
      repo: string;
      path: string;
      commit: string;
      registryId: string;
      url: string;
    };

export interface LockEntry {
  name: string;
  sourcePath: string;
  source: LockSource;
  hash: string;
  targets: string[];
  installedAt: string;
  installedAs?: Record<string, string>;
  installedPaths?: Record<string, string>;
  content?: ContentProfile;
  audit?: AuditSummary;
}

export interface LockedComponentFile {
  targetId: string;
  path: string;
  kind: 'command' | 'agent';
  sourceRelative?: string;
}

export interface LockedPackage {
  id: string;
  entryId: string;
  name: string;
  runtimePath: string;
  files: LockedComponentFile[];
  hooks?: {
    settingsPath: string;
    backupPath: string;
    added: Record<string, unknown[]>;
  };
  installedAt: string;
  sourceCommit?: string;
  sourceHash?: string;
}

export interface LockFile {
  version: 1 | 2 | 3;
  skills: Record<string, LockEntry>;
  packages?: Record<string, LockedPackage>;
}

export interface InstallOptions {
  home: string;
  sourcePath: string;
  source?: LockSource;
  targetIds: string[];
  force?: boolean;
  dryRun?: boolean;
  link?: boolean;
  content?: ContentProfile;
  audit?: AuditSummary;
}

export interface InstallResult {
  targetId: string;
  ok: boolean;
  action: 'installed' | 'skipped' | 'failed';
  message: string;
  installName?: string;
  renamed?: boolean;
  skillId?: string;
  skillName?: string;
}

export interface AuditFinding {
  ruleId: string;
  severity: 'high' | 'medium' | 'low';
  title: string;
  file: string;
  line: number;
  snippet: string;
}

export interface AuditSummary {
  findings: AuditFinding[];
  high: number;
  medium: number;
  low: number;
}

export type RegistryTier = 'official' | 'verified' | 'community' | 'blocked';

export interface RegistrySource {
  repo: string;
  path: string;
  ref: string;
  commit: string;
  url: string;
  archiveUrl: string;
}

export interface RegistryCompatibility {
  support: 'native' | 'adapter' | 'unknown';
  tested: boolean;
}

export interface RegistryAudit {
  high: number;
  medium: number;
  low: number;
  top: AuditFinding[];
  scannedAt: string;
}

export type ContentLevel = 'docs' | 'scripts' | 'hooks';
export type ContentAttention = 'review' | 'notice' | 'info';
export type ContentConfidence = 'high' | 'medium' | 'low';
export type ContentScope = 'script' | 'hook' | 'docs' | 'manifest';

export interface ContentCapabilities {
  scripts: number;
  hooks: number;
  network: boolean;
  subprocess: boolean;
  env: boolean;
  writes: boolean;
  credentialPaths: boolean;
}

export interface ContentFinding {
  ruleId: string;
  category:
    | 'execution'
    | 'network'
    | 'credentials'
    | 'destructive'
    | 'obfuscation'
    | 'instruction'
    | 'hidden'
    | 'permissions'
    | 'hooks'
    | 'supply-chain'
    | 'structure';
  attention: ContentAttention;
  confidence: ContentConfidence;
  file: string;
  line: number;
  snippet: string;
  scope: ContentScope;
  occurrences?: number;
  skillId?: string;
}

export interface ContentSummary {
  level: ContentLevel;
  capabilities: ContentCapabilities;
  summary: { review: number; notice: number; info: number };
}

export interface SkillFilePreview {
  text: string;
  truncated: boolean;
  size: number;
}

export interface ContentSkippedFile {
  file: string;
  reason: string;
}

export interface ContentCoverage {
  filesTotal: number;
  filesScanned: number;
  filesSkipped: number;
  skipped: ContentSkippedFile[];
}

export interface ContentProfile extends ContentSummary {
  findings: ContentFinding[];
  scannedAt: string;
  scannerVersion: number;
  totalFindings?: number;
  coverage?: ContentCoverage;
  contentHash?: string;
}

export interface RegistryFile {
  path: string;
  size: number;
  sha256: string;
}

export interface RegistryComponentCount {
  commands: number;
  agents: number;
  hooks: number;
}

export interface RegistrySkill {
  id: string;
  name: string;
  description: string;
  path: string;
  hash: string;
  files: RegistryFile[];
  content?: ContentSummary;
  audit?: RegistryAudit;
}

export interface RegistryHookSummary {
  event: string;
  commands: string[];
}

export interface RegistryEntry {
  id: string;
  name: string;
  description: string;
  source: RegistrySource;
  license: string;
  stars: number;
  lastCommit: string;
  categories: string[];
  compatibility: Record<string, RegistryCompatibility>;
  content?: ContentProfile;
  audit?: RegistryAudit;
  hash: string;
  readmeExcerpt: string;
  tier: RegistryTier;
  kind: 'skill' | 'package' | 'plugin' | 'extension';
  hosts: string[];
  files: RegistryFile[];
  version?: string;
  components?: RegistryComponentCount;
  hookPreview?: RegistryHookSummary[];
  skills?: RegistrySkill[];
  sourceId?: string;
  submittedBy?: string;
  reviewedAt?: string;
  blockedReason?: string;
}

export interface RegistryIndex {
  schemaVersion: 1 | 2 | 3 | 4;
  generatedAt: string;
  registryUrl: string;
  entries: RegistryEntry[];
}

export interface UpdateTargetResult {
  targetId: string;
  installName?: string;
  path?: string;
  ok: boolean;
  message: string;
}

export interface UpdateSkillResult {
  name: string;
  skillId?: string;
  status: 'updated' | 'skipped' | 'failed' | 'upstream-missing' | string;
  fromCommit?: string;
  toCommit?: string;
  fromHash?: string;
  toHash?: string;
  targets: UpdateTargetResult[];
  message?: string;
}

export interface UpdateComponentsResult {
  updated: boolean;
  files: number;
  hooksUpdated: boolean;
  warnings: string[];
}

export interface UpdatePackageResult {
  packageId: string;
  name: string;
  ok: boolean;
  updated: number;
  skipped: number;
  failed: number;
  skills: UpdateSkillResult[];
  components?: UpdateComponentsResult;
  warnings: string[];
  cacheCleaned: string[];
  acquiredBy?: string;
}

export interface RegistryStatus {
  configured: boolean;
  custom?: boolean;
  bundled?: boolean;
  officialRepoUrl?: string | null;
  indexSourceUrl?: string | null;
  indexGeneratedAt?: string | null;
  sourceUrl: string | null;
  fetchedAt: string | null;
  entryCount: number;
  fromCache: boolean;
  lastCheckedAt: string | null;
  updateAvailable: boolean;
  remoteEntryCount: number | null;
}

export interface RegistryUpdateStatus {
  available: boolean;
  checkedAt: string;
  local: {
    generatedAt: string | null;
    entryCount: number;
    indexHash: string | null;
  };
  remote: { generatedAt: string; entryCount: number; indexHash: string } | null;
  error?: string;
}

export interface IndexMeta {
  schemaVersion: 1;
  generatedAt: string;
  entryCount: number;
  tierCounts: Record<RegistryTier, number>;
  sources: Array<{ id: string; type: string; count: number; url?: string }>;
  indexHash: string;
  indexUrl: string;
}
