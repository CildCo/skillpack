use crate::config::load_config;
use crate::error::{AppError, AppResult};
use crate::fs_utils::hash_skill_dir;
use crate::install::{add_skill, inspect_skill, InstallOptions};
use crate::lockfile::{read_lock, write_lock};
use crate::process_lock::with_process_lock;
use crate::targets::{all_targets, resolve_skills_dir, TargetDefinition};
use crate::types::{
    InstalledSkill, LockEntry, LockFile, RemoveSkillResult, RemoveTargetResult, SkillpackConfig,
    SyncResult,
};
use crate::util::cmp_names;
use futures_util::future::join_all;
use std::collections::BTreeMap;
use std::path::Path;
use tokio::fs;

async fn dir_matches_hash(dir: &str, expected_hash: &str) -> bool {
    if fs::read_dir(dir).await.is_err() {
        return false;
    }
    matches!(hash_skill_dir(dir).await, Ok(hash) if hash == expected_hash)
}

async fn target_drifted(
    entry: &LockEntry,
    lock_name: &str,
    target_id: &str,
    targets: &[TargetDefinition],
    home: &str,
    config: &SkillpackConfig,
) -> bool {
    let Some(target) = targets.iter().find(|item| item.id == target_id) else {
        return false;
    };
    let skills_dir = resolve_skills_dir(target, home, config);
    let install_name = entry
        .installed_as
        .as_ref()
        .and_then(|map| map.get(target_id))
        .cloned()
        .unwrap_or_else(|| lock_name.to_string());
    let dir = Path::new(&skills_dir).join(install_name);
    !dir_matches_hash(&dir.to_string_lossy(), &entry.hash).await
}

pub async fn list_installed(home: &str) -> AppResult<Vec<InstalledSkill>> {
    let config = load_config(home).await?;
    let lock = read_lock(home).await?;
    let targets = all_targets(&config);
    let targets_ref = &targets;
    let config_ref = &config;
    let checks = lock
        .skills
        .iter()
        .flat_map(|(name, entry)| {
            entry
                .targets
                .iter()
                .filter_map(move |target_id| {
                    let target = targets_ref.iter().find(|item| &item.id == target_id)?;
                    let dir_string = install_dir_for_entry(
                        entry,
                        target_id,
                        Some(target),
                        home,
                        config_ref,
                    )
                    .unwrap_or_else(|| {
                        let skills_dir = resolve_skills_dir(target, home, config_ref);
                        let install_name = install_name_for(entry, target_id);
                        Path::new(&skills_dir)
                            .join(install_name)
                            .to_string_lossy()
                            .to_string()
                    });
                    Some((name.clone(), target_id.clone(), dir_string, entry.hash.clone()))
                })
                .collect::<Vec<_>>()
        })
        .collect::<Vec<_>>();
    let results = join_all(
        checks
            .into_iter()
            .map(|(name, target_id, dir, hash)| async move {
                let ok = dir_matches_hash(&dir, &hash).await;
                (name, target_id, ok)
            }),
    )
    .await;
    let mut status_by_name: BTreeMap<String, bool> = BTreeMap::new();
    let mut targets_by_name: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (name, target_id, ok) in results {
        let status = status_by_name.entry(name.clone()).or_insert(true);
        if !ok {
            *status = false;
        }
        targets_by_name.entry(name).or_default().push(target_id);
    }
    let mut output = Vec::new();
    for (name, entry) in &lock.skills {
        let Some(ok) = status_by_name.get(name) else {
            continue;
        };
        let installed_targets = targets_by_name.get(name).cloned().unwrap_or_default();
        if installed_targets.is_empty() {
            continue;
        }
        output.push(InstalledSkill {
            name: name.clone(),
            source_path: entry.source_path.clone(),
            source: entry.source.clone(),
            hash: entry.hash.clone(),
            targets: installed_targets,
            installed_at: entry.installed_at.clone(),
            status: if *ok {
                "ok".to_string()
            } else {
                "drift".to_string()
            },
            content: entry.content.clone(),
            audit: entry.audit.clone(),
            description: None,
            registry_skill_id: None,
            update_available: false,
            upstream_missing: false,
            latest_commit: None,
            latest_hash: None,
        });
    }
    output.sort_by(|a, b| cmp_names(&a.name, &b.name));
    Ok(output)
}

#[derive(Clone, Debug)]
pub struct RemoveSkillOptions {
    pub home: String,
    pub name: String,
    pub target_ids: Vec<String>,
    pub yes: bool,
}

