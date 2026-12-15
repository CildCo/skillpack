use crate::components::{
    component_support, copy_component_files, copy_package_runtime, install_hooks,
    plan_component_files, read_hooks_manifest, remove_component_files, uninstall_hooks,
};
use crate::error::AppResult;
use crate::lockfile::{read_lock, write_lock};
use crate::process_lock::with_process_lock;
use crate::sources::acquire_skill_default;
use crate::types::{
    ComponentPreview, ComponentStatus, InstallComponentsHooksResult, InstallComponentsResult,
    InstallComponentsUnsupported, LockedComponentFile, LockedHooks, LockedPackage, RegistryEntry,
};
use crate::util::now_iso;
use std::collections::{BTreeMap, HashMap};
use tokio::fs;

pub async fn preview_package_components(entry: &RegistryEntry) -> ComponentPreview {
    let mut hosts = BTreeMap::new();
    for target_id in ["claude", "codex", "opencode", "gemini", "grok", "pi"] {
        hosts.insert(target_id.to_string(), component_support(target_id));
    }
    ComponentPreview {
        commands: entry.components.as_ref().map(|c| c.commands).unwrap_or(0),
        agents: entry.components.as_ref().map(|c| c.agents).unwrap_or(0),
        hooks: entry
            .hook_preview
            .clone()
            .unwrap_or_default()
            .into_iter()
            .map(|hook| crate::types::ComponentHookPreview {
                event: hook.event,
                commands: hook.commands,
            })
            .collect(),
        hosts,
    }
}

fn merge_files(
    previous: Option<&Vec<LockedComponentFile>>,
    next: &[LockedComponentFile],
) -> Vec<LockedComponentFile> {
    let mut map: HashMap<String, LockedComponentFile> = HashMap::new();
    let mut order: Vec<String> = Vec::new();
    for file in previous
        .into_iter()
        .flat_map(|list| list.iter())
        .chain(next.iter())
    {
        let key = format!("{}:{}", file.target_id, file.path);
        if !map.contains_key(&key) {
            order.push(key.clone());
        }
        map.insert(key, file.clone());
    }
    order
        .into_iter()
        .filter_map(|key| map.remove(&key))
        .collect()
}

#[derive(Clone, Debug)]
pub struct InstallComponentsOptions {
    pub home: String,
    pub entry: RegistryEntry,
    pub target_ids: Vec<String>,
    pub include_hooks: bool,
}

pub async fn install_package_components(
    options: InstallComponentsOptions,
) -> AppResult<InstallComponentsResult> {
    let acquired = acquire_skill_default(&options.home, &options.entry).await?;
    let package_dir = acquired.dir;
    let home = options.home.clone();
    with_process_lock(&home, None, || {
        apply_package_components(options, package_dir)
    })
    .await
}

