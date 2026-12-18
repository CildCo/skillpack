import { z } from 'zod';
import type {
  AgentLatestVersion,
  AgentProbeResult,
  ContentProfile,
  InstalledOverview,
  SkillFilePreview,
  SkillpackConfig,
} from '../core/types.js';

export const TargetIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9-]+$/);
export const SkillPathSchema = z.string().min(1).max(4096);
export const SkillNameSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/);

export const AddPayloadSchema = z.object({
  sourcePath: SkillPathSchema,
  targetIds: z.array(TargetIdSchema).min(1),
  force: z.boolean().optional(),
  dryRun: z.boolean().optional(),
  confirmContent: z.boolean().optional(),
});

export const RemovePayloadSchema = z.object({
  name: SkillNameSchema,
  targetIds: z.array(TargetIdSchema).min(1),
  yes: z.boolean().optional(),
});

const SyncSkillSchema = z.object({
  name: SkillNameSchema,
  targetIds: z.array(TargetIdSchema).min(1),
});

export const SyncPayloadSchema = z
  .object({
    targetIds: z.array(TargetIdSchema).min(1).optional(),
    skills: z.array(SyncSkillSchema).min(1).optional(),
    check: z.boolean().optional(),
  })
  .refine((value) => Boolean(value.targetIds?.length || value.skills?.length), {
    message: 'targetIds or skills is required',
  });

export const InspectPayloadSchema = z.object({ sourcePath: SkillPathSchema });

export const SkillNamePayloadSchema = z.object({ name: SkillNameSchema });

export const CopyTextPayloadSchema = z.object({
  text: z.string().max(1_048_576),
});

export const RevealPayloadSchema = z.object({
  name: SkillNameSchema,
  file: z.string().min(1).max(4096),
});

export const RendererLogSchema = z.object({
  level: z.enum(['info', 'warn', 'error']),
  event: z.string().regex(/^[a-z0-9._-]{1,64}$/),
  data: z
    .record(
      z.string(),
      z.union([z.string().max(2000), z.number(), z.boolean(), z.null()]),
    )
    .optional(),
});

export const DiscoverTargetsPayloadSchema = z.object({
  includeHome: z.boolean(),
  folder: z.string().min(1).max(4096).nullable().optional(),
});

export const RegistryInstallPayloadSchema = z.object({
  id: z.string().min(1).max(256),
  targetIds: z.array(TargetIdSchema).min(1),
  skillIds: z.array(z.string().min(1).max(256)).max(2000).optional(),
  confirmRisks: z.boolean().optional(),
  confirmContent: z.boolean().optional(),
  force: z.boolean().optional(),
  jobId: z.string().min(1).max(128).optional(),
});

export type RegistryInstallPayload = z.infer<
  typeof RegistryInstallPayloadSchema
>;

export const VerifySkillPayloadSchema = z.object({
  targetId: z.string().min(1).max(64),
  skillName: z.string().min(1).max(128),
});

export type VerifySkillPayload = z.infer<typeof VerifySkillPayloadSchema>;

export interface HostVerifyResult {
  status: 'visible' | 'hidden' | 'unverified';
  visibleCount?: number;
  detail?: string;
}

export const SkillContentPayloadSchema = z.object({
  packageId: z.string().min(1).max(256),
  skillId: z.string().min(1).max(256),
});

export type SkillContentPayload = z.infer<typeof SkillContentPayloadSchema>;

export interface SkillContentResult {
  text: string | null;
  error?: string;
}

export const PackageIdPayloadSchema = z.object({
  packageId: z.string().min(1).max(256),
});

export const InstallComponentsPayloadSchema = PackageIdPayloadSchema.extend({
  targetIds: z.array(TargetIdSchema).min(1),
  hooks: z.boolean(),
});

export type InstallComponentsPayload = z.infer<
  typeof InstallComponentsPayloadSchema
>;

export interface ComponentHostSupport {
  commands: boolean;
  agents: boolean;
  hooks: boolean;
}

export interface ComponentPreview {
  commands: number;
  agents: number;
  hooks: Array<{ event: string; commands: string[] }>;
  hosts: Record<string, ComponentHostSupport>;
}