pub(crate) fn install_name_for(entry: &LockEntry, target_id: &str) -> String {
    entry
        .installed_as
        .as_ref()
        .and_then(|map| map.get(target_id))
        .cloned()
        .unwrap_or_else(|| entry.name.clone())
}

pub(crate) fn install_dir_for_entry(
    entry: &LockEntry,
    target_id: &str,
    target: Option<&TargetDefinition>,
    home: &str,
    config: &crate::types::SkillpackConfig,
) -> Option<String> {
    let install_name = install_name_for(entry, target_id);
    if let Some(recorded) = entry
        .installed_paths
        .as_ref()
        .and_then(|map| map.get(target_id))
    {
        if !recorded.trim().is_empty() {
            let file_name = Path::new(recorded)
                .file_name()
                .and_then(|value| value.to_str())
                .unwrap_or("");
            if file_name.eq_ignore_ascii_case(&install_name) {
                return Some(recorded.clone());
            }
        }
    }
    let target = target?;
    let skills_dir = resolve_skills_dir(target, home, config);
    Some(
        Path::new(&skills_dir)
            .join(install_name)
            .to_string_lossy()
            .to_string(),
    )
}

async fn remove_path_checked(path: &str) -> Result<(), String> {
    match fs::symlink_metadata(path).await {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(format!("cannot access {path}: {error}")),
        Ok(metadata) => {
            let result = if metadata.is_dir() {
                fs::remove_dir_all(path).await
            } else {
                fs::remove_file(path).await
            };
            if let Err(error) = result {
                return Err(format!("could not remove {path}: {error}"));
            }
            if fs::symlink_metadata(path).await.is_ok() {
                return Err(format!("{path} still exists after removal"));
            }
            Ok(())
        }
    }
}

fn normalize_path_key(value: &str) -> String {
    value
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_lowercase()
}

async fn prune_cache_with_lock(
    home: &str,
    lock: &LockFile,
) -> AppResult<(Vec<String>, Vec<String>)> {
    let referenced: Vec<String> = lock
        .skills
        .values()
        .map(|entry| normalize_path_key(&entry.source_path))
        .collect();
    let cache_dir = Path::new(home)
        .join(".skillpack")
        .join("cache")
        .join("sources");
    let mut removed = Vec::new();
    let mut warnings = Vec::new();
    let mut entries = match fs::read_dir(&cache_dir).await {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok((removed, warnings))
        }
        Err(error) => return Err(error.into()),
    };
    while let Some(entry) = entries.next_entry().await? {
        if !entry
            .file_type()
            .await
            .map(|kind| kind.is_dir())
            .unwrap_or(false)
        {
            continue;
        }
        let path = entry.path();
        let path_string = path.to_string_lossy().to_string();
        let key = normalize_path_key(&path_string);
        let prefix = format!("{key}/");
        let used = referenced
            .iter()
            .any(|source| source == &key || source.starts_with(&prefix));
        if used {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        match fs::remove_dir_all(&path).await {
            Ok(()) => removed.push(name),
            Err(error) => warnings.push(format!("could not remove cache {path_string}: {error}")),
        }
    }
    removed.sort();
    Ok((removed, warnings))
}

pub async fn prune_unreferenced_source_cache(home: &str) -> AppResult<(Vec<String>, Vec<String>)> {
    let lock = read_lock(home).await?;
    prune_cache_with_lock(home, &lock).await
}

pub async fn remove_skill(options: RemoveSkillOptions) -> AppResult<RemoveSkillResult> {
    let home = options.home.clone();
    with_process_lock(&home, None, || remove_skill_unlocked(options)).await
}

