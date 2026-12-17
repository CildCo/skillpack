use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

fn default_true() -> bool {
    true
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TargetStatus {
    pub id: String,
    pub name: String,
    pub skills_dir: String,
    pub path_source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub env_var: Option<String>,
    pub known: bool,
    pub exists: bool,
    pub writable: bool,
    pub skill_count: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TargetCandidate {
    pub path: String,
    pub suggested_agent_id: Option<String>,
    pub suggested_label: String,
    pub skill_count: u64,
    pub writable: bool,
    pub configured: bool,
    pub is_known_default: bool,
    pub source: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveryResult {
    pub candidates: Vec<TargetCandidate>,
    pub scanned_roots: Vec<String>,
    pub truncated: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SkillManifest {
    pub name: String,
    pub description: String,
    pub raw: Value,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SkillSource {
    pub path: String,
    pub name: String,
    pub description: String,
    pub hash: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum LockSource {
    Local {
        path: String,
    },
    Github {
        repo: String,
        path: String,
        commit: String,
        #[serde(rename = "registryId")]
        registry_id: String,
        url: String,
    },
}

impl LockSource {
    pub fn is_github(&self) -> bool {
        matches!(self, LockSource::Github { .. })
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentCapabilities {
    #[serde(default)]
    pub scripts: u32,
    #[serde(default)]
    pub hooks: u32,
    #[serde(default)]
    pub network: bool,
    #[serde(default)]
    pub subprocess: bool,
    #[serde(default)]
    pub env: bool,
    #[serde(default)]
    pub writes: bool,
    #[serde(default)]
    pub credential_paths: bool,
}

impl ContentCapabilities {
    pub fn empty() -> Self {
        Self {
            scripts: 0,
            hooks: 0,
            network: false,
            subprocess: false,
            env: false,
            writes: false,
            credential_paths: false,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct ContentCounts {
    #[serde(default)]
    pub review: u32,
    #[serde(default)]
    pub notice: u32,
    #[serde(default)]
    pub info: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentFinding {
    pub rule_id: String,
    pub category: String,
    pub attention: String,
    pub confidence: String,
    pub file: String,
    pub line: u32,
    pub snippet: String,
    pub scope: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub occurrences: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skill_id: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentSummary {
    pub level: String,
    pub capabilities: ContentCapabilities,
    pub summary: ContentCounts,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ContentSkippedFile {
    #[serde(default)]
    pub file: String,
    #[serde(default)]
    pub reason: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ContentCoverage {
    #[serde(default)]
    pub files_total: u32,
    #[serde(default)]
    pub files_scanned: u32,
    #[serde(default)]
    pub files_skipped: u32,
    #[serde(default)]
    pub skipped: Vec<ContentSkippedFile>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentProfile {
    pub level: String,
    pub capabilities: ContentCapabilities,
    #[serde(default)]
    pub findings: Vec<ContentFinding>,
    pub summary: ContentCounts,
    #[serde(default)]
    pub scanned_at: String,
    #[serde(default)]
    pub scanner_version: u32,
    #[serde(default)]
    pub total_findings: u32,
    #[serde(default)]
    pub coverage: ContentCoverage,
    #[serde(default)]
    pub content_hash: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillFilePreview {
    pub text: String,
    pub truncated: bool,
    pub size: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledSkill {
    pub name: String,
    pub source_path: String,
    pub source: LockSource,
    pub hash: String,
    pub targets: Vec<String>,
    pub installed_at: String,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<ContentProfile>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub audit: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub registry_skill_id: Option<String>,
    #[serde(default)]
    pub update_available: bool,
    #[serde(default)]
    pub upstream_missing: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub latest_commit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub latest_hash: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct InstalledPackageSource {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repo: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub commit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledPackageComponents {
    pub commands: u32,
    pub agents: u32,
    pub hooks: Vec<String>,
    pub targets: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub installed_at: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledPackage {
    pub id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub source: InstalledPackageSource,
    pub skills: Vec<InstalledSkill>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_skills: Option<u32>,
    pub targets: Vec<String>,
    pub status: String,
    pub installed_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<ContentProfile>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub components: Option<InstalledPackageComponents>,
    pub indexed: bool,
    #[serde(default)]
    pub update_available: bool,
    #[serde(default)]
    pub components_update_available: bool,
    #[serde(default)]
    pub update_risky: bool,
    #[serde(default)]
    pub update_requires_content_confirmation: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub latest_version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub latest_commit: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledOverview {
    pub packages: Vec<InstalledPackage>,
    pub local_skills: Vec<InstalledSkill>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LockEntry {
    pub name: String,
    pub source_path: String,
    pub source: LockSource,
    pub hash: String,
    pub targets: Vec<String>,
    pub installed_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub installed_as: Option<BTreeMap<String, String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub installed_paths: Option<BTreeMap<String, String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<ContentProfile>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub audit: Option<Value>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LockedComponentFile {
    pub target_id: String,
    pub path: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_relative: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LockedHooks {
    pub settings_path: String,
    pub backup_path: String,
    pub added: BTreeMap<String, Vec<Value>>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LockedPackage {
    pub id: String,
    pub entry_id: String,
    pub name: String,
    pub runtime_path: String,
    pub files: Vec<LockedComponentFile>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hooks: Option<LockedHooks>,
    pub installed_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_commit: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_hash: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTargetResult {
    pub target_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub install_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    pub ok: bool,
    pub message: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSkillResult {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skill_id: Option<String>,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from_commit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub to_commit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from_hash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub to_hash: Option<String>,
    pub targets: Vec<UpdateTargetResult>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpdateComponentsResult {
    pub updated: bool,
    pub files: u32,
    pub hooks_updated: bool,
    pub warnings: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePackageResult {
    pub package_id: String,
    pub name: String,
    pub ok: bool,
    pub updated: u32,
    pub skipped: u32,
    pub failed: u32,
    pub skills: Vec<UpdateSkillResult>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub components: Option<UpdateComponentsResult>,
    pub warnings: Vec<String>,
    pub cache_cleaned: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub acquired_by: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LockFile {
    pub version: u8,
    pub skills: BTreeMap<String, LockEntry>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub packages: Option<BTreeMap<String, LockedPackage>>,
}

impl LockFile {
    pub fn empty() -> Self {
        Self {
            version: 3,
            skills: BTreeMap::new(),
            packages: Some(BTreeMap::new()),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallResult {
    pub target_id: String,
    pub ok: bool,
    pub action: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub install_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub renamed: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skill_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skill_name: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoveTargetResult {
    pub target_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub install_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    pub ok: bool,
    pub message: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoveSkillResult {
    pub name: String,
    pub ok: bool,
    pub targets: Vec<RemoveTargetResult>,
    pub warnings: Vec<String>,
    pub lock_removed: bool,
    pub cache_cleaned: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncResult {
    pub name: String,
    pub target_id: String,
    pub ok: bool,
    pub message: String,
    #[serde(default)]
    pub drift: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditFinding {
    pub rule_id: String,
    pub severity: String,
    pub title: String,
    pub file: String,
    pub line: u32,
    pub snippet: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryAudit {
    pub high: u32,
    pub medium: u32,
    pub low: u32,
    #[serde(default)]
    pub top: Vec<AuditFinding>,
    pub scanned_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistrySource {
    pub repo: String,
    pub path: String,
    #[serde(rename = "ref")]
    pub ref_: String,
    pub commit: String,
    pub url: String,
    pub archive_url: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RegistryCompatibility {
    pub support: String,
    #[serde(default)]
    pub tested: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryFile {
    pub path: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistrySkill {
    pub id: String,
    pub name: String,
    pub description: String,
    pub path: String,
    pub hash: String,
    #[serde(default)]
    pub files: Vec<RegistryFile>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<ContentSummary>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub audit: Option<RegistryAudit>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RegistryHookSummary {
    pub event: String,
    pub commands: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RegistryComponentCount {
    pub commands: u32,
    pub agents: u32,
    pub hooks: u32,
}

fn default_skill_kind() -> String {
    "skill".to_string()
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryEntry {
    pub id: String,
    pub name: String,
    pub description: String,
    pub source: RegistrySource,
    #[serde(default)]
    pub license: String,
    #[serde(default)]
    pub stars: u64,
    #[serde(default)]
    pub last_commit: String,
    #[serde(default)]
    pub categories: Vec<String>,
    #[serde(default)]
    pub compatibility: BTreeMap<String, RegistryCompatibility>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<ContentProfile>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub audit: Option<RegistryAudit>,
    pub hash: String,
    #[serde(default)]
    pub readme_excerpt: String,
    #[serde(default)]
    pub tier: String,
    #[serde(default = "default_skill_kind")]
    pub kind: String,
    #[serde(default)]
    pub hosts: Vec<String>,
    #[serde(default)]
    pub files: Vec<RegistryFile>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub components: Option<RegistryComponentCount>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hook_preview: Option<Vec<RegistryHookSummary>>,
    #[serde(default)]
    pub skills: Vec<RegistrySkill>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub submitted_by: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reviewed_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blocked_reason: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryIndex {
    pub schema_version: u32,
    pub generated_at: String,
    pub registry_url: String,
    #[serde(default)]
    pub entries: Vec<RegistryEntry>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexMeta {
    pub schema_version: u32,
    pub generated_at: String,
    pub entry_count: u64,
    pub tier_counts: BTreeMap<String, u64>,
    pub sources: Vec<IndexMetaSource>,
    pub index_hash: String,
    pub index_url: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct IndexMetaSource {
    pub id: String,
    #[serde(rename = "type")]
    pub source_type: String,
    pub count: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryStatus {
    pub configured: bool,
    #[serde(default)]
    pub custom: bool,
    #[serde(default)]
    pub bundled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub official_repo_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub index_source_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub index_generated_at: Option<String>,
    pub source_url: Option<String>,
    pub fetched_at: Option<String>,
    pub entry_count: u64,
    pub from_cache: bool,
    pub last_checked_at: Option<String>,
    pub update_available: bool,
    pub remote_entry_count: Option<u64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryUpdateLocal {
    pub generated_at: Option<String>,
    pub entry_count: u64,
    pub index_hash: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryUpdateRemote {
    pub generated_at: String,
    pub entry_count: u64,
    pub index_hash: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryUpdateStatus {
    pub available: bool,
    pub checked_at: String,
    pub local: RegistryUpdateLocal,
    pub remote: Option<RegistryUpdateRemote>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryTranslations {
    pub entries: BTreeMap<String, String>,
    pub skills: BTreeMap<String, String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillContentResult {
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComponentHostSupport {
    pub commands: bool,
    pub agents: bool,
    pub hooks: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ComponentHookPreview {
    pub event: String,
    pub commands: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComponentPreview {
    pub commands: u32,
    pub agents: u32,
    pub hooks: Vec<ComponentHookPreview>,
    pub hosts: BTreeMap<String, ComponentHostSupport>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComponentStatus {
    pub installed: bool,
    pub commands: u32,
    pub agents: u32,
    pub hooks: Vec<String>,
    pub runtime_path: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallComponentsHooksResult {
    pub events: Vec<String>,
    pub settings_path: String,
    pub backup_path: String,
    pub runtime_path: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallComponentsUnsupported {
    pub target_id: String,
    pub kinds: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallComponentsResult {
    pub files: Vec<LockedComponentFile>,
    pub unsupported: Vec<InstallComponentsUnsupported>,
    pub hooks: Option<InstallComponentsHooksResult>,
    pub warnings: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
    pub runtime: String,
    pub webview: String,
    pub license: String,
    pub data_dir: String,
    pub config_path: String,
    pub lock_path: String,
    pub log_path: String,
    pub log_dir: String,
    pub home: String,
    pub real_home: String,
    pub home_override: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditInstalledResult {
    pub name: String,
    pub source_path_used: String,
    pub kind: String,
    pub content: Option<ContentProfile>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CheckResult {
    pub id: String,
    pub ok: bool,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryInstallResult {
    pub entry: RegistryEntry,
    pub results: Vec<InstallResult>,
    pub content: Option<ContentProfile>,
    pub acquired_by: String,
    pub attempts: Vec<AcquireAttempt>,
    pub skills: Vec<RegistryInstalledSkillContent>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryInstalledSkillContent {
    pub skill_id: String,
    pub name: String,
    pub content: ContentProfile,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AcquireAttempt {
    pub transport: String,
    pub outcome: String,
    pub bytes: u64,
    pub elapsed_ms: u128,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifyResult {
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub visible_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

// Config types are kept here so every module can share them.
pub type AppLanguage = String;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillpackTargetConfig {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skills_dir: Option<String>,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillpackContentConfig {
    #[serde(default = "default_fail_on")]
    pub fail_on: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub trusted: BTreeMap<String, String>,
}

fn default_fail_on() -> String {
    "none".to_string()
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillpackAuditConfig {
    #[serde(default = "default_fail_on")]
    pub fail_on: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillpackRegistryConfig {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repo_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub meta_url: Option<String>,
    #[serde(default = "default_update_check")]
    pub update_check: String,
}

fn default_update_check() -> String {
    "daily".to_string()
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillpackConfig {
    #[serde(default = "default_config_version")]
    pub version: u32,
    #[serde(default = "default_language")]
    pub language: String,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_close_behavior")]
    pub close_behavior: String,
    #[serde(default)]
    pub content: SkillpackContentConfig,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audit: Option<SkillpackAuditConfig>,
    #[serde(default)]
    pub targets: BTreeMap<String, SkillpackTargetConfig>,
    #[serde(default)]
    pub registry: SkillpackRegistryConfig,
}

fn default_config_version() -> u32 {
    1
}
fn default_language() -> String {
    "en".to_string()
}
fn default_theme() -> String {
    "system".to_string()
}
fn default_close_behavior() -> String {
    "quit".to_string()
}

impl Default for SkillpackContentConfig {
    fn default() -> Self {
        Self {
            fail_on: "none".to_string(),
            trusted: BTreeMap::new(),
        }
    }
}

impl Default for SkillpackRegistryConfig {
    fn default() -> Self {
        Self {
            url: None,
            repo_url: None,
            meta_url: None,
            update_check: "daily".to_string(),
        }
    }
}

impl Default for SkillpackConfig {
    fn default() -> Self {
        Self {
            version: 1,
            language: "en".to_string(),
            theme: "system".to_string(),
            close_behavior: "quit".to_string(),
            content: SkillpackContentConfig::default(),
            audit: None,
            targets: BTreeMap::new(),
            registry: SkillpackRegistryConfig::default(),
        }
    }
}

pub fn is_default_theme(value: &String) -> bool {
    value == "system"
}
