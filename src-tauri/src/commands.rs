use crate::components_install::{
    component_status, install_package_components, preview_package_components,
    remove_package_components, InstallComponentsOptions,
};
use crate::config::{
    config_path, diff_target_paths, load_config, parse_config, reset_config, save_config,
    write_config,
};
use crate::consistency::{check_consistency, ConsistencyReport};
use crate::content::{
    check_content, content_would_block, requires_content_confirmation, ScanOptions,
};
use crate::doctor::run_doctor;
use crate::error::{AppError, AppResult};
use crate::favorites::{load_favorites, save_favorites, FavoriteSkill};
use crate::host_verify::verify_host_skill_cached;
use crate::install::{add_skill, inspect_skill, InstallOptions};
use crate::installed::list_installed_packages;
use crate::lockfile::{export_lock_path, read_lock, write_lock};
use crate::logger::{with_action_id, Logger};
use crate::native::native_labels;
use crate::operations::{
    list_installed, prune_unreferenced_source_cache, remove_skill, sync_skills, RemoveSkillOptions,
    SyncOptions, SyncSkillRequest,
};
use crate::process_lock::with_process_lock;
use crate::progress::InstallProgress;
use crate::registry_cache::{
    check_index_update, get_registry_status, invalidate_registry_cache,
    load_registry_translations_for, read_index_meta_for, read_registry_cache_for,
    refresh_registry, slim_registry_index,
};
use crate::updates::{update_package, UpdatePackageOptions};
use crate::registry_install::{install_from_registry, RegistryInstallOptions};
use crate::skill_content::read_skill_content;
use crate::skill_source::{
    open_skill_source, resolve_reveal_target, resolve_skill_file, resolve_skill_source,
};
use crate::target_scanner::{discover_skill_dirs, DiscoverOptions};
use crate::targets::{detect_targets, is_known_skills_dir};
use crate::types::{
    SkillFilePreview,
    AppInfo, AuditInstalledResult, InstalledOverview, InstalledSkill, RegistryIndex,
    RegistryTranslations, SkillpackConfig, TargetStatus,
};
use regex::Regex;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::future::Future;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tauri::{AppHandle, State};
use tauri_plugin_updater::UpdaterExt;
use tokio::fs;

pub struct AppState {
    pub home: String,
    pub real_home: String,
    pub home_override: bool,
    pub logger: Logger,
    pub version: String,
    pub install_cancels: Mutex<HashMap<String, Arc<AtomicBool>>>,
    pub agent_probe: crate::agent_probe::AgentProbeService,
}

impl AppState {
    pub fn new() -> Self {
        let real_home = crate::util::real_home_dir();
        let home_override = std::env::var("SKILLPACK_HOME")
            .ok()
            .filter(|value| !value.is_empty())
            .is_some();
        let home = if home_override {
            std::env::var("SKILLPACK_HOME").unwrap_or_else(|_| real_home.clone())
        } else {
            real_home.clone()
        };
        let logger = Logger::new(&home);
        let agent_probe = crate::agent_probe::AgentProbeService::new(&home, logger.clone());
        Self {
            home,
            real_home,
            home_override,
            logger,
            version: env!("CARGO_PKG_VERSION").to_string(),
            install_cancels: Mutex::new(HashMap::new()),
            agent_probe,
        }
    }
}

fn valid_action_id(raw: Option<String>) -> String {
    if let Some(value) = raw {
        let trimmed = value.trim();
        if !trimmed.is_empty()
            && trimmed.len() <= 40
            && trimmed
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-'))
        {
            return trimmed.to_string();
        }
    }
    format!("auto-{}", crate::util::random_suffix())
}

async fn logged<T, F>(
    state: &AppState,
    channel: &str,
    action_id: Option<String>,
    fut: F,
) -> AppResult<T>
where
    F: Future<Output = AppResult<T>>,
{
    let action_id = valid_action_id(action_id);
    let started = std::time::Instant::now();
    let result = with_action_id(action_id.clone(), fut).await;
    let elapsed_ms = started.elapsed().as_millis();
    if let Err(error) = &result {
        state.logger.log(
            "error",
            "ipc.error",
            json!({
                "actionId": action_id,
                "channel": channel,
                "durationMs": elapsed_ms,
                "code": error.code,
            }),
            Some(&error.message),
        );
    } else if elapsed_ms >= 200 {
        state.logger.log(
            "info",
            "ipc.slow",
            json!({
                "actionId": action_id,
                "channel": channel,
                "durationMs": elapsed_ms,
            }),
            None,
        );
    }
    result
}

async fn logged_interactive<T, F>(
    state: &AppState,
    channel: &str,
    action_id: Option<String>,
    fut: F,
) -> AppResult<T>
where
    F: Future<Output = AppResult<T>>,
{
    let action_id = valid_action_id(action_id);
    let started = std::time::Instant::now();
    let result = with_action_id(action_id.clone(), fut).await;
    if let Err(error) = &result {
        state.logger.log(
            "error",
            "ipc.error",
            json!({
                "actionId": action_id,
                "channel": channel,
                "durationMs": started.elapsed().as_millis(),
                "code": error.code,
            }),
            Some(&error.message),
        );
    }
    result
}

fn sanitize_registry_url(url: &Option<String>) -> Option<String> {
    let value = url.as_deref()?.trim();
    if value.is_empty() {
        return None;
    }
    match url::Url::parse(value) {
        Ok(mut parsed) => {
            let _ = parsed.set_username("");
            let _ = parsed.set_password(None);
            Some(parsed.to_string())
        }
        Err(_) => Some(value.to_string()),
    }
}

fn payload_value(payload: &Value) -> &Value {
    payload.get("payload").unwrap_or(payload)
}

fn require_str(value: &Value, key: &str) -> AppResult<String> {
    value
        .get(key)
        .and_then(|item| item.as_str())
        .map(|item| item.to_string())
        .ok_or_else(|| AppError::config(format!("{key} is required")))
}

fn optional_bool(value: &Value, key: &str) -> Option<bool> {
    value.get(key).and_then(|item| item.as_bool())
}

fn require_bool(value: &Value, key: &str) -> AppResult<bool> {
    value
        .get(key)
        .and_then(|item| item.as_bool())
        .ok_or_else(|| AppError::config(format!("{key} is required")))
}

static TARGET_ID_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[a-z0-9-]{1,64}$").unwrap());
static SKILL_NAME_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$").unwrap());
static LOG_EVENT_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[a-z0-9._-]{1,64}$").unwrap());

fn validate_path(value: &str, key: &str) -> AppResult<String> {
    if value.is_empty() || value.len() > 4096 {
        return Err(AppError::config(format!("{key} is invalid")));
    }
    Ok(value.to_string())
}

fn parse_target_ids(value: &Value, key: &str, required: bool) -> AppResult<Vec<String>> {
    let Some(items) = value.get(key).and_then(|item| item.as_array()) else {
        if required {
            return Err(AppError::config(format!("{key} is required")));
        }
        return Ok(Vec::new());
    };
    if required && items.is_empty() {
        return Err(AppError::config(format!("{key} is required")));
    }
    let mut result = Vec::new();
    for item in items {
        let Some(text) = item.as_str() else {
            return Err(AppError::config(format!("{key} is invalid")));
        };
        if !TARGET_ID_RE.is_match(text) {
            return Err(AppError::config(format!("{key} is invalid")));
        }
        result.push(text.to_string());
    }
    Ok(result)
}

fn validate_skill_name(value: &str) -> AppResult<String> {
    if !SKILL_NAME_RE.is_match(value) {
        return Err(AppError::config("skill name is invalid"));
    }
    Ok(value.to_string())
}

#[tauri::command]
pub async fn targets_detect(state: State<'_, AppState>, action_id: Option<String>) -> AppResult<Vec<TargetStatus>> {
    logged(&state, "targets:detect", action_id, async {
        detect_targets(&state.home, None).await
    })
    .await
}

#[tauri::command]
pub async fn agents_probe(
    state: State<'_, AppState>,
    payload: Option<Value>,
    action_id: Option<String>,
) -> AppResult<crate::agents::AgentProbeResult> {
    logged(&state, "agents:probe", action_id, async {
        let force = payload
            .as_ref()
            .and_then(|value| payload_value(value).get("force"))
            .and_then(Value::as_bool)
            .unwrap_or(false);
        state.agent_probe.probe(force).await
    })
    .await
}

