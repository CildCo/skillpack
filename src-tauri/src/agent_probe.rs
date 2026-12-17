use crate::agents::{
    cli_spec, conflict_reasons, fetch_all_latest, find_cli_candidates, normalized_key,
    probe_executable, AgentCliSpec, AgentErrorKind, AgentInstallation, AgentLatestVersion,
    AgentProbeResult, AgentStatus,
};
use crate::config::load_config;
use crate::error::AppResult;
use crate::logger::{current_action_id, spawn_with_action_id, Logger};
use crate::targets::detect_targets;
use crate::types::TargetStatus;
use crate::util::{now_iso, now_millis};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};
use tokio::fs;

pub const AGENTS_UPDATED_EVENT: &str = "agents-updated";
const LATEST_TTL_MS: u64 = 6 * 60 * 60 * 1000;

#[derive(Clone, Debug)]
pub struct AgentProbeConfig {
    pub timeout_ms: u64,
    pub concurrency: usize,
    pub success_ttl_ms: u64,
    pub retry_delays_ms: Vec<u64>,
}

impl Default for AgentProbeConfig {
    fn default() -> Self {
        Self {
            timeout_ms: crate::agents::PROBE_TIMEOUT_MS,
            concurrency: 4,
            success_ttl_ms: 24 * 60 * 60 * 1000,
            retry_delays_ms: vec![30_000, 60_000, 300_000, 1_800_000],
        }
    }
}