async fn remove_skill_unlocked(options: RemoveSkillOptions) -> AppResult<RemoveSkillResult> {
    if !options.yes {
        return Err(AppError::conflict(
            "remove requires --yes or an explicit confirmation",
        ));
    }
    let config = load_config(&options.home).await?;
    let mut lock = read_lock(&options.home).await?;
    let Some(original) = lock.skills.get(&options.name).cloned() else {
        return Err(AppError::invalid_skill(format!(
            "skill not installed: {}",
            options.name
        )));
    };
    let mut entry = original.clone();
    let targets = all_targets(&config);
    let mut results: Vec<RemoveTargetResult> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();
    let mut removed_any = false;

    for target_id in &options.target_ids {
        let target = targets.iter().find(|item| &item.id == target_id);
        let install_name = install_name_for(&entry, target_id);
        let recorded_path = entry
            .installed_paths
            .as_ref()
            .and_then(|map| map.get(target_id))
            .cloned();
        let path = install_dir_for_entry(&entry, target_id, target, &options.home, &config);

        if let Some(target) = target {
            if target
                .protected_names
                .iter()
                .any(|name| name == &install_name)
            {
                results.push(RemoveTargetResult {
                    target_id: target_id.clone(),
                    install_name: Some(install_name),
                    path,
                    ok: false,
                    message: "protected target name; not removed".to_string(),
                });
                continue;
            }
        }

        let Some(path_string) = path else {
            // Target was removed from config and no recorded path exists.
            let notice =
                format!("target {target_id} is no longer configured; cleared its tracking entry");
            warnings.push(notice.clone());
            if let Some(map) = entry.installed_as.as_mut() {
                map.remove(target_id);
            }
            if let Some(map) = entry.installed_paths.as_mut() {
                map.remove(target_id);
            }
            entry.targets.retain(|id| id != target_id);
            removed_any = true;
            results.push(RemoveTargetResult {
                target_id: target_id.clone(),
                install_name: Some(install_name),
                path: None,
                ok: true,
                message: notice,
            });
            continue;
        };

        if target.is_none() && recorded_path.is_none() {
            let notice =
                format!("target {target_id} is no longer configured; cleared its tracking entry");
            warnings.push(notice.clone());
            if let Some(map) = entry.installed_as.as_mut() {
                map.remove(target_id);
            }
            entry.targets.retain(|id| id != target_id);
            removed_any = true;
            results.push(RemoveTargetResult {
                target_id: target_id.clone(),
                install_name: Some(install_name),
                path: None,
                ok: true,
                message: notice,
            });
            continue;
        }

        match remove_path_checked(&path_string).await {
            Ok(()) => {
                if let Some(map) = entry.installed_as.as_mut() {
                    map.remove(target_id);
                }
                if let Some(map) = entry.installed_paths.as_mut() {
                    map.remove(target_id);
                }
                entry.targets.retain(|id| id != target_id);
                removed_any = true;
                results.push(RemoveTargetResult {
                    target_id: target_id.clone(),
                    install_name: Some(install_name),
                    path: Some(path_string),
                    ok: true,
                    message: "removed".to_string(),
                });
            }
            Err(message) => {
                results.push(RemoveTargetResult {
                    target_id: target_id.clone(),
                    install_name: Some(install_name),
                    path: Some(path_string),
                    ok: false,
                    message,
                });
            }
        }
    }

    let ok = results.iter().all(|item| item.ok);
    let mut lock_removed = false;
    if removed_any {
        if entry.targets.is_empty()
            && entry
                .installed_as
                .as_ref()
                .map(|map| map.is_empty())
                .unwrap_or(true)
            && entry
                .installed_paths
                .as_ref()
                .map(|map| map.is_empty())
                .unwrap_or(true)
        {
            lock.skills.remove(&options.name);
            lock_removed = true;
        } else {
            if entry
                .installed_as
                .as_ref()
                .map(|map| map.is_empty())
                .unwrap_or(false)
            {
                entry.installed_as = None;
            }
            if entry
                .installed_paths
                .as_ref()
                .map(|map| map.is_empty())
                .unwrap_or(false)
            {
                entry.installed_paths = None;
            }
            lock.skills.insert(options.name.clone(), entry);
        }
        write_lock(&options.home, &lock).await?;
    }

    let mut cache_cleaned = Vec::new();
    if lock_removed {
        match prune_cache_with_lock(&options.home, &lock).await {
            Ok((removed, cache_warnings)) => {
                cache_cleaned = removed;
                warnings.extend(cache_warnings);
            }
            Err(error) => warnings.push(format!("cache cleanup failed: {}", error.message)),
        }
    }

    Ok(RemoveSkillResult {
        name: options.name,
        ok,
        targets: results,
        warnings,
        lock_removed,
        cache_cleaned,
    })
}

#[derive(Clone, Debug)]
pub struct SyncSkillRequest {
    pub name: String,
    pub target_ids: Vec<String>,
}

#[derive(Clone, Debug, Default)]
pub struct SyncOptions {
    pub home: String,
    pub target_ids: Option<Vec<String>>,
    pub skills: Option<Vec<SyncSkillRequest>>,
    pub check: bool,
}