#[tauri::command]
pub async fn agents_latest_versions(
    state: State<'_, AppState>,
    payload: Value,
    action_id: Option<String>,
) -> AppResult<Vec<crate::agents::AgentLatestVersion>> {
    logged(&state, "agents:latestVersions", action_id, async {
        let body = payload_value(&payload);
        let force = optional_bool(body, "force").unwrap_or(false);
        let result = state.agent_probe.latest_versions(force).await;
        let with_version = result
            .iter()
            .filter(|item| item.latest_version.is_some())
            .count();
        state.logger.log(
            "info",
            "agents.latestVersions",
            json!({
                "count": result.len(),
                "withVersion": with_version,
                "force": force,
            }),
            None,
        );
        Ok(result)
    })
    .await
}

#[tauri::command]
pub async fn targets_discover(
    state: State<'_, AppState>,
    payload: Value,
    action_id: Option<String>,
) -> AppResult<crate::types::DiscoveryResult> {
    logged(&state, "targets:discover", action_id, async {
        let body = payload_value(&payload);
        let include_home = optional_bool(body, "includeHome").unwrap_or(false);
        let folder = body
            .get("folder")
            .and_then(|value| value.as_str())
            .map(|value| validate_path(value, "folder"))
            .transpose()?;
        let mut roots: Vec<String> = Vec::new();
        if include_home {
            roots.push(state.home.clone());
        }
        if let Some(folder) = folder {
            let resolved = std::path::absolute(&folder)
                .unwrap_or_else(|_| std::path::PathBuf::from(&folder))
                .to_string_lossy()
                .to_string();
            let info = fs::metadata(&resolved)
                .await
                .map_err(|_| AppError::config("search folder is not a directory"))?;
            if !info.is_dir() {
                return Err(AppError::config("search folder is not a directory"));
            }
            roots.push(resolved);
        }
        if roots.is_empty() {
            return Err(AppError::config("select at least one search root"));
        }
        let mut unique = Vec::new();
        for root in roots {
            if !unique.contains(&root) {
                unique.push(root);
            }
        }
        let config = load_config(&state.home).await?;
        let result = discover_skill_dirs(DiscoverOptions {
            home: state.home.clone(),
            roots: unique.clone(),
            config,
            max_depth: None,
            max_dirs: None,
            timeout_ms: None,
        })
        .await?;
        state.logger.log(
            "info",
            "targets.discover",
            json!({
                "roots": unique.len(),
                "candidates": result.candidates.len(),
                "truncated": result.truncated,
            }),
            None,
        );
        Ok(result)
    })
    .await
}

#[tauri::command]
pub async fn skills_list(state: State<'_, AppState>, action_id: Option<String>) -> AppResult<Vec<InstalledSkill>> {
    logged(&state, "skills:list", action_id, async {
        list_installed(&state.home).await
    })
    .await
}

#[tauri::command]
pub async fn skills_list_packages(state: State<'_, AppState>, action_id: Option<String>) -> AppResult<InstalledOverview> {
    logged(&state, "skills:listPackages", action_id, async {
        let config = load_config(&state.home).await?;
        let cache = read_registry_cache_for(&state.home, &config).await?;
        match cache.index.as_deref() {
            Some(index) => list_installed_packages(&state.home, &index.entries).await,
            None => list_installed_packages(&state.home, &[]).await,
        }
    })
    .await
}

#[tauri::command]
pub async fn skills_update(
    app: AppHandle,
    state: State<'_, AppState>,
    payload: Value,
    action_id: Option<String>,
) -> AppResult<crate::types::UpdatePackageResult> {
    logged(&state, "skills:update", action_id, async {
        let started = std::time::Instant::now();
        let body = payload_value(&payload);
        let package_id = require_str(body, "packageId")?;
        if package_id.is_empty() || package_id.len() > 256 {
            return Err(AppError::config("packageId is invalid"));
        }
        let job_id = body
            .get("jobId")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        let confirm_risks = optional_bool(body, "confirmRisks").unwrap_or(false);
        let confirm_content = optional_bool(body, "confirmContent").unwrap_or(false);
        let cancel = if job_id.is_empty() {
            None
        } else {
            let flag = Arc::new(AtomicBool::new(false));
            if let Ok(mut cancels) = state.install_cancels.lock() {
                cancels.insert(job_id.clone(), flag.clone());
            }
            Some(flag)
        };
        let progress = InstallProgress::new(
            Some(app.clone()),
            job_id.clone(),
            cancel,
            Some(state.logger.clone()),
        );
        let result = update_package(UpdatePackageOptions {
            home: state.home.clone(),
            package_id: package_id.clone(),
            confirm_risks,
            confirm_content,
            archive_path: None,
            progress: Some(progress),
        })
        .await;
        if !job_id.is_empty() {
            if let Ok(mut cancels) = state.install_cancels.lock() {
                cancels.remove(&job_id);
            }
        }
        let result = result?;
        state.logger.log(
            if result.ok { "info" } else { "warn" },
            "skills.update",
            json!({
                "jobId": job_id,
                "packageId": package_id,
                "updated": result.updated,
                "skipped": result.skipped,
                "failed": result.failed,
                "warnings": result.warnings.len(),
                "cacheCleaned": result.cache_cleaned.len(),
                "acquiredBy": result.acquired_by,
                "durationMs": started.elapsed().as_millis(),
            }),
            None,
        );
        Ok(result)
    })
    .await
}

#[tauri::command]
pub async fn skills_inspect(state: State<'_, AppState>, payload: Value, action_id: Option<String>) -> AppResult<Value> {
    logged(&state, "skills:inspect", action_id, async {
        let body = payload_value(&payload);
        let source_path = match body {
            Value::String(path) => validate_path(path, "sourcePath")?,
            _ => validate_path(&require_str(body, "sourcePath")?, "sourcePath")?,
        };
        let source = inspect_skill(&source_path).await?;
        state.logger.log(
            "info",
            "skills.inspect",
            json!({ "name": source.name, "hash": source.hash.get(..12).unwrap_or(&source.hash) }),
            None,
        );
        serde_json::to_value(source).map_err(|error| error.into())
    })
    .await
}

fn previous_entry_for(
    lock: Option<&crate::types::LockFile>,
    skill_name: &str,
    skill_hash: &str,
    source_path: &str,
) -> Option<crate::types::LockEntry> {
    let lock = lock?;
    let key = crate::install::resolve_lock_key(lock, skill_name, skill_hash, source_path);
    lock.skills.get(&key).cloned()
}

#[tauri::command]
pub async fn skills_add(state: State<'_, AppState>, payload: Value, action_id: Option<String>) -> AppResult<Value> {
    logged(&state, "skills:add", action_id, async {
        let body = payload_value(&payload);
        let source_path = validate_path(&require_str(body, "sourcePath")?, "sourcePath")?;
        let target_ids = parse_target_ids(body, "targetIds", true)?;
        let force = optional_bool(body, "force").unwrap_or(false);
        let dry_run = optional_bool(body, "dryRun").unwrap_or(false);
        let confirm_content = optional_bool(body, "confirmContent");
        let config = load_config(&state.home).await?;
        let content = check_content(&source_path, &ScanOptions::default()).await?;
        if content_would_block(Some(&content), &config.content.fail_on) {
            return Err(AppError::content_blocked(
                "content check blocked the installation",
            ));
        }
        if requires_content_confirmation(Some(&content)) && confirm_content != Some(true) {
            return Err(AppError::conflict("content confirmation required"));
        }
        let inspected = inspect_skill(&source_path).await?;
        let previous = read_lock(&state.home).await.ok();
        let previous_entry = previous_entry_for(
            previous.as_ref(),
            &inspected.name,
            &inspected.hash,
            &source_path,
        );
        let replaced = previous_entry
            .as_ref()
            .map(|entry| entry.hash != inspected.hash)
            .unwrap_or(false);
        let results = add_skill(InstallOptions {
            home: state.home.clone(),
            source_path: source_path.clone(),
            source: None,
            target_ids: target_ids.clone(),
            force,
            dry_run,
            link: false,
            content: Some(content),
        })
        .await?;
        let ok_count = results.iter().filter(|item| item.ok).count();
        let failed: Vec<Value> = results
            .iter()
            .filter(|item| !item.ok)
            .map(|item| json!({ "targetId": item.target_id, "message": item.message }))
            .collect();
        let effective_targets: Vec<String> = results
            .iter()
            .map(|item| item.target_id.clone())
            .collect();
        let dropped_targets: Vec<String> = if replaced {
            previous_entry
                .as_ref()
                .map(|entry| {
                    entry
                        .targets
                        .iter()
                        .filter(|target_id| {
                            !results
                                .iter()
                                .any(|result| result.target_id == **target_id && result.ok)
                        })
                        .cloned()
                        .collect()
                })
                .unwrap_or_default()
        } else {
            Vec::new()
        };
        state.logger.log(
            "info",
            "skills.add",
            json!({
                "source": source_path,
                "targets": target_ids,
                "mode": if replaced { "replace" } else { "install" },
                "effectiveTargets": effective_targets,
                "droppedTargets": dropped_targets,
                "ok": ok_count,
                "failed": failed,
            }),
            None,
        );
        serde_json::to_value(results).map_err(|error| error.into())
    })
    .await
}