export interface ComponentStatus {
  installed: boolean;
  commands: number;
  agents: number;
  hooks: string[];
  runtimePath: string | null;
}

export interface InstallComponentsResult {
  files: Array<{ targetId: string; path: string; kind: string }>;
  unsupported: Array<{ targetId: string; kinds: string[] }>;
  hooks: {
    events: string[];
    settingsPath: string;
    backupPath: string;
    runtimePath: string;
  } | null;
  warnings: string[];
}

export interface RegistryTranslations {
  entries: Record<string, string>;
  skills: Record<string, string>;
}

export interface AuditInstalledResult {
  name: string;
  sourcePathUsed: string;
  kind: 'source' | 'installed';
  content: ContentProfile | null;
  error?: string;
}

export type InstallProgressStage =
  | 'resolve'
  | 'source'
  | 'download'
  | 'extract'
  | 'verify'
  | 'content'
  | 'install';

export interface RemoveTargetResult {
  targetId: string;
  installName?: string;
  path?: string;
  ok: boolean;
  message: string;
}

export interface RemoveSkillResult {
  name: string;
  ok: boolean;
  targets: RemoveTargetResult[];
  warnings: string[];
  lockRemoved: boolean;
  cacheCleaned: string[];
}

export interface ConsistencyIssue {
  kind: string;
  path?: string;
  message: string;
}

export interface ConsistencyReport {
  ok: boolean;
  checkedAt: string;
  lockSkills: number;
  lockPackages: number;
  sourceCacheDirs: number;
  issues: ConsistencyIssue[];
}

export interface CleanupCacheResult {
  removed: string[];
  warnings: string[];
}

export interface FavoriteSkillItem {
  skillName: string;
  note?: string;
  addedAt?: string;
}

export interface InstallProgressEvent {
  jobId: string;
  stage: InstallProgressStage;
  transport?: string;
  status?: string;
  error?: string;
  bytes?: number;
  elapsedMs?: number;
  bytesDownloaded?: number;
  bytesTotal?: number;
  indeterminate?: boolean;
  filesDone?: number;
  filesTotal?: number;
  skillName?: string;
  skillIndex?: number;
  skillTotal?: number;
  targets?: string[];
}

export interface AppInfo {
  version: string;
  runtime: string;
  webview: string;
  license: string;
  dataDir: string;
  configPath: string;
  lockPath: string;
  logPath: string;
  logDir: string;
  home: string;
  realHome: string;
  homeOverride: boolean;
}

export interface AppUpdateStatus {
  currentVersion: string;
  available: boolean;
  version?: string;
  notes?: string;
  date?: string;
}

export interface ActivityEntry {
  time: string;
  level: 'info' | 'warn' | 'error' | string;
  event: string;
  actionId?: string;
  data: Record<string, unknown>;
}