fn default_version() -> u32 {
    1
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProbeCacheEntry {
    size: u64,
    mtime_ns: u64,
    #[serde(default)]
    version: Option<String>,
    runnable: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    error_kind: Option<AgentErrorKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    #[serde(default)]
    checked_at: String,
    #[serde(default)]
    checked_at_ms: u64,
    #[serde(default)]
    failures: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    next_retry_at_ms: Option<u64>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProbeCacheFile {
    #[serde(default = "default_version")]
    version: u32,
    #[serde(default)]
    entries: HashMap<String, ProbeCacheEntry>,
}

impl Default for ProbeCacheFile {
    fn default() -> Self {
        Self {
            version: 1,
            entries: HashMap::new(),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LatestCacheFile {
    #[serde(default = "default_version")]
    version: u32,
    #[serde(default)]
    fetched_at_ms: u64,
    #[serde(default)]
    values: Vec<AgentLatestVersion>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct FileFingerprint {
    size: u64,
    mtime_ns: u64,
}

#[derive(Clone, Debug)]
struct Candidate {
    path: PathBuf,
    real_path: Option<String>,
    source: String,
    is_path_default: bool,
    cache_key: String,
    fingerprint: Option<FileFingerprint>,
}

#[derive(Clone, Debug)]
struct ProbeJob {
    cache_key: String,
    fingerprint: Option<FileFingerprint>,
    path: PathBuf,
    real_path: Option<String>,
    source: String,
    is_path_default: bool,
    agent_id: String,
}

struct TargetPlan {
    status: AgentStatus,
    jobs: Vec<ProbeJob>,
    reused: usize,
    reused_keys: Vec<String>,
}

fn probe_cache_path(home: &str) -> PathBuf {
    Path::new(home)
        .join(".skillpack")
        .join("cache")
        .join("agents-probe.json")
}

fn latest_cache_path(home: &str) -> PathBuf {
    Path::new(home)
        .join(".skillpack")
        .join("cache")
        .join("agents-latest.json")
}

fn file_fingerprint(path: &Path) -> Option<FileFingerprint> {
    let metadata = std::fs::metadata(path).ok()?;
    // Nanosecond precision matches the registry index fingerprint, so a
    // same-size rewrite within one millisecond still invalidates the cache.
    let mtime_ns = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_nanos() as u64)
        .unwrap_or(0);
    Some(FileFingerprint {
        size: metadata.len(),
        mtime_ns,
    })
}

fn discover_candidates(spec: &AgentCliSpec) -> Vec<Candidate> {
    find_cli_candidates(spec)
        .into_iter()
        .map(|(path, real_path, is_path_default, source)| {
            let cache_key = normalized_key(&path);
            let fingerprint = file_fingerprint(&path);
            Candidate {
                path,
                real_path,
                source,
                is_path_default,
                cache_key,
                fingerprint,
            }
        })
        .collect()
}

impl Candidate {
    fn installation(&self, entry: Option<&ProbeCacheEntry>) -> AgentInstallation {
        AgentInstallation {
            path: self.path.to_string_lossy().to_string(),
            real_path: self.real_path.clone(),
            version: entry.and_then(|item| item.version.clone()),
            runnable: entry.map(|item| item.runnable).unwrap_or(false),
            source: self.source.clone(),
            is_path_default: self.is_path_default,
            error: entry.and_then(|item| item.error.clone()),
            probed: entry.is_some(),
            error_kind: entry.and_then(|item| item.error_kind),
            checked_at: entry
                .map(|item| item.checked_at.clone())
                .filter(|value| !value.is_empty()),
        }
    }
}

fn matching_entry<'a>(
    cache: &'a ProbeCacheFile,
    candidate: &Candidate,
) -> Option<&'a ProbeCacheEntry> {
    let entry = cache.entries.get(&candidate.cache_key)?;
    let fingerprint = candidate.fingerprint?;
    (entry.size == fingerprint.size && entry.mtime_ns == fingerprint.mtime_ns).then_some(entry)
}

fn usable_entry(entry: Option<&ProbeCacheEntry>) -> bool {
    entry
        .map(|item| item.runnable && item.version.is_some())
        .unwrap_or(false)
}

fn needs_probe(
    entry: Option<&ProbeCacheEntry>,
    candidate: &Candidate,
    config: &AgentProbeConfig,
    force: bool,
    now_ms: u64,
) -> bool {
    if candidate.fingerprint.is_none() {
        return true;
    }
    let Some(entry) = entry else {
        return true;
    };
    if force {
        return !usable_entry(Some(entry));
    }
    if entry.runnable {
        now_ms.saturating_sub(entry.checked_at_ms) >= config.success_ttl_ms
    } else {
        entry
            .next_retry_at_ms
            .map(|next| now_ms >= next)
            .unwrap_or(true)
    }
}

fn build_status(
    target: &TargetStatus,
    has_cli_spec: bool,
    installations: &[AgentInstallation],
) -> AgentStatus {
    let probed: Vec<AgentInstallation> = installations
        .iter()
        .filter(|item| item.probed)
        .cloned()
        .collect();
    let primary = probed
        .iter()
        .find(|item| item.is_path_default && item.runnable)
        .or_else(|| probed.iter().find(|item| item.runnable))
        .or_else(|| probed.iter().find(|item| item.is_path_default))
        .or_else(|| probed.first());
    let (status, cli_path, cli_runnable, cli_error, cli_error_kind, current_version) =
        if !has_cli_spec {
            (
                if target.exists {
                    "directory"
                } else {
                    "not-installed"
                },
                None,
                false,
                None,
                None,
                None,
            )
        } else if installations.is_empty() {
            (
                if target.exists {
                    "directory-only"
                } else {
                    "not-installed"
                },
                None,
                false,
                None,
                None,
                None,
            )
        } else if let Some(primary) = primary {
            (
                if primary.runnable {
                    "installed"
                } else {
                    "installed-broken"
                },
                Some(primary.path.clone()),
                primary.runnable,
                primary.error.clone(),
                primary.error_kind,
                primary.version.clone(),
            )
        } else {
            ("checking", None, false, None, None, None)
        };
    let reasons = if !has_cli_spec {
        Vec::new()
    } else if installations.is_empty() {
        conflict_reasons(&[], true, target.exists, target.writable)
    } else if probed.is_empty() {
        Vec::new()
    } else {
        conflict_reasons(&probed, true, target.exists, target.writable)
    };
    AgentStatus {
        id: target.id.clone(),
        name: target.name.clone(),
        skills_dir: target.skills_dir.clone(),
        path_source: target.path_source.clone(),
        env_var: target.env_var.clone(),
        known: target.known,
        exists: target.exists,
        writable: target.writable,
        skill_count: target.skill_count,
        status: status.to_string(),
        current_version,
        latest_version: None,
        cli_path,
        cli_runnable,
        cli_error,
        cli_error_kind,
        installations: installations.to_vec(),
        conflict_reasons: reasons,
    }
}

fn snapshot_checked_at(agents: &[AgentStatus]) -> String {
    agents
        .iter()
        .flat_map(|agent| agent.installations.iter())
        .filter_map(|item| item.checked_at.clone())
        .max()
        .unwrap_or_else(now_iso)
}

fn plan_target_with_candidates(
    target: &TargetStatus,
    has_cli_spec: bool,
    candidates: Vec<Candidate>,
    config: &AgentProbeConfig,
    cache: &ProbeCacheFile,
    force: bool,
    now_ms: u64,
) -> TargetPlan {
    let mut installations = Vec::new();
    let mut jobs = Vec::new();
    let mut reused = 0usize;
    let mut reused_keys = Vec::new();
    for candidate in &candidates {
        let entry = matching_entry(cache, candidate);
        installations.push(candidate.installation(entry));
        if needs_probe(entry, candidate, config, force, now_ms) {
            jobs.push(ProbeJob {
                cache_key: candidate.cache_key.clone(),
                fingerprint: candidate.fingerprint,
                path: candidate.path.clone(),
                real_path: candidate.real_path.clone(),
                source: candidate.source.clone(),
                is_path_default: candidate.is_path_default,
                agent_id: target.id.clone(),
            });
        } else if usable_entry(entry) {
            reused += 1;
            reused_keys.push(candidate.cache_key.clone());
        }
    }
    let status = build_status(target, has_cli_spec, &installations);
    TargetPlan {
        status,
        jobs,
        reused,
        reused_keys,
    }
}

fn plan_target(
    target: &TargetStatus,
    config: &AgentProbeConfig,
    cache: &ProbeCacheFile,
    force: bool,
    now_ms: u64,
) -> TargetPlan {
    let spec = cli_spec(&target.id);
    let candidates = match spec {
        Some(spec) => discover_candidates(spec),
        None => Vec::new(),
    };
    plan_target_with_candidates(target, spec.is_some(), candidates, config, cache, force, now_ms)
}

struct AgentProbeState {
    home: String,
    config: AgentProbeConfig,
    logger: Logger,
    app: Mutex<Option<AppHandle>>,
    cache: Mutex<ProbeCacheFile>,
    cache_loaded: AtomicBool,
    snapshot: Mutex<Option<AgentProbeResult>>,
    refresh_lock: tokio::sync::Mutex<()>,
    running: AtomicBool,
    rerun: AtomicBool,
    forced_cycles: AtomicU64,
    latest: Mutex<Option<LatestCacheFile>>,
    latest_lock: tokio::sync::Mutex<()>,
}

#[derive(Clone)]
pub struct AgentProbeService {
    state: Arc<AgentProbeState>,
}

impl AgentProbeService {
    pub fn new(home: &str, logger: Logger) -> Self {
        Self::with_config(home, logger, AgentProbeConfig::default())
    }

    pub fn with_config(home: &str, logger: Logger, config: AgentProbeConfig) -> Self {
        Self {
            state: Arc::new(AgentProbeState {
                home: home.to_string(),
                config,
                logger,
                app: Mutex::new(None),
                cache: Mutex::new(ProbeCacheFile::default()),
                cache_loaded: AtomicBool::new(false),
                snapshot: Mutex::new(None),
                refresh_lock: tokio::sync::Mutex::new(()),
                running: AtomicBool::new(false),
                rerun: AtomicBool::new(false),
                forced_cycles: AtomicU64::new(0),
                latest: Mutex::new(None),
                latest_lock: tokio::sync::Mutex::new(()),
            }),
        }
    }

    pub fn attach(&self, app: AppHandle) {
        if let Ok(mut slot) = self.state.app.lock() {
            *slot = Some(app);
        }
    }

    fn emit_update(&self, snapshot: &AgentProbeResult) {
        if let Ok(slot) = self.state.app.lock() {
            if let Some(app) = slot.as_ref() {
                let _ = app.emit(AGENTS_UPDATED_EVENT, snapshot);
            }
        }
    }

    fn store_snapshot(&self, snapshot: AgentProbeResult) {
        if let Ok(mut slot) = self.state.snapshot.lock() {
            *slot = Some(snapshot);
        }
    }

    fn ensure_cache_loaded(&self) {
        if self.state.cache_loaded.load(Ordering::Acquire) {
            return;
        }
        let loaded = std::fs::read_to_string(probe_cache_path(&self.state.home))
            .ok()
            .and_then(|raw| serde_json::from_str::<ProbeCacheFile>(&raw).ok())
            .unwrap_or_default();
        if let Ok(mut cache) = self.state.cache.lock() {
            if !self.state.cache_loaded.load(Ordering::Acquire) {
                *cache = loaded;
                self.state.cache_loaded.store(true, Ordering::Release);
            }
        }
    }

    async fn persist_file(&self, path: &Path, raw: &str) {
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent).await;
        }
        let file_name = path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("cache");
        let temp = path.with_file_name(format!(
            "{file_name}.tmp-{}-{}",
            std::process::id(),
            now_millis()
        ));
        if fs::write(&temp, raw).await.is_ok() {
            let _ = fs::rename(&temp, path).await;
        }
    }

    fn build_plan(
        &self,
        targets: Vec<TargetStatus>,
        force: bool,
    ) -> (AgentProbeResult, Vec<ProbeJob>, usize, Vec<String>) {
        self.ensure_cache_loaded();
        let now_ms = now_millis() as u64;
        let cache = self
            .state
            .cache
            .lock()
            .map(|guard| guard.clone())
            .unwrap_or_default();
        let mut agents = Vec::new();
        let mut jobs = Vec::new();
        let mut reused = 0usize;
        let mut reused_keys = Vec::new();
        for target in &targets {
            let plan = plan_target(target, &self.state.config, &cache, force, now_ms);
            jobs.extend(plan.jobs);
            reused += plan.reused;
            reused_keys.extend(plan.reused_keys);
            agents.push(plan.status);
        }
        let result = AgentProbeResult {
            checked_at: snapshot_checked_at(&agents),
            agents,
            refreshing: !jobs.is_empty(),
        };
        (result, jobs, reused, reused_keys)
    }

    async fn rebuild_snapshot(
        &self,
        force: bool,
    ) -> AppResult<(AgentProbeResult, Vec<ProbeJob>, usize, Vec<String>)> {
        let config = load_config(&self.state.home).await?;
        let targets = detect_targets(&self.state.home, Some(&config)).await?;
        Ok(self.build_plan(targets, force))
    }

    async fn record_results(&self, results: Vec<(ProbeJob, AgentInstallation)>) {
        let now_ms = now_millis() as u64;
        let raw = {
            let Ok(mut cache) = self.state.cache.lock() else {
                return;
            };
            for (job, installation) in results {
                let Some(fingerprint) = job.fingerprint else {
                    continue;
                };
                let previous_failures = cache
                    .entries
                    .get(&job.cache_key)
                    .map(|entry| entry.failures)
                    .unwrap_or(0);
                let failed = !installation.runnable;
                let failures = if failed {
                    previous_failures.saturating_add(1)
                } else {
                    0
                };
                let next_retry_at_ms = if failed {
                    let delays = &self.state.config.retry_delays_ms;
                    let index = (failures.saturating_sub(1) as usize)
                        .min(delays.len().saturating_sub(1));
                    Some(now_ms + delays.get(index).copied().unwrap_or(30_000))
                } else {
                    None
                };
                cache.entries.insert(
                    job.cache_key,
                    ProbeCacheEntry {
                        size: fingerprint.size,
                        mtime_ns: fingerprint.mtime_ns,
                        version: installation.version,
                        runnable: installation.runnable,
                        error_kind: installation.error_kind,
                        error: installation.error,
                        checked_at: installation.checked_at.unwrap_or_else(now_iso),
                        checked_at_ms: now_ms,
                        failures,
                        next_retry_at_ms,
                    },
                );
            }
            serde_json::to_string_pretty(&*cache).unwrap_or_default()
        };
        if !raw.is_empty() {
            self.persist_file(&probe_cache_path(&self.state.home), &raw)
                .await;
        }
    }

    async fn run_jobs(&self, jobs: Vec<ProbeJob>) -> (usize, Vec<(String, AgentInstallation)>) {
        let count = jobs.len();
        if jobs.is_empty() {
            return (0, Vec::new());
        }
        let timeout_ms = self.state.config.timeout_ms;
        let concurrency = self.state.config.concurrency.max(1);
        let results = futures_util::stream::iter(jobs)
            .map(move |job| async move {
                let installation = probe_executable(
                    job.path.clone(),
                    job.real_path.clone(),
                    job.is_path_default,
                    job.source.clone(),
                    timeout_ms,
                )
                .await;
                (job, installation)
            })
            .buffer_unordered(concurrency)
            .collect::<Vec<_>>()
            .await;
        let issues: Vec<(String, AgentInstallation)> = results
            .iter()
            .filter(|(_, installation)| {
                !installation.runnable || installation.version.is_none()
            })
            .map(|(job, installation)| (job.agent_id.clone(), installation.clone()))
            .collect();
        self.record_results(results).await;
        (count, issues)
    }

    async fn run_cycle_locked(
        &self,
        jobs: Vec<ProbeJob>,
        started: std::time::Instant,
        force: bool,
        reused: usize,
        reused_keys: Vec<String>,
    ) -> AppResult<AgentProbeResult> {
        let (probed, issues) = self.run_jobs(jobs).await;
        let completed_at = now_iso();
        if force && !reused_keys.is_empty() {
            let completed_ms = now_millis() as u64;
            let raw = {
                let Ok(mut cache) = self.state.cache.lock() else {
                    return Err(crate::error::AppError::new(
                        "agent probe cache lock unavailable",
                        "INTERNAL",
                    ));
                };
                let mut changed = false;
                for key in &reused_keys {
                    if let Some(entry) = cache.entries.get_mut(key) {
                        if entry.runnable && entry.version.is_some() {
                            entry.checked_at = completed_at.clone();
                            entry.checked_at_ms = completed_ms;
                            changed = true;
                        }
                    }
                }
                if changed {
                    serde_json::to_string_pretty(&*cache).ok()
                } else {
                    None
                }
            };
            if let Some(raw) = raw {
                self.persist_file(&probe_cache_path(&self.state.home), &raw)
                    .await;
            }
        }
        for (agent_id, issue) in &issues {
            self.state.logger.log(
                "warn",
                "agents.probe.issue",
                json!({
                    "agentId": agent_id,
                    "path": issue.path,
                    "source": issue.source,
                    "errorKind": issue.error_kind,
                    "error": issue.error,
                    "version": issue.version,
                }),
                None,
            );
        }
        let (mut snapshot, remaining, _, _) = self.rebuild_snapshot(false).await?;
        snapshot.checked_at = completed_at;
        snapshot.refreshing = !remaining.is_empty();
        self.store_snapshot(snapshot.clone());
        self.emit_update(&snapshot);
        let available = snapshot.agents.iter().filter(|agent| agent.exists).count();
        let conflicts = snapshot
            .agents
            .iter()
            .filter(|agent| !agent.conflict_reasons.is_empty())
            .count();
        self.state.logger.log(
            "info",
            "agents.probe",
            json!({
                "agents": snapshot.agents.len(),
                "available": available,
                "conflicts": conflicts,
                "probed": probed,
                "reused": reused,
                "force": force,
                "fromCache": probed == 0,
                "refreshing": snapshot.refreshing,
                "durationMs": started.elapsed().as_millis(),
            }),
            None,
        );
        if !remaining.is_empty() && !self.state.running.load(Ordering::SeqCst) {
            self.spawn_background();
        }
        Ok(snapshot)
    }

    fn spawn_background(&self) {
        if self.state.running.swap(true, Ordering::SeqCst) {
            self.state.rerun.store(true, Ordering::SeqCst);
            return;
        }
        let service = self.clone();
        let action_id = current_action_id();
        let _ = spawn_with_action_id(action_id, async move {
            service.background_cycle().await;
        });
    }

    async fn background_cycle(&self) {
        loop {
            let started = std::time::Instant::now();
            let step: AppResult<bool> = {
                let _guard = self.state.refresh_lock.lock().await;
                async {
                    let (_, jobs, reused, reused_keys) =
                        self.rebuild_snapshot(false).await?;
                    if jobs.is_empty() {
                        return Ok(false);
                    }
                    let snapshot = self
                        .run_cycle_locked(jobs, started, false, reused, reused_keys)
                        .await?;
                    Ok(snapshot.refreshing)
                }
                .await
            };
            match step {
                Ok(true) => continue,
                Ok(false) => break,
                Err(error) => {
                    self.state
                        .logger
                        .log("error", "agents.probe", json!({}), Some(&error.message));
                    break;
                }
            }
        }
        self.state.running.store(false, Ordering::SeqCst);
        if self.state.rerun.swap(false, Ordering::SeqCst) {
            self.spawn_background();
        }
    }

    pub async fn probe(&self, force: bool) -> AppResult<AgentProbeResult> {
        if force {
            let started = std::time::Instant::now();
            let seen = self.state.forced_cycles.load(Ordering::SeqCst);
            let _guard = self.state.refresh_lock.lock().await;
            if self.state.forced_cycles.load(Ordering::SeqCst) > seen {
                let (mut snapshot, remaining, _, _) = self.rebuild_snapshot(false).await?;
                snapshot.refreshing = !remaining.is_empty();
                self.store_snapshot(snapshot.clone());
                return Ok(snapshot);
            }
            let (_, jobs, reused, reused_keys) = self.rebuild_snapshot(true).await?;
            let snapshot = self
                .run_cycle_locked(jobs, started, true, reused, reused_keys)
                .await?;
            self.state.forced_cycles.fetch_add(1, Ordering::SeqCst);
            return Ok(snapshot);
        }
        let (mut snapshot, jobs, _, _) = self.rebuild_snapshot(false).await?;
        snapshot.refreshing = !jobs.is_empty();
        self.store_snapshot(snapshot.clone());
        if !jobs.is_empty() {
            self.spawn_background();
        }
        Ok(snapshot)
    }

    pub async fn latest_versions(&self, force: bool) -> Vec<AgentLatestVersion> {
        if !force {
            if let Some(values) = self.cached_latest_fresh() {
                return values;
            }
        }
        let _guard = self.state.latest_lock.lock().await;
        if !force {
            if let Some(values) = self.cached_latest_fresh() {
                return values;
            }
        }
        let values = fetch_all_latest().await;
        let raw = {
            let file = LatestCacheFile {
                version: 1,
                fetched_at_ms: now_millis() as u64,
                values: values.clone(),
            };
            let raw = serde_json::to_string_pretty(&file).unwrap_or_default();
            if let Ok(mut slot) = self.state.latest.lock() {
                *slot = Some(file);
            }
            raw
        };
        if !raw.is_empty() {
            self.persist_file(&latest_cache_path(&self.state.home), &raw)
                .await;
        }
        values
    }

    fn cached_latest_fresh(&self) -> Option<Vec<AgentLatestVersion>> {
        let now = now_millis() as u64;
        let Ok(mut slot) = self.state.latest.lock() else {
            return None;
        };
        if slot.is_none() {
            *slot = std::fs::read_to_string(latest_cache_path(&self.state.home))
                .ok()
                .and_then(|raw| serde_json::from_str::<LatestCacheFile>(&raw).ok());
        }
        let file = slot.as_ref()?;
        (now.saturating_sub(file.fetched_at_ms) < LATEST_TTL_MS).then(|| file.values.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_home(label: &str) -> String {
        let path = std::env::temp_dir().join(format!(
            "skillpack-agent-probe-{label}-{}",
            crate::util::random_suffix()
        ));
        std::fs::create_dir_all(path.join(".skillpack").join("cache")).unwrap();
        path.to_string_lossy().to_string()
    }

    fn target(id: &str) -> TargetStatus {
        TargetStatus {
            id: id.to_string(),
            name: id.to_string(),
            skills_dir: format!("/tmp/{id}/skills"),
            path_source: "default".to_string(),
            env_var: None,
            known: true,
            exists: true,
            writable: true,
            skill_count: 0,
        }
    }

    fn candidate(path: &str, mtime: u64) -> Candidate {
        Candidate {
            path: PathBuf::from(path),
            real_path: None,
            source: "path".to_string(),
            is_path_default: true,
            cache_key: normalized_key(Path::new(path)),
            fingerprint: Some(FileFingerprint {
                size: 100,
                mtime_ns: mtime,
            }),
        }
    }

    fn entry(runnable: bool, checked_at_ms: u64) -> ProbeCacheEntry {
        ProbeCacheEntry {
            size: 100,
            mtime_ns: 50,
            version: if runnable {
                Some("1.2.3".to_string())
            } else {
                None
            },
            runnable,
            error_kind: if runnable {
                None
            } else {
                Some(AgentErrorKind::Timeout)
            },
            error: if runnable {
                None
            } else {
                Some("version check timed out".to_string())
            },
            checked_at: "2026-12-16T00:00:00.000Z".to_string(),
            checked_at_ms,
            failures: if runnable { 0 } else { 1 },
            next_retry_at_ms: None,
        }
    }

    fn cache_with(key: &str, item: ProbeCacheEntry) -> ProbeCacheFile {
        let mut file = ProbeCacheFile::default();
        file.entries.insert(key.to_string(), item);
        file
    }

    #[test]
    fn plan_uses_matching_cache_and_schedules_ttl_refresh() {
        let config = AgentProbeConfig {
            success_ttl_ms: 1_000,
            ..AgentProbeConfig::default()
        };
        let item = candidate("/bin/claude", 50);
        let key = item.cache_key.clone();
        let cache = cache_with(&key, entry(true, 10_000));
        let fresh = plan_target_with_candidates(
            &target("claude"),
            true,
            vec![item.clone()],
            &config,
            &cache,
            false,
            10_500,
        );
        assert_eq!(fresh.status.status, "installed");
        assert_eq!(fresh.status.current_version.as_deref(), Some("1.2.3"));
        assert_eq!(
            snapshot_checked_at(std::slice::from_ref(&fresh.status)),
            "2026-12-16T00:00:00.000Z"
        );
        assert!(fresh.jobs.is_empty());
        let expired = plan_target_with_candidates(
            &target("claude"),
            true,
            vec![item],
            &config,
            &cache,
            false,
            12_000,
        );
        assert_eq!(expired.jobs.len(), 1);
    }

    #[test]
    fn plan_marks_unprobed_candidates_as_checking() {
        let config = AgentProbeConfig::default();
        let cache = ProbeCacheFile::default();
        let checking = plan_target_with_candidates(
            &target("gemini"),
            true,
            vec![candidate("/bin/gemini", 50)],
            &config,
            &cache,
            false,
            1_000,
        );
        assert_eq!(checking.status.status, "checking");
        assert_eq!(checking.jobs.len(), 1);
        assert_eq!(checking.status.installations.len(), 1);
        assert!(!checking.status.installations[0].probed);
        let dir = plan_target_with_candidates(
            &target("agents"),
            false,
            Vec::new(),
            &config,
            &cache,
            false,
            1_000,
        );
        assert_eq!(dir.status.status, "directory");
        let dir_only = plan_target_with_candidates(
            &target("gemini"),
            true,
            Vec::new(),
            &config,
            &cache,
            false,
            1_000,
        );
        assert_eq!(dir_only.status.status, "directory-only");
    }

    #[test]
    fn plan_respects_failure_backoff_and_force() {
        let config = AgentProbeConfig::default();
        let item = candidate("/bin/pi", 50);
        let key = item.cache_key.clone();
        let mut failing = entry(false, 10_000);
        failing.next_retry_at_ms = Some(40_000);
        let cache = cache_with(&key, failing);
        let waiting = plan_target_with_candidates(
            &target("pi"),
            true,
            vec![item.clone()],
            &config,
            &cache,
            false,
            20_000,
        );
        assert!(waiting.jobs.is_empty());
        assert_eq!(waiting.status.status, "installed-broken");
        assert_eq!(waiting.status.cli_error_kind, Some(AgentErrorKind::Timeout));
        let due = plan_target_with_candidates(
            &target("pi"),
            true,
            vec![item.clone()],
            &config,
            &cache,
            false,
            40_000,
        );
        assert_eq!(due.jobs.len(), 1);
        let forced = plan_target_with_candidates(
            &target("pi"),
            true,
            vec![item],
            &config,
            &cache,
            true,
            20_000,
        );
        assert_eq!(forced.jobs.len(), 1);
    }

    #[test]
    fn forced_plan_reuses_successful_unchanged_fingerprint() {
        let config = AgentProbeConfig::default();
        let item = candidate("/bin/claude", 50);
        let cache = cache_with(&item.cache_key, entry(true, 10_000));
        let forced = plan_target_with_candidates(
            &target("claude"),
            true,
            vec![item.clone()],
            &config,
            &cache,
            true,
            20_000,
        );
        assert!(forced.jobs.is_empty());
        assert_eq!(forced.status.status, "installed");
        assert_eq!(forced.reused, 1);

        let mut changed = item;
        changed.fingerprint = Some(FileFingerprint {
            size: 100,
            mtime_ns: 60,
        });
        let fingerprint_changed = plan_target_with_candidates(
            &target("claude"),
            true,
            vec![changed],
            &config,
            &cache,
            true,
            20_000,
        );
        assert_eq!(fingerprint_changed.jobs.len(), 1);
        assert_eq!(fingerprint_changed.reused, 0);
    }

    #[test]
    fn forced_plan_retries_cached_failure() {
        let config = AgentProbeConfig::default();
        let item = candidate("/bin/pi", 50);
        let cache = cache_with(&item.cache_key, entry(false, 10_000));
        let forced = plan_target_with_candidates(
            &target("pi"),
            true,
            vec![item],
            &config,
            &cache,
            true,
            20_000,
        );
        assert_eq!(forced.jobs.len(), 1);
        assert_eq!(forced.reused, 0);
    }

    #[test]
    fn forced_plan_reprobes_runnable_entry_without_version() {
        let config = AgentProbeConfig::default();
        let item = candidate("/bin/codex", 50);
        let mut unparsed = entry(true, 10_000);
        unparsed.version = None;
        unparsed.error_kind = Some(AgentErrorKind::VersionUnparsed);
        unparsed.error = Some("could not parse version output".to_string());
        let cache = cache_with(&item.cache_key, unparsed);
        let forced = plan_target_with_candidates(
            &target("codex"),
            true,
            vec![item],
            &config,
            &cache,
            true,
            20_000,
        );
        assert_eq!(forced.jobs.len(), 1);
        assert_eq!(forced.reused, 0);
    }

    #[tokio::test]
    async fn run_cycle_stamps_checked_at_for_forced_reuse() {
        let home = temp_home("reuse-checked");
        let service = AgentProbeService::new(&home, Logger::new(&home));
        {
            let mut cache = service.state.cache.lock().unwrap();
            let mut old = entry(true, 10_000);
            old.checked_at = "2026-12-16T00:00:00.000Z".to_string();
            cache.entries.insert("/bin/reused".to_string(), old);
        }
        service.state.cache_loaded.store(true, Ordering::Release);
        let snapshot = service
            .run_cycle_locked(
                Vec::new(),
                std::time::Instant::now(),
                true,
                1,
                vec!["/bin/reused".to_string()],
            )
            .await
            .unwrap();
        let updated = service
            .state
            .cache
            .lock()
            .unwrap()
            .entries
            .get("/bin/reused")
            .cloned()
            .unwrap();
        assert_ne!(updated.checked_at, "2026-12-16T00:00:00.000Z");
        assert!(updated.checked_at_ms > 10_000);
        assert_eq!(updated.checked_at, snapshot.checked_at);
        let raw = std::fs::read_to_string(probe_cache_path(&home)).unwrap();
        assert!(raw.contains(&snapshot.checked_at));
    }

    #[tokio::test]
    async fn probe_issue_logs_agent_id_for_failed_candidate() {
        let home = temp_home("issue-agent-id");
        let logger = Logger::new(&home);
        let service = AgentProbeService::new(&home, logger.clone());
        let job = ProbeJob {
            cache_key: "claude:/missing".to_string(),
            fingerprint: None,
            path: PathBuf::from("/nonexistent/skillpack-missing-cli"),
            real_path: None,
            source: "path".to_string(),
            is_path_default: true,
            agent_id: "claude".to_string(),
        };
        service
            .run_cycle_locked(
                vec![job],
                std::time::Instant::now(),
                true,
                0,
                Vec::new(),
            )
            .await
            .unwrap();
        let raw = std::fs::read_to_string(&logger.file).unwrap();
        let issue = raw
            .lines()
            .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
            .find(|entry| entry["event"] == "agents.probe.issue")
            .expect("agents.probe.issue log entry");
        assert_eq!(issue["agentId"], "claude");
        assert_eq!(issue["source"], "path");
    }

    #[test]
    fn plan_builds_conflicts_only_from_probed_installations() {
        let config = AgentProbeConfig::default();
        let a = candidate("/bin/claude", 50);
        let mut b = candidate("/npm/claude", 50);
        b.is_path_default = false;
        let cache = cache_with(&a.cache_key, entry(true, 10_000));
        let mixed = plan_target_with_candidates(
            &target("claude"),
            true,
            vec![a.clone(), b.clone()],
            &config,
            &cache,
            false,
            10_000,
        );
        assert!(mixed.status.conflict_reasons.is_empty());
        assert_eq!(mixed.jobs.len(), 1);
        let mut other = entry(true, 10_000);
        other.version = Some("2.0.0".to_string());
        let mut full = cache.clone();
        full.entries.insert(b.cache_key.clone(), other);
        let both = plan_target_with_candidates(
            &target("claude"),
            true,
            vec![a, b],
            &config,
            &full,
            false,
            10_000,
        );
        assert!(both.jobs.is_empty());
        assert!(both
            .status
            .conflict_reasons
            .contains(&"version-mismatch".to_string()));
    }

    #[tokio::test]
    async fn corrupt_cache_file_is_ignored_and_recording_persists() {
        let home = temp_home("corrupt");
        std::fs::write(probe_cache_path(&home), "{not valid json").unwrap();
        let service = AgentProbeService::new(&home, Logger::new(&home));
        service.ensure_cache_loaded();
        assert!(service.state.cache.lock().unwrap().entries.is_empty());
        let config = AgentProbeConfig::default();
        let cache = service.state.cache.lock().unwrap().clone();
        let plan = plan_target_with_candidates(
            &target("gemini"),
            true,
            vec![candidate("/bin/gemini", 50)],
            &config,
            &cache,
            false,
            1_000,
        );
        assert_eq!(plan.jobs.len(), 1);
        assert_eq!(plan.status.status, "checking");

        let job = ProbeJob {
            cache_key: "/bin/fake".to_string(),
            fingerprint: Some(FileFingerprint {
                size: 10,
                mtime_ns: 20,
            }),
            path: PathBuf::from("/bin/fake"),
            real_path: None,
            source: "path".to_string(),
            is_path_default: true,
            agent_id: "claude".to_string(),
        };
        let installation = AgentInstallation {
            path: "/bin/fake".to_string(),
            real_path: None,
            version: Some("3.0.0".to_string()),
            runnable: true,
            source: "path".to_string(),
            is_path_default: true,
            error: None,
            probed: true,
            error_kind: None,
            checked_at: Some("2026-12-16T00:00:00.000Z".to_string()),
        };
        service.record_results(vec![(job, installation)]).await;
        let raw = std::fs::read_to_string(probe_cache_path(&home)).unwrap();
        let parsed: ProbeCacheFile = serde_json::from_str(&raw).unwrap();
        let saved = parsed.entries.get("/bin/fake").unwrap();
        assert_eq!(saved.version.as_deref(), Some("3.0.0"));
        assert_eq!(saved.failures, 0);
    }

    #[tokio::test]
    async fn latest_versions_reuses_fresh_disk_cache() {
        let home = temp_home("latest");
        std::fs::write(
            latest_cache_path(&home),
            serde_json::to_string(&json!({
                "version": 1,
                "fetchedAtMs": now_millis() as u64,
                "values": [{ "id": "claude", "latestVersion": "9.9.9", "source": "npm" }]
            }))
            .unwrap(),
        )
        .unwrap();
        let service = AgentProbeService::new(&home, Logger::new(&home));
        let values = service.latest_versions(false).await;
        assert_eq!(values.len(), 1);
        assert_eq!(values[0].latest_version.as_deref(), Some("9.9.9"));
    }

    #[test]
    fn corrupt_or_empty_latest_cache_is_ignored() {
        let home = temp_home("latest-corrupt");
        std::fs::write(latest_cache_path(&home), "{\"version\":1,\"values\":[").unwrap();
        let service = AgentProbeService::new(&home, Logger::new(&home));
        assert!(service.cached_latest_fresh().is_none());

        std::fs::write(latest_cache_path(&home), "").unwrap();
        let empty_service = AgentProbeService::new(&home, Logger::new(&home));
        assert!(empty_service.cached_latest_fresh().is_none());
    }
}