#[tauri::command]
pub async fn skills_remove(
    state: State<'_, AppState>,
    payload: Value,
    action_id: Option<String>,
) -> AppResult<crate::types::RemoveSkillResult> {
    logged(&state, "skills:remove", action_id, async {
        let body = payload_value(&payload);
        let name = validate_skill_name(&require_str(body, "name")?)?;
        let target_ids = parse_target_ids(body, "targetIds", true)?;
        let yes = optional_bool(body, "yes").unwrap_or(false);
        let result = remove_skill(RemoveSkillOptions {
            home: state.home.clone(),
            name: name.clone(),
            target_ids: target_ids.clone(),
            yes,
        })
        .await?;
        let failed: Vec<Value> = result
            .targets
            .iter()
            .filter(|item| !item.ok)
            .map(|item| {
                json!({
                    "targetId": item.target_id,
                    "path": item.path,
                    "message": item.message,
                })
            })
            .collect();
        state.logger.log(
            if result.ok { "info" } else { "warn" },
            "skills.remove",
            json!({
                "name": name,
                "targets": target_ids,
                "ok": result.ok,
                "lockRemoved": result.lock_removed,
                "removed": result.targets.iter().filter(|item| item.ok).count(),
                "failed": failed,
                "warnings": result.warnings,
                "cacheCleaned": result.cache_cleaned,
            }),
            None,
        );
        Ok(result)
    })
    .await
}

#[tauri::command]
pub async fn skills_sync(state: State<'_, AppState>, payload: Value, action_id: Option<String>) -> AppResult<Value> {
    logged(&state, "skills:sync", action_id, async {
        let body = payload_value(&payload);
        let target_ids = if body.get("targetIds").is_some() {
            Some(parse_target_ids(body, "targetIds", true)?)
        } else {
            None
        };
        let skills = match body.get("skills").and_then(|value| value.as_array()) {
            Some(items) => {
                let mut parsed = Vec::new();
                for item in items {
                    let name = validate_skill_name(&require_str(item, "name")?)?;
                    let targets = parse_target_ids(item, "targetIds", true)?;
                    parsed.push(SyncSkillRequest {
                        name,
                        target_ids: targets,
                    });
                }
                Some(parsed)
            }
            None => None,
        };
        if target_ids
            .as_ref()
            .map(|items| items.is_empty())
            .unwrap_or(true)
            && skills
                .as_ref()
                .map(|items| items.is_empty())
                .unwrap_or(true)
        {
            return Err(AppError::config("targetIds or skills is required"));
        }
        let check = optional_bool(body, "check").unwrap_or(false);
        let started = std::time::Instant::now();
        let results = sync_skills(SyncOptions {
            home: state.home.clone(),
            target_ids: target_ids.clone(),
            skills: skills.clone(),
            check,
        })
        .await?;
        let ok_count = results.iter().filter(|item| item.ok).count();
        let failed: Vec<Value> = results
            .iter()
            .filter(|item| !item.ok)
            .map(|item| {
                json!({
                    "name": item.name,
                    "targetId": item.target_id,
                    "message": item.message,
                })
            })
            .collect();
        let mut skill_names: Vec<String> = results.iter().map(|item| item.name.clone()).collect();
        skill_names.sort();
        skill_names.dedup();
        let mut result_targets: Vec<String> = results
            .iter()
            .map(|item| item.target_id.clone())
            .collect();
        result_targets.sort();
        result_targets.dedup();
        let drift_overwritten = results
            .iter()
            .filter(|item| item.ok && item.drift && !check)
            .count();
        state.logger.log(
            "info",
            "skills.sync",
            json!({
                "skills": skills
                    .as_ref()
                    .map(|items| items.len())
                    .unwrap_or_else(|| skill_names.len()),
                "skillNames": skill_names,
                "targets": result_targets.len(),
                "targetIds": result_targets,
                "check": check,
                "ok": ok_count,
                "driftOverwritten": drift_overwritten,
                "failed": failed,
                "durationMs": started.elapsed().as_millis(),
            }),
            None,
        );
        serde_json::to_value(results).map_err(|error| error.into())
    })
    .await
}

#[tauri::command]
pub async fn skills_audit(state: State<'_, AppState>, payload: Value, action_id: Option<String>) -> AppResult<Value> {
    logged(&state, "skills:audit", action_id, async {
        let body = payload_value(&payload);
        let source_path = match body {
            Value::String(path) => validate_path(path, "sourcePath")?,
            _ => validate_path(&require_str(body, "sourcePath")?, "sourcePath")?,
        };
        let content = check_content(&source_path, &ScanOptions::default()).await?;
        state.logger.log(
            "info",
            "skills.audit",
            json!({
                "contentLevel": content.level,
                "review": content.summary.review,
                "notice": content.summary.notice,
                "info": content.summary.info,
            }),
            None,
        );
        serde_json::to_value(content).map_err(|error| error.into())
    })
    .await
}

#[tauri::command]
pub async fn skills_audit_installed(
    state: State<'_, AppState>,
    payload: Value,
    action_id: Option<String>,
) -> AppResult<AuditInstalledResult> {
    logged(&state, "skills:auditInstalled", action_id, async {
        let body = payload_value(&payload);
        let name = validate_skill_name(&require_str(body, "name")?)?;
        let Some((source_dir, kind)) = resolve_skill_source(&state.home, &name).await? else {
            state.logger.log(
                "warn",
                "content.checked",
                json!({ "name": name, "error": "source unavailable" }),
                None,
            );
            return Ok(AuditInstalledResult {
                name,
                source_path_used: String::new(),
                kind: "source".to_string(),
                content: None,
                error: Some("source unavailable; refresh the store or reinstall".to_string()),
            });
        };
        match check_content(&source_dir, &ScanOptions::default()).await {
            Ok(content) => {
                let persist = async {
                    let home = state.home.clone();
                    let lock_home = home.clone();
                    let name = name.clone();
                    let content = content.clone();
                    with_process_lock(&home, None, || async move {
                        let mut lock = read_lock(&lock_home).await?;
                        if let Some(entry) = lock.skills.get_mut(&name) {
                            entry.content = Some(content);
                            write_lock(&lock_home, &lock).await?;
                        }
                        Ok(())
                    })
                    .await
                };
                if let Err(error) = persist.await {
                    state.logger.log(
                        "warn",
                        "content.persist",
                        json!({ "name": name }),
                        Some(&error.message),
                    );
                }
                state.logger.log(
                    "info",
                    "content.checked",
                    json!({
                        "name": name,
                        "kind": kind,
                        "contentLevel": content.level,
                        "review": content.summary.review,
                        "notice": content.summary.notice,
                        "info": content.summary.info,
                    }),
                    None,
                );
                Ok(AuditInstalledResult {
                    name,
                    source_path_used: source_dir,
                    kind,
                    content: Some(content),
                    error: None,
                })
            }
            Err(error) => {
                state.logger.log(
                    "warn",
                    "content.checked",
                    json!({ "name": name, "kind": kind }),
                    Some(&error.message),
                );
                Ok(AuditInstalledResult {
                    name,
                    source_path_used: source_dir,
                    kind,
                    content: None,
                    error: Some(error.message),
                })
            }
        }
    })
    .await
}