export interface SkillpackApi {
  detect(): Promise<unknown>;
  agentsProbe?(payload?: { force?: boolean }): Promise<AgentProbeResult>;
  agentsLatestVersions?(payload?: {
    force?: boolean;
  }): Promise<AgentLatestVersion[]>;
  list(): Promise<unknown>;
  listPackages(): Promise<InstalledOverview>;
  inspect(sourcePath: string): Promise<unknown>;
  add(payload: z.infer<typeof AddPayloadSchema>): Promise<unknown>;
  remove(
    payload: z.infer<typeof RemovePayloadSchema>,
  ): Promise<RemoveSkillResult>;
  sync(payload: z.infer<typeof SyncPayloadSchema>): Promise<unknown>;
  skillsUpdate?(payload: {
    packageId: string;
    confirmRisks?: boolean;
    confirmContent?: boolean;
    jobId?: string;
  }): Promise<unknown>;
  audit(sourcePath: string): Promise<unknown>;
  auditInstalled(payload: { name: string }): Promise<AuditInstalledResult>;
  openSource(payload: { name: string }): Promise<void>;
  revealFile(payload: { name: string; file: string }): Promise<void>;
  readFile?(payload: { name: string; file: string }): Promise<SkillFilePreview>;
  copyText(payload: { text: string }): Promise<void>;
  doctor(): Promise<unknown>;
  pickFolder(): Promise<string | null>;
  openPath(path: string): Promise<unknown>;
  getConfig(): Promise<unknown>;
  setConfig(config: unknown): Promise<unknown>;
  resetConfig(): Promise<unknown>;
  exportConfig(): Promise<string | null>;
  importConfig(): Promise<SkillpackConfig | null>;
  appInfo(): Promise<AppInfo>;
  appUpdateCheck?(): Promise<AppUpdateStatus>;
  appUpdateInstall?(): Promise<unknown>;
  openDataFolder(): Promise<void>;
  openLogFolder(): Promise<void>;
  logRenderer(payload: {
    level: 'info' | 'warn' | 'error';
    event: string;
    data?: Record<string, string | number | boolean | null>;
  }): Promise<void>;
  recentActivity?(payload?: { limit?: number }): Promise<ActivityEntry[]>;
  onOpenSettings(callback: () => void): () => void;
  registryStatus(): Promise<unknown>;
  registryIndex(): Promise<unknown>;
  registryTranslations(): Promise<RegistryTranslations>;
  registryRefresh(): Promise<unknown>;
  registryCheckUpdate(): Promise<unknown>;
  registryMeta(): Promise<unknown>;
  registryInstall(payload: RegistryInstallPayload): Promise<unknown>;
  getFavorites?(): Promise<FavoriteSkillItem[]>;
  setFavorites?(payload: {
    items: FavoriteSkillItem[];
  }): Promise<FavoriteSkillItem[]>;
  cancelInstall?(payload: { jobId: string }): Promise<void>;
  onInstallProgress?(
    callback: (event: InstallProgressEvent) => void,
  ): () => void;
  onAgentsUpdated?(callback: (result: AgentProbeResult) => void): () => void;
  verifySkill(payload: VerifySkillPayload): Promise<HostVerifyResult>;
  registrySkillContent(
    payload: SkillContentPayload,
  ): Promise<SkillContentResult>;
  registryComponentPreview(payload: {
    packageId: string;
  }): Promise<ComponentPreview>;
  registryComponentStatus(payload: {
    packageId: string;
  }): Promise<ComponentStatus>;
  registryInstallComponents(
    payload: InstallComponentsPayload,
  ): Promise<InstallComponentsResult>;
  registryRemoveComponents(payload: { packageId: string }): Promise<{
    removed: number;
    hooksRemoved?: boolean;
    runtimeRemoved?: boolean;
    warnings?: string[];
  }>;
  registryClearCache(): Promise<void>;
  checkConsistency?(): Promise<ConsistencyReport>;
  cleanupCache?(): Promise<CleanupCacheResult>;
  discoverTargets(payload: unknown): Promise<unknown>;
  openExternal(url: string): Promise<unknown>;
  pathForFile(file: File): string;
  onFileDrop?(callback: (paths: string[]) => void): () => void;
  diagnostics?(): Promise<string>;
}

export type {
  AgentEnvironmentStatus,
  AgentErrorKind,
  AgentInstallation,
  AgentLatestVersion,
  AgentProbeResult,
  AgentStatus,
  AppLanguage,
  AuditFinding,
  AuditSummary,
  ContentAttention,
  ContentCapabilities,
  ContentConfidence,
  ContentCoverage,
  ContentFinding,
  ContentProfile,
  ContentScope,
  ContentSkippedFile,
  ContentSummary,
  DiscoveryResult,
  IndexMeta,
  InstalledOverview,
  InstalledPackage,
  InstalledPackageComponents,
  InstalledPackageSource,
  InstalledSkill,
  InstallResult,
  RegistryEntry,
  RegistryIndex,
  RegistryStatus,
  RegistryUpdateStatus,
  SkillFilePreview,
  SkillpackConfig,
  SkillSource,
  TargetCandidate,
  TargetPathSource,
  TargetStatus,
  UpdateComponentsResult,
  UpdatePackageResult,
  UpdateSkillResult,
  UpdateTargetResult,
} from '../core/types.js';
