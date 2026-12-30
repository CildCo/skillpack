use crate::components::{
    copy_component_files, copy_package_runtime, install_hooks, plan_component_files,
    read_hooks_manifest, remove_component_files, uninstall_hooks,
};
use crate::config::load_config;
use crate::content::{
    check_content, content_would_block, requires_content_confirmation, ScanOptions,
};
use crate::error::{AppError, AppResult};
use crate::fs_utils::{copy_dir_atomic, hash_skill_dir};
use crate::lockfile::{read_lock, write_lock};
use crate::operations::{
    install_dir_for_entry, install_name_for, prune_unreferenced_source_cache,
};
use crate::process_lock::with_process_lock;
use crate::progress::InstallProgress;
use crate::registry::registry_source_cache_dir;
use crate::registry_cache::read_registry_cache_for;
use crate::registry_install::{
    ensure_skill_dir, env_archive_path, prepare_source, relative_to_package,
};
use crate::sources::acquire_skill;
use crate::targets::all_targets;
use crate::types::{
    LockEntry, LockFile, LockSource, LockedPackage, RegistryEntry, RegistrySkill,
    UpdateComponentsResult, UpdatePackageResult, UpdateSkillResult, UpdateTargetResult,
};
use crate::util::now_iso;
use serde_json::json;
use std::collections::{BTreeMap, HashSet};
use std::path::Path;
use tokio::fs;

#[derive(Clone, Debug, Default)]
pub struct UpdatePackageOptions {
    pub home: String,
    pub package_id: String,
    pub confirm_risks: bool,
    pub confirm_content: bool,
    pub archive_path: Option<String>,
    pub progress: Option<InstallProgress>,
}

struct SkillPlan {
    key: String,
    skill: RegistrySkill,
    skill_dir: String,
    from_commit: Option<String>,
    from_hash: String,
}

fn lock_entry_matches(entry: &RegistryEntry, lock_entry: &LockEntry) -> bool {
    let LockSource::Github {
        repo,
        path,
        registry_id,
        ..
    } = &lock_entry.source
    else {
        return false;
    };
    if !registry_id.is_empty() && registry_id == &entry.id {
        return true;
    }
    if repo != &entry.source.repo {
        return false;
    }
    if entry.skills.is_empty() {
        return path == &entry.source.path || entry.kind == "skill";
    }
    entry.skills.iter().any(|skill| {
        skill.path == *path || skill.id == *registry_id || skill.name == lock_entry.name
    })
}

fn registry_skill_for(entry: &RegistryEntry, lock_entry: &LockEntry) -> Option<RegistrySkill> {
    let path = match &lock_entry.source {
        LockSource::Github { path, .. } => path.as_str(),
        _ => return None,
    };
    if let Some(skill) = entry
        .skills
        .iter()
        .find(|skill| skill.path == path)
        .or_else(|| {
            entry
                .skills
                .iter()
                .find(|skill| skill.name == lock_entry.name)
        })
    {
        return Some(skill.clone());
    }
    if entry.skills.is_empty() && entry.kind == "skill" {
        return Some(RegistrySkill {
            id: entry.id.clone(),
            name: entry.name.clone(),
            description: entry.description.clone(),
            path: entry.source.path.clone(),
            hash: entry.hash.clone(),
            files: entry.files.clone(),
            content: entry.content.as_ref().map(|profile| {
                crate::types::ContentSummary {
                    level: profile.level.clone(),
                    capabilities: profile.capabilities.clone(),
                    summary: profile.summary.clone(),
                }
            }),
            audit: entry.audit.clone(),
        });
    }
    None
}

struct ReplacePlan {
    target_id: String,
    install_name: String,
    dest: String,
    backup: Option<String>,
}

async fn rollback_replacements(plans: &[ReplacePlan]) {
    for plan in plans.iter().rev() {
        let _ = fs::remove_dir_all(&plan.dest).await;
        if let Some(backup) = &plan.backup {
            let _ = fs::rename(backup, &plan.dest).await;
        }
    }
}