#[tauri::command]
pub async fn skills_open_source(state: State<'_, AppState>, payload: Value, action_id: Option<String>) -> AppResult<()> {
    logged(&state, "skills:openSource", action_id, async {
        let body = payload_value(&payload);
        let name = validate_skill_name(&require_str(body, "name")?)?;
        let dir = open_skill_source(&state.home, &name).await?;
        open_path_os(&dir)?;
        state
            .logger
            .log("info", "skills.openSource", json!({ "name": name }), None);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn skills_reveal_file(state: State<'_, AppState>, payload: Value, action_id: Option<String>) -> AppResult<()> {
    logged(&state, "skills:revealFile", action_id, async {
        let body = payload_value(&payload);
        let name = validate_skill_name(&require_str(body, "name")?)?;
        let file = require_str(body, "file")?;
        if file.is_empty() || file.len() > 4096 {
            return Err(AppError::config("file is invalid"));
        }
        let target = resolve_reveal_target(&state.home, &name, &file).await?;
        reveal_in_folder_os(&target)?;
        state.logger.log(
            "info",
            "skills.revealFile",
            json!({ "name": name, "file": file }),
            None,
        );
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn skills_read_file(
    state: State<'_, AppState>,
    payload: Value,
    action_id: Option<String>,
) -> AppResult<SkillFilePreview> {
    logged(&state, "skills:readFile", action_id, async {
        let body = payload_value(&payload);
        let name = validate_skill_name(&require_str(body, "name")?)?;
        let file = require_str(body, "file")?;
        if file.is_empty() || file.len() > 4096 {
            return Err(AppError::config("file is invalid"));
        }
        let target = resolve_skill_file(&state.home, &name, &file).await?;
        let info = tokio::fs::metadata(&target)
            .await
            .map_err(|_| AppError::environment("file not found"))?;
        if info.len() > 256 * 1024 {
            let bytes = tokio::fs::read(&target)
                .await
                .map_err(|_| AppError::environment("file not found"))?;
            let preview: Vec<u8> = bytes.into_iter().take(256 * 1024).collect();
            if preview.contains(&0) {
                return Err(AppError::environment("binary file cannot be previewed"));
            }
            return Ok(SkillFilePreview {
                text: String::from_utf8_lossy(&preview).to_string(),
                truncated: true,
                size: info.len(),
            });
        }
        let bytes = tokio::fs::read(&target)
            .await
            .map_err(|_| AppError::environment("file not found"))?;
        if bytes.contains(&0) {
            return Err(AppError::environment("binary file cannot be previewed"));
        }
        let result = SkillFilePreview {
            text: String::from_utf8_lossy(&bytes).to_string(),
            truncated: false,
            size: info.len(),
        };
        state.logger.log(
            "info",
            "skills.readFile",
            json!({ "name": name, "file": file }),
            None,
        );
        Ok(result)
    })
    .await
}

#[tauri::command]
pub async fn skills_verify(state: State<'_, AppState>, payload: Value, action_id: Option<String>) -> AppResult<Value> {
    logged(&state, "skills:verify", action_id, async {
        let body = payload_value(&payload);
        let target_id = require_str(body, "targetId")?;
        let skill_name = require_str(body, "skillName")?;
        if target_id.is_empty() || target_id.len() > 64 {
            return Err(AppError::config("targetId is invalid"));
        }
        if skill_name.is_empty() || skill_name.len() > 128 {
            return Err(AppError::config("skillName is invalid"));
        }
        let started = std::time::Instant::now();
        let (result, cached) = verify_host_skill_cached(&target_id, &skill_name).await;
        state.logger.log(
            "info",
            "skills.verify",
            json!({
                "targetId": target_id,
                "skillName": skill_name,
                "status": result.status,
                "visibleCount": result.visible_count,
                "cached": cached,
                "durationMs": started.elapsed().as_millis(),
            }),
            None,
        );
        serde_json::to_value(result).map_err(|error| error.into())
    })
    .await
}

#[tauri::command]
pub async fn system_copy_text(
    app: AppHandle,
    state: State<'_, AppState>,
    payload: Value,
    action_id: Option<String>,
) -> AppResult<()> {
    logged(&state, "system:copyText", action_id, async {
        let body = payload_value(&payload);
        let text = require_str(body, "text")?;
        if text.len() > 1_048_576 {
            return Err(AppError::config("text is too large"));
        }
        #[cfg(windows)]
        {
            let _ = &app;
            tokio::task::spawn_blocking(move || write_clipboard_text(&text))
                .await
                .map_err(|error| AppError::environment(error.to_string()))??;
        }
        #[cfg(not(windows))]
        {
            use tauri_plugin_clipboard_manager::ClipboardExt;
            app.clipboard()
                .write_text(text)
                .map_err(|error| AppError::environment(error.to_string()))?;
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn system_app_info(state: State<'_, AppState>, action_id: Option<String>) -> AppResult<AppInfo> {
    logged(&state, "system:appInfo", action_id, async {
        Ok(AppInfo {
            version: state.version.clone(),
            runtime: "Tauri v2".to_string(),
            webview: "WebView2".to_string(),
            license: "MIT".to_string(),
            data_dir: Path::new(&state.home)
                .join(".skillpack")
                .to_string_lossy()
                .to_string(),
            config_path: config_path(&state.home),
            lock_path: export_lock_path(&state.home),
            log_path: state.logger.file.clone(),
            log_dir: state.logger.dir.clone(),
            home: state.home.clone(),
            real_home: state.real_home.clone(),
            home_override: state.home_override,
        })
    })
    .await
}

const UPDATE_CHECK_TIMEOUT: Duration = Duration::from_secs(15);
const UPDATE_DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(600);

#[tauri::command]
pub async fn app_update_check(
    app: AppHandle,
    state: State<'_, AppState>,
    action_id: Option<String>,
) -> AppResult<Value> {
    logged(&state, "app:updateCheck", action_id, async {
        let updater = app
            .updater_builder()
            .timeout(UPDATE_CHECK_TIMEOUT)
            .build()
            .map_err(|error| AppError::environment(error.to_string()))?;
        let update = updater
            .check()
            .await
            .map_err(|error| AppError::environment(error.to_string()))?;
        let current_version = state.version.clone();
        let (available, version, notes, date) = match update {
            Some(update) => {
                let date = update
                    .raw_json
                    .get("pub_date")
                    .and_then(Value::as_str)
                    .map(str::to_string)
                    .or_else(|| update.date.map(|value| value.to_string()));
                (
                    true,
                    Some(update.version),
                    update.body,
                    date,
                )
            }
            None => (false, None, None, None),
        };
        state.logger.log(
            "info",
            "app.update.check",
            json!({
                "available": available,
                "version": version,
                "currentVersion": current_version,
            }),
            None,
        );
        Ok(json!({
            "currentVersion": current_version,
            "available": available,
            "version": version,
            "notes": notes,
            "date": date,
        }))
    })
    .await
}

#[tauri::command]
pub async fn app_update_install(
    app: AppHandle,
    state: State<'_, AppState>,
    action_id: Option<String>,
) -> AppResult<Value> {
    logged(&state, "app:updateInstall", action_id, async {
        let updater = app
            .updater_builder()
            .timeout(UPDATE_CHECK_TIMEOUT)
            .build()
            .map_err(|error| AppError::environment(error.to_string()))?;
        let mut update = updater
            .check()
            .await
            .map_err(|error| AppError::environment(error.to_string()))?
            .ok_or_else(|| AppError::conflict("no update available"))?;
        update.timeout = Some(UPDATE_DOWNLOAD_TIMEOUT);
        let version = update.version.clone();
        state.logger.log(
            "info",
            "app.update.install",
            json!({ "version": version, "currentVersion": update.current_version }),
            None,
        );
        update
            .download_and_install(|_chunk, _total| {}, || {})
            .await
            .map_err(|error| AppError::environment(error.to_string()))?;
        state.logger.log(
            "info",
            "app.update.installed",
            json!({ "version": version }),
            None,
        );
        #[cfg(target_os = "windows")]
        {
            Ok(json!({ "installed": true, "version": version }))
        }
        #[cfg(not(target_os = "windows"))]
        {
            app.restart();
        }
    })
    .await
}

#[tauri::command]
pub async fn system_open_log_folder(state: State<'_, AppState>, action_id: Option<String>) -> AppResult<()> {
    logged(&state, "system:openLogFolder", action_id, async {
        fs::create_dir_all(&state.logger.dir).await?;
        state
            .logger
            .log("info", "system.openLogFolder", json!({}), None);
        open_path_os(&state.logger.dir)
    })
    .await
}

#[tauri::command]
pub async fn system_log_renderer(state: State<'_, AppState>, payload: Value, action_id: Option<String>) -> AppResult<()> {
    logged(&state, "system:logRenderer", action_id, async {
        let body = payload_value(&payload);
        let level = require_str(body, "level")?;
        if !["info", "warn", "error"].contains(&level.as_str()) {
            return Err(AppError::config("level is invalid"));
        }
        let event = require_str(body, "event")?;
        if !LOG_EVENT_RE.is_match(&event) {
            return Err(AppError::config("event is invalid"));
        }
        let data = body.get("data").cloned().unwrap_or_else(|| json!({}));
        state
            .logger
            .log(&level, &format!("renderer.{event}"), data, None);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn system_open_data_folder(state: State<'_, AppState>, action_id: Option<String>) -> AppResult<()> {
    logged(&state, "system:openDataFolder", action_id, async {
        let dir = Path::new(&state.home).join(".skillpack");
        fs::create_dir_all(&dir).await?;
        state
            .logger
            .log("info", "system.openDataFolder", json!({}), None);
        open_path_os(&dir.to_string_lossy())
    })
    .await
}

#[tauri::command]
pub async fn system_doctor(state: State<'_, AppState>, action_id: Option<String>) -> AppResult<Value> {
    logged(&state, "system:doctor", action_id, async {
        serde_json::to_value(run_doctor(&state.home).await).map_err(|error| error.into())
    })
    .await
}

fn is_allowed_external_url(raw: &str) -> bool {
    let Ok(url) = url::Url::parse(raw) else {
        return false;
    };
    if url.scheme() != "https" {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    if host == "github.com" {
        return url.path().len() > 1;
    }
    matches!(host, "skills.sh" | "skillsmp.com" | "claude-plugins.dev")
}

#[tauri::command]
pub async fn system_open_external(state: State<'_, AppState>, payload: Value, action_id: Option<String>) -> AppResult<()> {
    logged(&state, "system:openExternal", action_id, async {
        let body = payload_value(&payload);
        let url = body
            .as_str()
            .map(|value| value.to_string())
            .or_else(|| {
                body.get("url")
                    .and_then(|value| value.as_str())
                    .map(|value| value.to_string())
            })
            .ok_or_else(|| AppError::config("external URL is not allowed"))?;
        if !is_allowed_external_url(&url) {
            return Err(AppError::config("external URL is not allowed"));
        }
        let host = url::Url::parse(&url)
            .ok()
            .and_then(|parsed| parsed.host_str().map(|value| value.to_string()))
            .unwrap_or_default();
        state
            .logger
            .log("info", "system.openExternal", json!({ "host": host }), None);
        open_external_os(&url)
    })
    .await
}

fn file_path_value(path: tauri_plugin_dialog::FilePath) -> Option<String> {
    match path {
        tauri_plugin_dialog::FilePath::Path(path) => Some(path.to_string_lossy().to_string()),
        tauri_plugin_dialog::FilePath::Url(url) => Some(url.to_string()),
    }
}

#[tauri::command]
pub async fn dialog_pick_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    action_id: Option<String>,
) -> AppResult<Option<String>> {
    logged_interactive(&state, "dialog:pickFolder", action_id, async {
        use tauri_plugin_dialog::DialogExt;
        let config = load_config(&state.home).await?;
        let labels = native_labels(&config.language);
        let picked = app
            .dialog()
            .file()
            .set_title(labels.pick_folder_title)
            .blocking_pick_folder();
        let picked = picked.and_then(file_path_value);
        state.logger.log(
            "info",
            "dialog.pickFolder",
            json!({ "picked": picked.is_some() }),
            None,
        );
        Ok(picked)
    })
    .await
}

#[tauri::command]
pub async fn shell_open_path(state: State<'_, AppState>, payload: Value, action_id: Option<String>) -> AppResult<()> {
    logged(&state, "shell:openPath", action_id, async {
        let body = payload_value(&payload);
        let path = match body {
            Value::String(path) => path.clone(),
            _ => require_str(body, "path")?,
        };
        let path = validate_path(&path, "path")?;
        let config = load_config(&state.home).await?;
        let statuses = detect_targets(&state.home, Some(&config)).await?;
        if !is_known_skills_dir(&path, &statuses) {
            return Err(AppError::config("path is not a known skills directory"));
        }
        open_path_os(&path)
    })
    .await
}

#[tauri::command]
pub async fn favorites_get(state: State<'_, AppState>, action_id: Option<String>) -> AppResult<Vec<FavoriteSkill>> {
    logged(&state, "favorites:get", action_id, async {
        load_favorites(&state.home).await
    })
    .await
}

#[tauri::command]
pub async fn favorites_set(
    state: State<'_, AppState>,
    payload: Value,
    action_id: Option<String>,
) -> AppResult<Vec<FavoriteSkill>> {
    logged(&state, "favorites:set", action_id, async {
        let body = payload_value(&payload);
        let raw = body
            .get("items")
            .cloned()
            .unwrap_or(Value::Array(Vec::new()));
        let items: Vec<FavoriteSkill> = serde_json::from_value(raw)
            .map_err(|error| AppError::config(format!("favorites are invalid: {error}")))?;
        let saved = save_favorites(&state.home, items).await?;
        state.logger.log(
            "info",
            "favorites.set",
            json!({ "count": saved.len() }),
            None,
        );
        Ok(saved)
    })
    .await
}

#[tauri::command]
pub async fn config_get(state: State<'_, AppState>, action_id: Option<String>) -> AppResult<SkillpackConfig> {
    logged(&state, "config:get", action_id, async {
        load_config(&state.home).await
    })
    .await
}

#[tauri::command]
pub async fn config_set(
    app: AppHandle,
    state: State<'_, AppState>,
    payload: Value,
    action_id: Option<String>,
) -> AppResult<SkillpackConfig> {
    logged(&state, "config:set", action_id, async {
        let body = payload_value(&payload);
        let config = save_config(&state.home, body.clone()).await?;
        let _ = crate::menu::install_menu(&app, &config.language);
        if let Err(error) =
            crate::window_behavior::sync_tray(&app, &config.close_behavior, &config.language)
        {
            state.logger.log(
                "error",
                "tray.sync",
                json!({}),
                Some(&error.message),
            );
        }
        state.logger.log(
            "info",
            "config.set",
            json!({
                "language": config.language,
                "theme": config.theme,
                "closeBehavior": config.close_behavior,
                "updateCheck": config.registry.update_check,
                "failOn": config.content.fail_on,
                "targets": config.targets.keys().cloned().collect::<Vec<_>>(),
                "targetOverrides": config
                    .targets
                    .iter()
                    .map(|(id, target)| {
                        json!({
                            "id": id,
                            "name": target.name,
                            "skillsDir": target.skills_dir,
                            "enabled": target.enabled,
                        })
                    })
                    .collect::<Vec<_>>(),
                "registryConfigured": config.registry.url.is_some(),
                "registryUrl": sanitize_registry_url(&config.registry.url),
            }),
            None,
        );
        Ok(config)
    })
    .await
}

#[tauri::command]
pub async fn config_reset(
    app: AppHandle,
    state: State<'_, AppState>,
    action_id: Option<String>,
) -> AppResult<SkillpackConfig> {
    logged(&state, "config:reset", action_id, async {
        let config = reset_config(&state.home).await?;
        let _ = crate::menu::install_menu(&app, &config.language);
        let _ = crate::window_behavior::sync_tray(
            &app,
            &config.close_behavior,
            &config.language,
        );
        state.logger.log("info", "config.reset", json!({}), None);
        Ok(config)
    })
    .await
}

#[tauri::command]
pub async fn config_export(
    app: AppHandle,
    state: State<'_, AppState>,
    action_id: Option<String>,
) -> AppResult<Option<String>> {
    logged_interactive(&state, "config:export", action_id, async {
        use tauri_plugin_dialog::DialogExt;
        let config = load_config(&state.home).await?;
        let labels = native_labels(&config.language);
        let picked = app
            .dialog()
            .file()
            .set_title(labels.export_title)
            .set_file_name(labels.export_default_name)
            .add_filter(labels.export_filter, &["json"])
            .blocking_save_file();
        let Some(path) = picked.and_then(file_path_value) else {
            state
                .logger
                .log("info", "config.export", json!({ "cancelled": true }), None);
            return Ok(None);
        };
        fs::write(
            &path,
            format!(
                "{}\n",
                serde_json::to_string_pretty(&config).map_err(AppError::from)?
            ),
        )
        .await?;
        state
            .logger
            .log("info", "config.export", json!({ "cancelled": false }), None);
        Ok(Some(path))
    })
    .await
}

#[tauri::command]
pub async fn config_import(
    app: AppHandle,
    state: State<'_, AppState>,
    action_id: Option<String>,
) -> AppResult<Option<SkillpackConfig>> {
    logged_interactive(&state, "config:import", action_id, async {
        use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
        let current = load_config(&state.home)
            .await
            .unwrap_or_else(|_| SkillpackConfig::default());
        let labels = native_labels(&current.language);
        let picked = app
            .dialog()
            .file()
            .set_title(labels.import_title)
            .add_filter(labels.export_filter, &["json"])
            .blocking_pick_file();
        let Some(path) = picked.and_then(file_path_value) else {
            state
                .logger
                .log("info", "config.import", json!({ "cancelled": true }), None);
            return Ok(None);
        };
        let raw = fs::read_to_string(&path).await?;
        let value: Value = serde_json::from_str(&raw)?;
        let next = parse_config(value)?;
        let diff = diff_target_paths(&current, &next);
        let mut details: Vec<String> = Vec::new();
        for value in &diff.added {
            details.push(labels.import_added.replace("{value}", value));
        }
        for value in &diff.changed {
            details.push(labels.import_changed.replace("{value}", value));
        }
        for value in &diff.removed {
            details.push(labels.import_removed.replace("{value}", value));
        }
        let detail = if details.is_empty() {
            labels.import_no_target_changes.to_string()
        } else {
            details.join("\n")
        };
        let confirmed = app
            .dialog()
            .message(detail)
            .title(labels.import_confirm_title)
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(
                labels.import_confirm_button.to_string(),
                labels.cancel.to_string(),
            ))
            .blocking_show();
        if !confirmed {
            state
                .logger
                .log("info", "config.import", json!({ "cancelled": true }), None);
            return Ok(None);
        }
        let next = write_config(&state.home, next).await?;
        let _ = crate::menu::install_menu(&app, &next.language);
        let _ = crate::window_behavior::sync_tray(
            &app,
            &next.close_behavior,
            &next.language,
        );
        state.logger.log(
            "info",
            "config.import",
            json!({
                "added": diff.added.len(),
                "changed": diff.changed.len(),
                "removed": diff.removed.len(),
            }),
            None,
        );
        Ok(Some(next))
    })
    .await
}

#[tauri::command]
pub async fn registry_status(state: State<'_, AppState>, action_id: Option<String>) -> AppResult<Value> {
    logged(&state, "registry:status", action_id, async {
        let config = load_config(&state.home).await?;
        serde_json::to_value(get_registry_status(&state.home, &config).await?)
            .map_err(|error| error.into())
    })
    .await
}

#[tauri::command]
pub async fn registry_index(state: State<'_, AppState>, action_id: Option<String>) -> AppResult<Option<RegistryIndex>> {
    logged(&state, "registry:index", action_id, async {
        let config = load_config(&state.home).await?;
        let cache = read_registry_cache_for(&state.home, &config).await?;
        Ok(cache.index.as_deref().map(slim_registry_index))
    })
    .await
}

#[tauri::command]
pub async fn registry_translations(state: State<'_, AppState>, action_id: Option<String>) -> AppResult<RegistryTranslations> {
    logged(&state, "registry:translations", action_id, async {
        let config = load_config(&state.home).await?;
        Ok(load_registry_translations_for(&state.home, &config).await)
    })
    .await
}

#[tauri::command]
pub async fn registry_refresh(state: State<'_, AppState>, action_id: Option<String>) -> AppResult<RegistryIndex> {
    logged(&state, "registry:refresh", action_id, async {
        let config = load_config(&state.home).await?;
        let index = refresh_registry(&state.home, &config).await?;
        let canonical = crate::registry_cache::resolve_registry_url(&config);
        let mirror = read_registry_cache_for(&state.home, &config)
            .await
            .ok()
            .and_then(|cache| cache.meta)
            .and_then(|meta| meta.fetched_via)
            .map(|via| via != canonical)
            .unwrap_or(false);
        state.logger.log(
            "info",
            "registry.refresh",
            json!({ "entries": index.entries.len(), "mirror": mirror }),
            None,
        );
        Ok(slim_registry_index(&index))
    })
    .await
}

#[tauri::command]
pub async fn registry_check_update(state: State<'_, AppState>, action_id: Option<String>) -> AppResult<Value> {
    logged(&state, "registry:checkUpdate", action_id, async {
        let config = load_config(&state.home).await?;
        let result = check_index_update(&state.home, &config).await;
        state.logger.log(
            "info",
            "registry.checkUpdate",
            json!({
                "available": result.available,
                "remoteEntries": result.remote.as_ref().map(|remote| remote.entry_count),
                "error": result.error,
            }),
            None,
        );
        serde_json::to_value(result).map_err(|error| error.into())
    })
    .await
}

#[tauri::command]
pub async fn registry_meta(state: State<'_, AppState>, action_id: Option<String>) -> AppResult<Option<Value>> {
    logged(&state, "registry:meta", action_id, async {
        let config = load_config(&state.home).await?;
        match read_index_meta_for(&state.home, &config).await {
            Some(meta) => serde_json::to_value(meta)
                .map(Some)
                .map_err(|error| error.into()),
            None => Ok(None),
        }
    })
    .await
}

async fn registry_entry_for(
    home: &str,
    package_id: &str,
) -> AppResult<crate::types::RegistryEntry> {
    let config = load_config(home).await?;
    let cache = read_registry_cache_for(home, &config).await?;
    cache
        .index
        .as_deref()
        .and_then(|index| {
            index
                .entries
                .iter()
                .find(|item| item.id == package_id)
                .cloned()
        })
        .ok_or_else(|| AppError::environment("registry entry not found"))
}

#[tauri::command]
pub async fn registry_install(
    app: AppHandle,
    state: State<'_, AppState>,
    payload: Value,
    action_id: Option<String>,
) -> AppResult<Value> {
    logged(&state, "registry:install", action_id, async {
        let started = std::time::Instant::now();
        let body = payload_value(&payload);
        let id = require_str(body, "id")?;
        let job_id = body
            .get("jobId")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        if id.is_empty() || id.len() > 256 {
            return Err(AppError::config("id is invalid"));
        }
        let target_ids = parse_target_ids(body, "targetIds", true)?;
        let skill_ids = body
            .get("skillIds")
            .and_then(|value| value.as_array())
            .map(|items| {
                items
                    .iter()
                    .filter_map(|item| item.as_str().map(|value| value.to_string()))
                    .collect::<Vec<_>>()
            });
        if let Some(ids) = &skill_ids {
            if ids.len() > 2000 {
                return Err(AppError::config("skillIds is invalid"));
            }
        }
        let config = load_config(&state.home).await?;
        let cache = read_registry_cache_for(&state.home, &config).await?;
        let Some(index) = cache.index else {
            return Err(AppError::environment(
                "registry is not loaded; refresh first",
            ));
        };
        let Some(entry) = index.entries.iter().find(|item| item.id == id).cloned() else {
            return Err(AppError::environment("registry entry not found"));
        };
        let config = load_config(&state.home).await?;
        if content_would_block(entry.content.as_ref(), &config.content.fail_on) {
            return Err(AppError::content_blocked(
                "content check blocked the installation",
            ));
        }
        let cancel = if job_id.is_empty() {
            None
        } else {
            let flag = Arc::new(AtomicBool::new(false));
            if let Ok(mut cancels) = state.install_cancels.lock() {
                cancels.insert(job_id.clone(), flag.clone());
            }
            Some(flag)
        };
        let progress = InstallProgress::new(
            Some(app.clone()),
            job_id.clone(),
            cancel,
            Some(state.logger.clone()),
        );
        state.logger.log(
            "info",
            "install.start",
            json!({
                "jobId": job_id,
                "id": id,
                "targets": target_ids,
                "requestedSkills": skill_ids.clone(),
            }),
            None,
        );
        let result = install_from_registry(
            &entry,
            RegistryInstallOptions {
                home: state.home.clone(),
                target_ids: target_ids.clone(),
                skill_ids,
                confirm_risks: optional_bool(body, "confirmRisks").unwrap_or(false),
                confirm_content: optional_bool(body, "confirmContent").unwrap_or(false),
                force: optional_bool(body, "force").unwrap_or(false),
                archive_path: None,
                progress: Some(progress),
            },
        )
        .await;
        if !job_id.is_empty() {
            if let Ok(mut cancels) = state.install_cancels.lock() {
                cancels.remove(&job_id);
            }
        }
        let result = result?;
        let ok_count = result.results.iter().filter(|item| item.ok).count();
        let failed: Vec<Value> = result
            .results
            .iter()
            .filter(|item| !item.ok)
            .map(|item| {
                json!({
                    "skill": item.skill_name,
                    "targetId": item.target_id,
                    "message": item.message,
                })
            })
            .collect();
        state.logger.log(
            "info",
            "registry.install",
            json!({
                "jobId": job_id,
                "id": id,
                "targets": target_ids,
                "acquiredBy": result.acquired_by,
                "attempts": result.attempts,
                "skills": result.skills.len(),
                "ok": ok_count,
                "failed": failed,
                "durationMs": started.elapsed().as_millis(),
            }),
            None,
        );
        serde_json::to_value(result).map_err(|error| error.into())
    })
    .await
}

fn cancel_install(state: &AppState, payload: &Value) -> AppResult<()> {
    let body = payload_value(payload);
    let job_id = require_str(body, "jobId")?;
    if let Ok(cancels) = state.install_cancels.lock() {
        if let Some(flag) = cancels.get(&job_id) {
            flag.store(true, Ordering::SeqCst);
        }
    }
    state
        .logger
        .log("info", "install.cancel", json!({ "jobId": job_id }), None);
    Ok(())
}

#[tauri::command]
pub async fn registry_cancel_install(state: State<'_, AppState>, payload: Value, action_id: Option<String>) -> AppResult<()> {
    logged(&state, "registry:cancelInstall", action_id, async {
        cancel_install(state.inner(), &payload)
    })
    .await
}

#[tauri::command]
pub async fn registry_skill_content(
    state: State<'_, AppState>,
    payload: Value,
    action_id: Option<String>,
) -> AppResult<Value> {
    logged(&state, "registry:skillContent", action_id, async {
        let body = payload_value(&payload);
        let package_id = require_str(body, "packageId")?;
        let skill_id = require_str(body, "skillId")?;
        let config = load_config(&state.home).await?;
        let cache = read_registry_cache_for(&state.home, &config).await?;
        let result = read_skill_content(
            cache.index.as_deref(),
            &state.home,
            &package_id,
            &skill_id,
        )
        .await;
        serde_json::to_value(result).map_err(|error| error.into())
    })
    .await
}

#[tauri::command]
pub async fn registry_component_preview(
    state: State<'_, AppState>,
    payload: Value,
    action_id: Option<String>,
) -> AppResult<Value> {
    logged(&state, "registry:componentPreview", action_id, async {
        let body = payload_value(&payload);
        let package_id = require_str(body, "packageId")?;
        let entry = registry_entry_for(&state.home, &package_id).await?;
        serde_json::to_value(preview_package_components(&entry).await).map_err(|error| error.into())
    })
    .await
}

#[tauri::command]
pub async fn registry_component_status(
    state: State<'_, AppState>,
    payload: Value,
    action_id: Option<String>,
) -> AppResult<Value> {
    logged(&state, "registry:componentStatus", action_id, async {
        let body = payload_value(&payload);
        let package_id = require_str(body, "packageId")?;
        serde_json::to_value(component_status(&state.home, &package_id).await?)
            .map_err(|error| error.into())
    })
    .await
}

#[tauri::command]
pub async fn registry_install_components(
    state: State<'_, AppState>,
    payload: Value,
    action_id: Option<String>,
) -> AppResult<Value> {
    logged(&state, "registry:installComponents", action_id, async {
        let body = payload_value(&payload);
        let package_id = require_str(body, "packageId")?;
        let target_ids = parse_target_ids(body, "targetIds", true)?;
        let hooks = require_bool(body, "hooks")?;
        let entry = registry_entry_for(&state.home, &package_id).await?;
        let result = install_package_components(InstallComponentsOptions {
            home: state.home.clone(),
            entry,
            target_ids: target_ids.clone(),
            include_hooks: hooks,
        })
        .await?;
        state.logger.log(
            "info",
            "registry.installComponents",
            json!({
                "packageId": package_id,
                "targets": target_ids,
                "hooks": hooks,
                "files": result.files.len(),
                "warnings": result.warnings,
            }),
            None,
        );
        serde_json::to_value(result).map_err(|error| error.into())
    })
    .await
}

#[tauri::command]
pub async fn registry_remove_components(
    state: State<'_, AppState>,
    payload: Value,
    action_id: Option<String>,
) -> AppResult<Value> {
    logged(&state, "registry:removeComponents", action_id, async {
        let body = payload_value(&payload);
        let package_id = require_str(body, "packageId")?;
        let result = remove_package_components(&state.home, &package_id).await?;
        state.logger.log(
            "info",
            "registry.removeComponents",
            json!({
                "packageId": package_id,
                "removed": result.removed,
                "hooksRemoved": result.hooks_removed,
                "runtimeRemoved": result.runtime_removed,
                "warnings": result.warnings,
            }),
            None,
        );
        serde_json::to_value(result).map_err(|error| error.into())
    })
    .await
}

#[tauri::command]
pub async fn registry_clear_cache(state: State<'_, AppState>, action_id: Option<String>) -> AppResult<()> {
    logged(&state, "registry:clearCache", action_id, async {
        let home = state.home.clone();
        let lock_home = home.clone();
        with_process_lock(&home, None, || async move {
            invalidate_registry_cache(&lock_home);
            let _ =
                fs::remove_dir_all(Path::new(&lock_home).join(".skillpack").join("registry")).await;
            let _ = fs::remove_dir_all(
                Path::new(&lock_home)
                    .join(".skillpack")
                    .join("cache")
                    .join("sources"),
            )
            .await;
            Ok(())
        })
        .await?;
        state
            .logger
            .log("info", "registry.clearCache", json!({}), None);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn system_recent_activity(
    state: State<'_, AppState>,
    payload: Option<Value>,
    action_id: Option<String>,
) -> AppResult<Vec<crate::activity::ActivityEntry>> {
    logged(&state, "system:recentActivity", action_id, async {
        let limit = payload
            .as_ref()
            .and_then(|value| payload_value(value).get("limit"))
            .and_then(Value::as_u64)
            .map(|value| value as usize)
            .unwrap_or(50);
        Ok(crate::activity::recent_activity(&state.home, limit).await)
    })
    .await
}

#[tauri::command]
pub async fn system_check_consistency(state: State<'_, AppState>, action_id: Option<String>) -> AppResult<ConsistencyReport> {
    logged(&state, "system:checkConsistency", action_id, async {
        let report = check_consistency(&state.home).await?;
        state.logger.log(
            if report.ok { "info" } else { "warn" },
            "system.consistency",
            json!({ "ok": report.ok, "issues": report.issues.len() }),
            None,
        );
        Ok(report)
    })
    .await
}

#[tauri::command]
pub async fn system_cleanup_cache(state: State<'_, AppState>, action_id: Option<String>) -> AppResult<Value> {
    logged(&state, "system:cleanupCache", action_id, async {
        let (removed, warnings) = prune_unreferenced_source_cache(&state.home).await?;
        state.logger.log(
            "info",
            "system.cleanupCache",
            json!({ "removed": removed, "warnings": warnings }),
            None,
        );
        Ok(json!({ "removed": removed, "warnings": warnings }))
    })
    .await
}

#[tauri::command]
pub async fn system_diagnostics(state: State<'_, AppState>, action_id: Option<String>) -> AppResult<String> {
    logged(&state, "system:diagnostics", action_id, async {
        let raw = fs::read_to_string(&state.logger.file)
            .await
            .unwrap_or_default();
        let lines: Vec<&str> = raw.lines().collect();
        let start = lines.len().saturating_sub(40);
        let mut output = String::new();
        output.push_str("skillpack diagnostics\n");
        output.push_str(&format!("version: {}\n", state.version));
        output.push_str("runtime: Tauri v2 / WebView2\n");
        output.push_str(&format!("home: {}\n", state.home));
        output.push_str(&format!("realHome: {}\n", state.real_home));
        output.push_str(&format!("homeOverride: {}\n", state.home_override));
        output.push_str(&format!(
            "dataDir: {}\n",
            Path::new(&state.home).join(".skillpack").display()
        ));
        output.push_str(&format!("configPath: {}\n", config_path(&state.home)));
        output.push_str(&format!("lockPath: {}\n", export_lock_path(&state.home)));
        output.push_str(&format!("logPath: {}\n", state.logger.file));
        output.push_str("recentLogs:\n");
        for line in &lines[start..] {
            output.push_str(line);
            output.push('\n');
        }
        state
            .logger
            .log("info", "system.diagnostics", json!({}), None);
        Ok(output)
    })
    .await
}

fn write_clipboard_text(text: &str) -> AppResult<()> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::DataExchange::{
            CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
        };
        const CF_UNICODETEXT: u32 = 13;
        use windows_sys::Win32::Foundation::GlobalFree;
        use windows_sys::Win32::System::Memory::{
            GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE,
        };
        let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
        let size = wide.len() * std::mem::size_of::<u16>();
        for _ in 0..50 {
            unsafe {
                if OpenClipboard(std::ptr::null_mut()) == 0 {
                    std::thread::sleep(std::time::Duration::from_millis(30));
                    continue;
                }
                if EmptyClipboard() == 0 {
                    CloseClipboard();
                    return Err(AppError::environment("clipboard could not be cleared"));
                }
                let handle = GlobalAlloc(GMEM_MOVEABLE, size);
                let handle_ptr = handle as *mut core::ffi::c_void;
                if handle_ptr.is_null() {
                    CloseClipboard();
                    return Err(AppError::environment("clipboard allocation failed"));
                }
                let pointer = GlobalLock(handle_ptr) as *mut u16;
                if pointer.is_null() {
                    GlobalFree(handle_ptr);
                    CloseClipboard();
                    return Err(AppError::environment("clipboard lock failed"));
                }
                std::ptr::copy_nonoverlapping(wide.as_ptr(), pointer, wide.len());
                GlobalUnlock(handle_ptr);
                if SetClipboardData(CF_UNICODETEXT, handle_ptr).is_null() {
                    GlobalFree(handle_ptr);
                    CloseClipboard();
                    return Err(AppError::environment("clipboard write failed"));
                }
                CloseClipboard();
                return Ok(());
            }
        }
        Err(AppError::environment("clipboard is busy"))
    }
    #[cfg(not(windows))]
    {
        let _ = text;
        Err(AppError::environment("clipboard is not available"))
    }
}

fn open_path_os(path: &str) -> AppResult<()> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer")
            .arg(path)
            .spawn()
            .map_err(|error| AppError::environment(error.to_string()))?;
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(path)
            .spawn()
            .map_err(|error| AppError::environment(error.to_string()))?;
        Ok(())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(path)
            .spawn()
            .map_err(|error| AppError::environment(error.to_string()))?;
        Ok(())
    }
}

fn reveal_in_folder_os(path: &str) -> AppResult<()> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer")
            .arg(format!("/select,{path}"))
            .spawn()
            .map_err(|error| AppError::environment(error.to_string()))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let parent = Path::new(path)
            .parent()
            .map(|value| value.to_string_lossy().to_string())
            .unwrap_or_else(|| path.to_string());
        open_path_os(&parent)
    }
}

fn open_external_os(url: &str) -> AppResult<()> {
    #[cfg(windows)]
    {
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url])
            .spawn()
            .map_err(|error| AppError::environment(error.to_string()))?;
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(url)
            .spawn()
            .map_err(|error| AppError::environment(error.to_string()))?;
        Ok(())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(url)
            .spawn()
            .map_err(|error| AppError::environment(error.to_string()))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::logger::Logger;
    use std::time::Duration;

    fn test_state() -> (AppState, std::path::PathBuf) {
        let home = std::env::temp_dir().join(format!(
            "skillpack-commands-test-{}",
            crate::util::random_suffix()
        ));
        std::fs::create_dir_all(home.join(".skillpack")).unwrap();
        let home_string = home.to_string_lossy().to_string();
        let logger = Logger::new(&home_string);
        let state = AppState {
            home: home_string.clone(),
            real_home: home_string.clone(),
            home_override: true,
            logger: logger.clone(),
            version: "test".to_string(),
            install_cancels: Mutex::new(HashMap::new()),
            agent_probe: crate::agent_probe::AgentProbeService::new(&home_string, logger),
        };
        (state, home)
    }

    #[test]
    fn sanitizes_registry_url_credentials() {
        assert_eq!(
            sanitize_registry_url(&Some("https://user:pass@example.test/index.json?x=1".to_string())),
            Some("https://example.test/index.json?x=1".to_string())
        );
        assert_eq!(sanitize_registry_url(&None), None);
    }

    #[tokio::test]
    async fn logged_records_slow_calls() {
        let (state, home) = test_state();
        let result = logged(&state, "test:slow", Some("test-slow".to_string()), async {
            tokio::time::sleep(Duration::from_millis(250)).await;
            Ok::<(), AppError>(())
        })
        .await;
        assert!(result.is_ok());
        let raw = std::fs::read_to_string(&state.logger.file).unwrap();
        assert!(raw.contains("\"event\":\"ipc.slow\""));
        assert!(raw.contains("\"channel\":\"test:slow\""));
        assert!(raw.contains("\"actionId\":\"test-slow\""));
        let _ = std::fs::remove_dir_all(home);
    }

    #[test]
    fn previous_entry_uses_renamed_lock_key() {
        use crate::types::{LockFile, LockSource};
        let source_a = "/skills/a/shared-name".to_string();
        let source_b = "/skills/b/shared-name".to_string();
        let entry = |path: &str, hash: &str| crate::types::LockEntry {
            name: "shared-name".to_string(),
            source_path: path.to_string(),
            source: LockSource::Local {
                path: path.to_string(),
            },
            hash: hash.to_string(),
            targets: vec!["claude".to_string()],
            installed_at: "2026-12-17T00:00:00Z".to_string(),
            installed_as: None,
            installed_paths: None,
            content: None,
            audit: None,
        };
        let mut lock = LockFile::empty();
        lock.skills
            .insert("shared-name".to_string(), entry(&source_a, "hash-a"));
        lock.skills.insert(
            format!(
                "shared-name--{}",
                crate::install::short_hash(&source_b)
            ),
            entry(&source_b, "hash-b"),
        );
        let renamed = previous_entry_for(Some(&lock), "shared-name", "hash-c", &source_b)
            .expect("renamed lock entry");
        assert_eq!(renamed.hash, "hash-b");
        let original = previous_entry_for(Some(&lock), "shared-name", "hash-c", &source_a)
            .expect("original lock entry");
        assert_eq!(original.hash, "hash-a");
    }

    #[tokio::test]
    async fn cancel_install_invalid_payload_logs_ipc_error() {
        let (state, home) = test_state();
        let payload = json!({});
        let result = logged(
            &state,
            "registry:cancelInstall",
            Some("act-cancel".to_string()),
            async { cancel_install(&state, &payload) },
        )
        .await;
        assert!(result.is_err());
        let raw = std::fs::read_to_string(&state.logger.file).unwrap();
        let lines: Vec<Value> = raw
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        let error = lines
            .iter()
            .find(|line| line["event"] == "ipc.error")
            .expect("ipc.error line");
        assert_eq!(error["actionId"], "act-cancel");
        assert_eq!(error["channel"], "registry:cancelInstall");
        assert_eq!(error["code"], "CONFIG");
        let _ = std::fs::remove_dir_all(home);
    }

    #[tokio::test]
    async fn logged_records_error_code_action_id_and_interactive_is_quiet() {
        let (state, home) = test_state();
        let failed = logged(&state, "test:fail", Some("act-err".to_string()), async {
            Err::<(), AppError>(AppError::content_blocked("blocked"))
        })
        .await;
        assert!(failed.is_err());
        let _ = logged(&state, "test:slow", Some("act-slow".to_string()), async {
            tokio::time::sleep(Duration::from_millis(250)).await;
            Ok::<(), AppError>(())
        })
        .await;
        let _ = logged_interactive(
            &state,
            "dialog:pick",
            Some("act-dialog".to_string()),
            async {
                tokio::time::sleep(Duration::from_millis(250)).await;
                Ok::<(), AppError>(())
            },
        )
        .await;
        let raw = std::fs::read_to_string(&state.logger.file).unwrap();
        let lines: Vec<Value> = raw
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        let error = lines
            .iter()
            .find(|line| line["event"] == "ipc.error")
            .unwrap();
        assert_eq!(error["actionId"], "act-err");
        assert_eq!(error["code"], "CONTENT_BLOCKED");
        let slow = lines
            .iter()
            .find(|line| line["event"] == "ipc.slow")
            .unwrap();
        assert_eq!(slow["actionId"], "act-slow");
        assert!(!lines
            .iter()
            .any(|line| line["event"] == "ipc.slow" && line["actionId"] == "act-dialog"));
        let _ = std::fs::remove_dir_all(home);
    }
}