pub async fn sync_skills(options: SyncOptions) -> AppResult<Vec<SyncResult>> {
    let config = load_config(&options.home).await?;
    let lock = read_lock(&options.home).await?;
    let targets = all_targets(&config);
    let mut results = Vec::new();
    let requested: Option<BTreeMap<String, Vec<String>>> = options.skills.as_ref().map(|list| {
        list.iter()
            .map(|item| (item.name.clone(), item.target_ids.clone()))
            .collect()
    });
    let legacy_targets = options.target_ids.clone().unwrap_or_default();

    for (name, entry) in &lock.skills {
        if let Some(requested) = &requested {
            if !requested.contains_key(name) {
                continue;
            }
        }
        let requested_targets: Vec<String> = match &requested {
            Some(requested) => requested.get(name).cloned().unwrap_or_default(),
            None => legacy_targets.clone(),
        };
        if !options.check {
            let source_changed = inspect_skill(&entry.source_path)
                .await
                .map(|source| source.hash != entry.hash)
                .unwrap_or(false);
            if source_changed {
                let mut drifted = BTreeMap::new();
                for target_id in &entry.targets {
                    drifted.insert(
                        target_id.clone(),
                        target_drifted(
                            entry,
                            name,
                            target_id,
                            &targets,
                            &options.home,
                            &config,
                        )
                        .await,
                    );
                }
                match add_skill(InstallOptions {
                    home: options.home.clone(),
                    source_path: entry.source_path.clone(),
                    source: Some(entry.source.clone()),
                    target_ids: entry.targets.clone(),
                    force: true,
                    dry_run: false,
                    link: false,
                    content: None,
                })
                .await
                {
                    Ok(install_results) => {
                        for result in install_results {
                            results.push(SyncResult {
                                name: name.clone(),
                                target_id: result.target_id.clone(),
                                ok: result.ok,
                                message: result.message,
                                drift: drifted
                                    .get(&result.target_id)
                                    .copied()
                                    .unwrap_or(false),
                            });
                        }
                    }
                    Err(error) => {
                        for target_id in &entry.targets {
                            results.push(SyncResult {
                                name: name.clone(),
                                target_id: target_id.clone(),
                                ok: false,
                                message: error.message.clone(),
                                drift: drifted.get(target_id).copied().unwrap_or(false),
                            });
                        }
                    }
                }
                continue;
            }
        }
        for target_id in requested_targets {
            if !entry.targets.contains(&target_id) {
                continue;
            }
            let Some(target) = targets.iter().find(|item| item.id == target_id) else {
                continue;
            };
            let skills_dir = resolve_skills_dir(target, &options.home, &config);
            let install_name = entry
                .installed_as
                .as_ref()
                .and_then(|map| map.get(&target_id))
                .cloned()
                .unwrap_or_else(|| name.clone());
            let dir = std::path::Path::new(&skills_dir).join(&install_name);
            let up_to_date = match hash_skill_dir(&dir.to_string_lossy()).await {
                Ok(hash) => hash == entry.hash,
                Err(_) => false,
            };
            if options.check {
                results.push(SyncResult {
                    name: name.clone(),
                    target_id: target_id.clone(),
                    ok: up_to_date,
                    message: if up_to_date {
                        "up to date".to_string()
                    } else {
                        "needs sync".to_string()
                    },
                    drift: !up_to_date,
                });
                continue;
            }
            match add_skill(InstallOptions {
                home: options.home.clone(),
                source_path: entry.source_path.clone(),
                source: Some(entry.source.clone()),
                target_ids: vec![target_id.clone()],
                force: true,
                dry_run: false,
                link: false,
                content: None,
            })
            .await
            {
                Ok(install_results) => {
                    for result in install_results {
                        results.push(SyncResult {
                            name: name.clone(),
                            target_id: result.target_id,
                            ok: result.ok,
                            message: result.message,
                            drift: !up_to_date,
                        });
                    }
                }
                Err(error) => {
                    let remote = entry.source.is_github();
                    results.push(SyncResult {
                        name: name.clone(),
                        target_id: target_id.clone(),
                        ok: false,
                        message: if remote {
                            format!(
                                "source cache missing or unreadable; refresh the registry and retry ({})",
                                error.message
                            )
                        } else {
                            error.message
                        },
                        drift: !up_to_date,
                    });
                }
            }
        }
    }

    if let Some(requested) = &requested {
        for (name, target_ids) in requested {
            if lock.skills.contains_key(name) {
                continue;
            }
            for target_id in target_ids {
                results.push(SyncResult {
                    name: name.clone(),
                    target_id: target_id.clone(),
                    ok: false,
                    message: "skill not installed".to_string(),
                    drift: false,
                });
            }
        }
    }

    Ok(results)
}