async fn replace_targets(
    home: &str,
    config: &crate::types::SkillpackConfig,
    lock_entry: &LockEntry,
    source_dir: &str,
) -> Vec<UpdateTargetResult> {
    let targets = all_targets(config);
    let suffix = format!("{}-{}", std::process::id(), crate::util::now_millis());
    let mut plans: Vec<ReplacePlan> = Vec::new();
    let mut failure: Option<String> = None;
    for target_id in &lock_entry.targets {
        let target = targets.iter().find(|item| &item.id == target_id);
        let Some(dest) = install_dir_for_entry(lock_entry, target_id, target, home, config) else {
            failure = Some(format!("target {target_id} is not configured and has no recorded path"));
            break;
        };
        let install_name = install_name_for(lock_entry, target_id);
        let backup = format!("{dest}.skillpack-update-{suffix}");
        let backup = match fs::symlink_metadata(&dest).await {
            Ok(metadata) => {
                if !metadata.is_dir() {
                    failure = Some(format!("installed path for {target_id} is not a directory"));
                    break;
                }
                if let Err(error) = fs::rename(&dest, &backup).await {
                    failure = Some(format!("cannot prepare {target_id}: {error}"));
                    break;
                }
                Some(backup)
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => {
                failure = Some(format!("cannot access installed path for {target_id}: {error}"));
                break;
            }
        };
        plans.push(ReplacePlan {
            target_id: target_id.clone(),
            install_name,
            dest,
            backup,
        });
    }
    if let Some(message) = failure {
        rollback_replacements(&plans).await;
        let target_ids: Vec<String> = if plans.is_empty() {
            lock_entry.targets.clone()
        } else {
            plans.iter().map(|plan| plan.target_id.clone()).collect()
        };
        return target_ids
            .into_iter()
            .map(|target_id| UpdateTargetResult {
                target_id,
                install_name: None,
                path: None,
                ok: false,
                message: message.clone(),
            })
            .collect();
    }
    for plan in &plans {
        if let Err(error) = copy_dir_atomic(source_dir, &plan.dest).await {
            rollback_replacements(&plans).await;
            return plans
                .iter()
                .map(|plan| UpdateTargetResult {
                    target_id: plan.target_id.clone(),
                    install_name: Some(plan.install_name.clone()),
                    path: Some(plan.dest.clone()),
                    ok: false,
                    message: format!("could not write new files: {}", error.message),
                })
                .collect();
        }
    }
    for plan in &plans {
        if let Some(backup) = &plan.backup {
            let _ = fs::remove_dir_all(backup).await;
        }
    }
    plans
        .into_iter()
        .map(|plan| UpdateTargetResult {
            target_id: plan.target_id,
            install_name: Some(plan.install_name),
            path: Some(plan.dest),
            ok: true,
            message: "updated".to_string(),
        })
        .collect()
}

async fn update_components_locked(
    home: &str,
    entry: &RegistryEntry,
    source_dir: &str,
    lock: &mut LockFile,
) -> AppResult<UpdateComponentsResult> {
    let previous = lock
        .packages
        .as_ref()
        .and_then(|packages| packages.get(&entry.id))
        .cloned();
    let Some(previous) = previous else {
        return Ok(UpdateComponentsResult::default());
    };
    let mut target_ids: Vec<String> = Vec::new();
    for file in &previous.files {
        if !target_ids.contains(&file.target_id) {
            target_ids.push(file.target_id.clone());
        }
    }
    if previous.hooks.is_some() && !target_ids.iter().any(|id| id == "claude") {
        target_ids.push("claude".to_string());
    }
    if target_ids.is_empty() {
        return Ok(UpdateComponentsResult::default());
    }
    let mut planned = Vec::new();
    let mut warnings = Vec::new();
    for target_id in &target_ids {
        let (files, unsupported) =
            plan_component_files(home, &entry.id, source_dir, target_id).await?;
        if !unsupported.is_empty() {
            warnings.push(format!(
                "{target_id}: unsupported component kinds {}",
                unsupported.join(", ")
            ));
        }
        planned.extend(files);
    }
    let runtime_path = copy_package_runtime(home, &entry.id, source_dir).await?;
    copy_component_files(source_dir, &planned).await?;

    let new_paths: HashSet<String> = planned.iter().map(|file| file.path.clone()).collect();
    let stale: Vec<_> = previous
        .files
        .iter()
        .filter(|file| !new_paths.contains(&file.path))
        .cloned()
        .collect();
    let stale_outcome = remove_component_files(&stale).await;
    for (path, message) in stale_outcome.failed {
        warnings.push(format!("{path}: {message}"));
    }

    let mut hooks_updated = false;
    let mut next_hooks = None;
    if let Some(previous_hooks) = &previous.hooks {
        if let Err(error) = uninstall_hooks(&previous_hooks.settings_path, &previous_hooks.added).await
        {
            return Err(AppError::environment(format!(
                "could not update component hooks: {}",
                error.message
            )));
        }
        if let Some(manifest) = read_hooks_manifest(source_dir).await {
            let installed = install_hooks(home, &runtime_path, &manifest).await?;
            next_hooks = Some(crate::types::LockedHooks {
                settings_path: installed.settings_path,
                backup_path: installed.backup_path,
                added: installed.added,
            });
            hooks_updated = true;
        }
    }

    let packages = lock.packages.get_or_insert_with(BTreeMap::new);
    packages.insert(
        entry.id.clone(),
        LockedPackage {
            id: entry.id.clone(),
            entry_id: entry.id.clone(),
            name: entry.name.clone(),
            runtime_path,
            files: planned.clone(),
            hooks: next_hooks,
            installed_at: now_iso(),
            source_commit: Some(entry.source.commit.clone()),
            source_hash: Some(entry.hash.clone()),
        },
    );
    Ok(UpdateComponentsResult {
        updated: true,
        files: planned.len() as u32,
        hooks_updated,
        warnings,
    })
}

pub async fn update_package(options: UpdatePackageOptions) -> AppResult<UpdatePackageResult> {
    let config = load_config(&options.home).await?;
    let cache = read_registry_cache_for(&options.home, &config).await?;
    let entry = cache
        .index
        .as_deref()
        .and_then(|index| {
            index
                .entries
                .iter()
                .find(|item| item.id == options.package_id)
                .cloned()
        })
        .ok_or_else(|| AppError::environment("registry entry not found; refresh the index"))?;
    if entry.tier == "blocked" {
        return Err(AppError::audit("blocked registry entry"));
    }
    if (entry.tier == "community" || entry.license == "unknown") && !options.confirm_risks {
        return Err(AppError::conflict(
            "confirmation required for community or unknown-license entries",
        ));
    }
    if requires_content_confirmation(entry.content.as_ref()) && !options.confirm_content {
        return Err(AppError::conflict("content confirmation required"));
    }
    if content_would_block(entry.content.as_ref(), &config.content.fail_on) {
        return Err(AppError::content_blocked(
            "content check blocked the update",
        ));
    }

    let progress = options.progress.clone().unwrap_or_default();
    progress.emit("resolve", json!({}));
    progress.ensure_active()?;

    let lock = read_lock(&options.home).await?;
    let installed_skills: Vec<(String, LockEntry)> = lock
        .skills
        .iter()
        .filter(|(_, item)| lock_entry_matches(&entry, item))
        .map(|(key, item)| (key.clone(), item.clone()))
        .collect();
    let component_record = lock
        .packages
        .as_ref()
        .and_then(|packages| packages.get(&entry.id))
        .cloned();
    let components_needed = component_record
        .as_ref()
        .map(|record| {
            record
                .source_commit
                .as_deref()
                .map(|commit| commit != entry.source.commit)
                .unwrap_or(false)
                || record
                    .source_hash
                    .as_deref()
                    .map(|hash| hash != entry.hash)
                    .unwrap_or(false)
        })
        .unwrap_or(false);
    if installed_skills.is_empty() && component_record.is_none() {
        return Err(AppError::environment("package is not installed"));
    }

    let mut skill_results: Vec<UpdateSkillResult> = Vec::new();
    let mut skill_plans: Vec<SkillPlan> = Vec::new();
    for (key, lock_entry) in installed_skills {
        let from_commit = match &lock_entry.source {
            LockSource::Github { commit, .. } => Some(commit.clone()),
            _ => None,
        };
        let Some(skill) = registry_skill_for(&entry, &lock_entry) else {
            skill_results.push(UpdateSkillResult {
                name: lock_entry.name.clone(),
                skill_id: None,
                status: "upstream-missing".to_string(),
                from_commit,
                to_commit: Some(entry.source.commit.clone()),
                from_hash: Some(lock_entry.hash.clone()),
                to_hash: None,
                targets: Vec::new(),
                message: Some("upstream no longer provides this skill".to_string()),
            });
            continue;
        };
        if skill.hash == lock_entry.hash {
            skill_results.push(UpdateSkillResult {
                name: lock_entry.name.clone(),
                skill_id: Some(skill.id.clone()),
                status: "skipped".to_string(),
                from_commit,
                to_commit: Some(entry.source.commit.clone()),
                from_hash: Some(lock_entry.hash.clone()),
                to_hash: Some(skill.hash.clone()),
                targets: Vec::new(),
                message: Some("already up to date".to_string()),
            });
            continue;
        }
        let skill_dir = if !entry.skills.is_empty() {
            Path::new(&options.home)
                .join(".skillpack")
                .join("cache")
                .join("sources")
                .join(&entry.hash)
                .join(relative_to_package(&skill.path, &entry.source.path))
                .to_string_lossy()
                .to_string()
        } else {
            registry_source_cache_dir(&options.home, &entry.hash)
        };
        skill_plans.push(SkillPlan {
            key,
            skill,
            skill_dir,
            from_commit,
            from_hash: lock_entry.hash.clone(),
        });
    }

    let needs_source = !skill_plans.is_empty() || components_needed;
    if !needs_source {
        let skipped = skill_results
            .iter()
            .filter(|item| item.status == "skipped")
            .count() as u32;
        let failed = skill_results
            .iter()
            .filter(|item| item.status == "failed")
            .count() as u32;
        return Ok(UpdatePackageResult {
            package_id: entry.id.clone(),
            name: entry.name.clone(),
            ok: failed == 0,
            updated: 0,
            skipped,
            failed,
            skills: skill_results,
            components: None,
            warnings: Vec::new(),
            cache_cleaned: Vec::new(),
            acquired_by: None,
        });
    }

    let local_archive = match options.archive_path {
        Some(path) => Some(path),
        None => env_archive_path(&entry).await,
    };
    let (source_dir, acquired_by) = if local_archive.is_some() {
        (
            prepare_source(&options.home, &entry, local_archive, &progress).await?,
            "archive".to_string(),
        )
    } else {
        let acquired = acquire_skill(
            &entry,
            &registry_source_cache_dir(&options.home, &entry.hash),
            &progress,
        )
        .await?;
        (acquired.dir, acquired.transport)
    };
    progress.ensure_active()?;

    // Rebuild plans with the actual materialized cache directory.
    let source_root = source_dir.clone();
    for plan in &mut skill_plans {
        let skill_dir = if entry.skills.is_empty() {
            source_root.clone()
        } else {
            Path::new(&source_root)
                .join(relative_to_package(&plan.skill.path, &entry.source.path))
                .to_string_lossy()
                .to_string()
        };
        plan.skill_dir = skill_dir;
    }

    let home = options.home.clone();
    let entry_for_lock = entry.clone();
    let config_for_lock = config.clone();
    let progress_for_lock = progress.clone();
    let lock_home = home.clone();
    with_process_lock(&lock_home, None, || async move {
        let mut lock = read_lock(&home).await?;
        let mut lock_changed = false;
        let total_skills = skill_plans.len();
        for (index, plan) in skill_plans.iter().enumerate() {
            progress_for_lock.ensure_active()?;
            let Some(current) = lock.skills.get(&plan.key).cloned() else {
                skill_results.push(UpdateSkillResult {
                    name: plan.skill.name.clone(),
                    skill_id: Some(plan.skill.id.clone()),
                    status: "failed".to_string(),
                    from_commit: plan.from_commit.clone(),
                    to_commit: Some(entry_for_lock.source.commit.clone()),
                    from_hash: Some(plan.from_hash.clone()),
                    to_hash: Some(plan.skill.hash.clone()),
                    targets: Vec::new(),
                    message: Some("installed record changed during update".to_string()),
                });
                continue;
            };
            if let Err(error) =
                ensure_skill_dir(&entry_for_lock, &plan.skill, &plan.skill_dir).await
            {
                skill_results.push(UpdateSkillResult {
                    name: plan.skill.name.clone(),
                    skill_id: Some(plan.skill.id.clone()),
                    status: "failed".to_string(),
                    from_commit: plan.from_commit.clone(),
                    to_commit: Some(entry_for_lock.source.commit.clone()),
                    from_hash: Some(plan.from_hash.clone()),
                    to_hash: Some(plan.skill.hash.clone()),
                    targets: Vec::new(),
                    message: Some(error.message),
                });
                continue;
            }
            let actual_hash = match hash_skill_dir(&plan.skill_dir).await {
                Ok(hash) => hash,
                Err(error) => {
                    skill_results.push(UpdateSkillResult {
                        name: plan.skill.name.clone(),
                        skill_id: Some(plan.skill.id.clone()),
                        status: "failed".to_string(),
                        from_commit: plan.from_commit.clone(),
                        to_commit: Some(entry_for_lock.source.commit.clone()),
                        from_hash: Some(plan.from_hash.clone()),
                        to_hash: Some(plan.skill.hash.clone()),
                        targets: Vec::new(),
                        message: Some(format!(
                            "could not read skill \"{}\": {}",
                            plan.skill.name, error.message
                        )),
                    });
                    continue;
                }
            };
            if actual_hash != plan.skill.hash {
                skill_results.push(UpdateSkillResult {
                    name: plan.skill.name.clone(),
                    skill_id: Some(plan.skill.id.clone()),
                    status: "failed".to_string(),
                    from_commit: plan.from_commit.clone(),
                    to_commit: Some(entry_for_lock.source.commit.clone()),
                    from_hash: Some(plan.from_hash.clone()),
                    to_hash: Some(plan.skill.hash.clone()),
                    targets: Vec::new(),
                    message: Some("downloaded skill hash does not match the index".to_string()),
                });
                continue;
            }
            progress_for_lock.emit(
                "content",
                json!({
                    "skillName": plan.skill.name,
                    "skillIndex": index + 1,
                    "skillTotal": total_skills,
                }),
            );
            let content = check_content(
                &plan.skill_dir,
                &ScanOptions {
                    skill_id: Some(plan.skill.id.clone()),
                    include_hooks: true,
                    limit: Some(5),
                },
            )
            .await?;
            progress_for_lock.emit(
                "install",
                json!({
                    "skillName": plan.skill.name,
                    "skillIndex": index + 1,
                    "skillTotal": total_skills,
                    "targets": current.targets,
                }),
            );
            let targets = replace_targets(
                &home,
                &config_for_lock,
                &current,
                &plan.skill_dir,
            )
            .await;
            let ok = targets.iter().all(|target| target.ok);
            if ok {
                let source = LockSource::Github {
                    repo: entry_for_lock.source.repo.clone(),
                    path: plan.skill.path.clone(),
                    commit: entry_for_lock.source.commit.clone(),
                    registry_id: entry_for_lock.id.clone(),
                    url: format!(
                        "https://github.com/{}/tree/{}/{}",
                        entry_for_lock.source.repo,
                        entry_for_lock.source.commit,
                        plan.skill.path
                    ),
                };
                if let Some(entry) = lock.skills.get_mut(&plan.key) {
                    entry.source_path = plan.skill_dir.clone();
                    entry.source = source;
                    entry.hash = plan.skill.hash.clone();
                    entry.content = Some(content);
                    entry.installed_at = now_iso();
                    lock_changed = true;
                }
            }
            let message = if ok {
                None
            } else {
                targets
                    .iter()
                    .find(|target| !target.ok)
                    .map(|target| target.message.clone())
            };
            skill_results.push(UpdateSkillResult {
                name: plan.skill.name.clone(),
                skill_id: Some(plan.skill.id.clone()),
                status: if ok { "updated" } else { "failed" }.to_string(),
                from_commit: plan.from_commit.clone(),
                to_commit: Some(entry_for_lock.source.commit.clone()),
                from_hash: Some(plan.from_hash.clone()),
                to_hash: Some(plan.skill.hash.clone()),
                targets,
                message,
            });
        }

        let mut components_result = None;
        let mut warnings = Vec::new();
        if components_needed {
            match update_components_locked(&home, &entry_for_lock, &source_root, &mut lock).await {
                Ok(result) => {
                    if result.updated {
                        lock_changed = true;
                    }
                    warnings.extend(result.warnings.clone());
                    components_result = Some(result);
                }
                Err(error) => {
                    warnings.push(format!("components update failed: {}", error.message));
                    components_result = Some(UpdateComponentsResult {
                        updated: false,
                        files: 0,
                        hooks_updated: false,
                        warnings: vec![error.message],
                    });
                }
            }
        }
        if lock_changed {
            write_lock(&home, &lock).await?;
        }
        let cache_cleaned = match prune_unreferenced_source_cache(&home).await {
            Ok((removed, cache_warnings)) => {
                warnings.extend(cache_warnings);
                removed
            }
            Err(error) => {
                warnings.push(format!("cache cleanup failed: {}", error.message));
                Vec::new()
            }
        };
        let updated = skill_results
            .iter()
            .filter(|item| item.status == "updated")
            .count() as u32
            + components_result
                .as_ref()
                .filter(|result| result.updated)
                .map(|_| 1)
                .unwrap_or(0);
        let skipped = skill_results
            .iter()
            .filter(|item| item.status == "skipped")
            .count() as u32;
        let failed = skill_results
            .iter()
            .filter(|item| item.status == "failed")
            .count() as u32
            + components_result
                .as_ref()
                .map(|result| if result.updated { 0 } else { 1 })
                .unwrap_or(0);
        Ok(UpdatePackageResult {
            package_id: entry_for_lock.id.clone(),
            name: entry_for_lock.name.clone(),
            ok: failed == 0,
            updated,
            skipped,
            failed,
            skills: skill_results,
            components: components_result,
            warnings,
            cache_cleaned,
            acquired_by: Some(acquired_by),
        })
    })
    .await
}