async fn apply_package_components(
    options: InstallComponentsOptions,
    package_dir: String,
) -> AppResult<InstallComponentsResult> {
    let runtime_path = copy_package_runtime(&options.home, &options.entry.id, &package_dir).await?;
    let mut files: Vec<LockedComponentFile> = Vec::new();
    let mut unsupported: Vec<InstallComponentsUnsupported> = Vec::new();
    for target_id in &options.target_ids {
        let support = component_support(target_id);
        if !support.commands && !support.agents {
            unsupported.push(InstallComponentsUnsupported {
                target_id: target_id.clone(),
                kinds: vec!["commands".to_string(), "agents".to_string()],
            });
            continue;
        }
        let (planned, planned_unsupported) =
            plan_component_files(&options.home, &options.entry.id, &package_dir, target_id).await?;
        copy_component_files(&package_dir, &planned).await?;
        files.extend(planned);
        if !planned_unsupported.is_empty() {
            unsupported.push(InstallComponentsUnsupported {
                target_id: target_id.clone(),
                kinds: planned_unsupported,
            });
        }
    }
    let mut warnings: Vec<String> = Vec::new();
    let mut hook_record: Option<InstallComponentsHooksResult> = None;
    if options.include_hooks {
        if !options.target_ids.iter().any(|id| id == "claude") {
            warnings.push("hooks can only be installed for Claude Code".to_string());
        } else {
            match read_hooks_manifest(&package_dir).await {
                None => warnings.push("this package has no hooks/hooks.json".to_string()),
                Some(manifest) => {
                    let installed = install_hooks(&options.home, &runtime_path, &manifest).await?;
                    hook_record = Some(InstallComponentsHooksResult {
                        events: installed.added.keys().cloned().collect(),
                        settings_path: installed.settings_path.clone(),
                        backup_path: installed.backup_path.clone(),
                        runtime_path: runtime_path.clone(),
                    });
                    let mut lock = read_lock(&options.home).await?;
                    let packages = lock.packages.get_or_insert_with(BTreeMap::new);
                    let previous = packages.get(&options.entry.id).cloned();
                    if let Some(previous_hooks) =
                        previous.as_ref().and_then(|record| record.hooks.as_ref())
                    {
                        uninstall_hooks(&previous_hooks.settings_path, &previous_hooks.added)
                            .await?;
                    }
                    let merged = merge_files(previous.as_ref().map(|record| &record.files), &files);
                    packages.insert(
                        options.entry.id.clone(),
                        LockedPackage {
                            id: options.entry.id.clone(),
                            entry_id: options.entry.id.clone(),
                            name: options.entry.name.clone(),
                            runtime_path,
                            files: merged,
                            hooks: Some(LockedHooks {
                                settings_path: installed.settings_path,
                                backup_path: installed.backup_path,
                                added: installed.added,
                            }),
                            installed_at: now_iso(),
                            source_commit: Some(options.entry.source.commit.clone()),
                            source_hash: Some(options.entry.hash.clone()),
                        },
                    );
                    write_lock(&options.home, &lock).await?;
                    return Ok(InstallComponentsResult {
                        files,
                        unsupported,
                        hooks: hook_record,
                        warnings,
                    });
                }
            }
        }
    }
    let mut lock = read_lock(&options.home).await?;
    let packages = lock.packages.get_or_insert_with(BTreeMap::new);
    let previous = packages.get(&options.entry.id).cloned();
    let merged = merge_files(previous.as_ref().map(|record| &record.files), &files);
    packages.insert(
        options.entry.id.clone(),
        LockedPackage {
            id: options.entry.id.clone(),
            entry_id: options.entry.id.clone(),
            name: options.entry.name.clone(),
            runtime_path,
            files: merged,
            hooks: previous.as_ref().and_then(|record| record.hooks.clone()),
            installed_at: now_iso(),
            source_commit: Some(options.entry.source.commit.clone()),
            source_hash: Some(options.entry.hash.clone()),
        },
    );
    write_lock(&options.home, &lock).await?;
    Ok(InstallComponentsResult {
        files,
        unsupported,
        hooks: hook_record,
        warnings,
    })
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemovePackageComponentsResult {
    pub removed: u32,
    pub hooks_removed: bool,
    pub runtime_removed: bool,
    pub warnings: Vec<String>,
}

pub async fn remove_package_components(
    home: &str,
    package_id: &str,
) -> AppResult<RemovePackageComponentsResult> {
    let home_owned = home.to_string();
    let package_id = package_id.to_string();
    with_process_lock(&home_owned, None, || {
        let home_owned = home_owned.clone();
        async move {
            let mut lock = read_lock(&home_owned).await?;
            let record = lock
                .packages
                .as_ref()
                .and_then(|packages| packages.get(&package_id))
                .cloned();
            let Some(record) = record else {
                return Ok(RemovePackageComponentsResult {
                    removed: 0,
                    hooks_removed: false,
                    runtime_removed: false,
                    warnings: Vec::new(),
                });
            };
            let file_outcome = remove_component_files(&record.files).await;
            let mut failures = file_outcome.failed.clone();
            let mut hooks_removed = false;
            if let Some(hooks) = &record.hooks {
                match uninstall_hooks(&hooks.settings_path, &hooks.added).await {
                    Ok(changed) => hooks_removed = changed,
                    Err(error) => failures.push((
                        hooks.settings_path.clone(),
                        format!("could not remove hooks: {}", error.message),
                    )),
                }
            }
            let mut runtime_removed = false;
            match fs::symlink_metadata(&record.runtime_path).await {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    runtime_removed = true;
                }
                Err(error) => failures.push((
                    record.runtime_path.clone(),
                    format!("cannot access runtime folder: {error}"),
                )),
                Ok(metadata) => {
                    let result = if metadata.is_dir() {
                        fs::remove_dir_all(&record.runtime_path).await
                    } else {
                        fs::remove_file(&record.runtime_path).await
                    };
                    match result {
                        Ok(()) => {
                            if fs::symlink_metadata(&record.runtime_path).await.is_ok() {
                                failures.push((
                                    record.runtime_path.clone(),
                                    "runtime folder still exists after removal".to_string(),
                                ));
                            } else {
                                runtime_removed = true;
                            }
                        }
                        Err(error) => failures.push((
                            record.runtime_path.clone(),
                            format!("could not remove runtime folder: {error}"),
                        )),
                    }
                }
            }
            if !failures.is_empty() {
                let detail = failures
                    .iter()
                    .map(|(path, message)| format!("{path}: {message}"))
                    .collect::<Vec<_>>()
                    .join("; ");
                return Err(crate::error::AppError::environment(format!(
                    "component removal incomplete: {detail}"
                )));
            }
            if let Some(packages) = lock.packages.as_mut() {
                packages.remove(&package_id);
            }
            write_lock(&home_owned, &lock).await?;
            let mut warnings = Vec::new();
            match crate::operations::prune_unreferenced_source_cache(&home_owned).await {
                Ok((_removed, cache_warnings)) => warnings.extend(cache_warnings),
                Err(error) => warnings.push(format!("cache cleanup failed: {}", error.message)),
            }
            Ok(RemovePackageComponentsResult {
                removed: file_outcome.removed,
                hooks_removed,
                runtime_removed,
                warnings,
            })
        }
    })
    .await
}

pub async fn component_status(home: &str, package_id: &str) -> AppResult<ComponentStatus> {
    let lock = read_lock(home).await?;
    let record = lock
        .packages
        .as_ref()
        .and_then(|packages| packages.get(package_id));
    match record {
        None => Ok(ComponentStatus {
            installed: false,
            commands: 0,
            agents: 0,
            hooks: Vec::new(),
            runtime_path: None,
        }),
        Some(record) => Ok(ComponentStatus {
            installed: true,
            commands: record
                .files
                .iter()
                .filter(|file| file.kind == "command")
                .count() as u32,
            agents: record
                .files
                .iter()
                .filter(|file| file.kind == "agent")
                .count() as u32,
            hooks: record
                .hooks
                .as_ref()
                .map(|hooks| hooks.added.keys().cloned().collect())
                .unwrap_or_default(),
            runtime_path: Some(record.runtime_path.clone()),
        }),
    }
}
