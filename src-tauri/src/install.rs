use crate::config::load_config;
use crate::error::{AppError, AppResult};
use crate::fs_utils::{copy_dir_atomic, hash_skill_dir};
use crate::lockfile::{read_lock, write_lock};
use crate::manifest::validate_skill_dir;
use crate::process_lock::with_process_lock;
use crate::targets::{all_targets, resolve_skills_dir};
use crate::types::{ContentProfile, InstallResult, LockEntry, LockFile, LockSource, SkillSource};
use crate::util::now_iso;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::Path;
use tokio::fs;

#[derive(Clone, Debug, Default)]
pub struct InstallOptions {
    pub home: String,
    pub source_path: String,
    pub source: Option<LockSource>,
    pub target_ids: Vec<String>,
    pub force: bool,
    pub dry_run: bool,
    pub link: bool,
    pub content: Option<ContentProfile>,
}

pub async fn inspect_skill(source_path: &str) -> AppResult<SkillSource> {
    let manifest = validate_skill_dir(source_path).await?;
    Ok(SkillSource {
        path: source_path.to_string(),
        name: manifest.name,
        description: manifest.description,
        hash: hash_skill_dir(source_path).await?,
    })
}

pub fn short_hash(input: &str) -> String {
    let mut hash = Sha256::new();
    hash.update(input.as_bytes());
    hex::encode(hash.finalize())[..8].to_string()
}

pub(crate) fn resolve_lock_key(
    lock: &LockFile,
    skill_name: &str,
    skill_hash: &str,
    identity: &str,
) -> String {
    if let Some(same_name) = lock.skills.get(skill_name) {
        if same_name.hash != skill_hash
            && identity_of(Some(&same_name.source), &same_name.source_path) != identity
        {
            return format!("{skill_name}--{}", short_hash(identity));
        }
    }
    skill_name.to_string()
}

async fn path_exists(path: &Path) -> bool {
    fs::metadata(path).await.is_ok()
}

async fn resolve_install_name(
    skills_dir: &str,
    skill_name: &str,
    hash: &str,
    source_key: &str,
) -> AppResult<(String, bool)> {
    let destination = Path::new(skills_dir).join(skill_name);
    if !path_exists(&destination).await {
        return Ok((skill_name.to_string(), false));
    }
    let existing_hash = hash_skill_dir(&destination.to_string_lossy()).await.ok();
    if existing_hash.as_deref() == Some(hash) {
        return Ok((skill_name.to_string(), false));
    }
    Ok((format!("{skill_name}--{}", short_hash(source_key)), true))
}

fn previous_install_name(existing: Option<&LockEntry>, target_id: &str) -> Option<String> {
    let entry = existing?;
    if let Some(name) = entry
        .installed_as
        .as_ref()
        .and_then(|map| map.get(target_id))
        .filter(|name| !name.is_empty())
    {
        return Some(name.clone());
    }
    let recorded = entry
        .installed_paths
        .as_ref()
        .and_then(|map| map.get(target_id))?;
    let name = Path::new(recorded).file_name().and_then(|value| value.to_str())?;
    (!name.is_empty()).then(|| name.to_string())
}

async fn materialize(source_dir: &str, destination: &str, mode: &str) -> AppResult<String> {
    let dest = Path::new(destination);
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).await?;
    }
    if mode == "symlink" {
        #[cfg(windows)]
        {
            if std::os::windows::fs::symlink_dir(source_dir, destination).is_ok() {
                return Ok("symlink".to_string());
            }
        }
        #[cfg(not(windows))]
        {
            if std::os::unix::fs::symlink(source_dir, destination).is_ok() {
                return Ok("symlink".to_string());
            }
        }
    }
    copy_dir_atomic(source_dir, destination).await?;
    Ok("copy".to_string())
}

fn identity_of(source: Option<&LockSource>, source_path: &str) -> String {
    match source {
        Some(LockSource::Github { repo, path, .. }) => format!("{repo}/{path}"),
        _ => source_path.to_string(),
    }
}

pub async fn add_skill(options: InstallOptions) -> AppResult<Vec<InstallResult>> {
    let home = options.home.clone();
    with_process_lock(&home, None, || add_skill_unlocked(options)).await
}

async fn add_skill_unlocked(options: InstallOptions) -> AppResult<Vec<InstallResult>> {
    let config = load_config(&options.home).await?;
    let skill = inspect_skill(&options.source_path).await?;
    let mut lock = read_lock(&options.home).await?;
    let identity = identity_of(options.source.as_ref(), &options.source_path);
    let lock_key = resolve_lock_key(&lock, &skill.name, &skill.hash, &identity);
    let existing = lock.skills.get(&lock_key).cloned();
    if let Some(existing) = &existing {
        if existing.hash != skill.hash && !options.force {
            return Err(AppError::conflict(format!(
                "skill {} changed; use --force to replace it",
                skill.name
            )));
        }
    }

    let mut results = Vec::new();
    let mut successful_targets: Vec<String> = Vec::new();
    let mut installed_as: BTreeMap<String, String> = BTreeMap::new();
    let mut installed_paths: BTreeMap<String, String> = BTreeMap::new();
    let targets = all_targets(&config);
    let replacing = existing
        .as_ref()
        .map(|item| item.hash != skill.hash)
        .unwrap_or(false);
    let mut effective_targets: Vec<String> = Vec::new();
    if replacing {
        if let Some(existing_entry) = &existing {
            effective_targets.extend(existing_entry.targets.iter().cloned());
        }
    }
    for target_id in &options.target_ids {
        if !effective_targets.contains(target_id) {
            effective_targets.push(target_id.clone());
        }
    }

    for target_id in &effective_targets {
        let Some(target) = targets.iter().find(|item| &item.id == target_id) else {
            results.push(InstallResult {
                target_id: target_id.clone(),
                ok: false,
                action: "failed".to_string(),
                message: "unknown target".to_string(),
                install_name: None,
                renamed: None,
                skill_id: None,
                skill_name: None,
            });
            continue;
        };
        let skills_dir = resolve_skills_dir(target, &options.home, &config);
        if target
            .protected_names
            .iter()
            .any(|name| name == &skill.name)
        {
            results.push(InstallResult {
                target_id: target_id.clone(),
                ok: false,
                action: "failed".to_string(),
                message: "protected target name".to_string(),
                install_name: None,
                renamed: None,
                skill_id: None,
                skill_name: None,
            });
            continue;
        }
        let (install_name, renamed) = match options
            .force
            .then(|| previous_install_name(existing.as_ref(), &target_id))
            .flatten()
        {
            Some(previous) => {
                let renamed = previous != skill.name;
                (previous, renamed)
            }
            None => {
                resolve_install_name(&skills_dir, &skill.name, &skill.hash, &identity).await?
            }
        };
        let destination = Path::new(&skills_dir).join(&install_name);
        let already_installed = existing
            .as_ref()
            .map(|entry| entry.hash == skill.hash && entry.targets.contains(target_id))
            .unwrap_or(false);
        if already_installed && !options.force {
            results.push(InstallResult {
                target_id: target_id.clone(),
                ok: true,
                action: "skipped".to_string(),
                message: "already installed with the same hash".to_string(),
                install_name: Some(install_name),
                renamed: Some(renamed),
                skill_id: None,
                skill_name: None,
            });
            continue;
        }
        if options.dry_run {
            results.push(InstallResult {
                target_id: target_id.clone(),
                ok: true,
                action: "skipped".to_string(),
                message: format!("would install to {}", destination.to_string_lossy()),
                install_name: Some(install_name),
                renamed: Some(renamed),
                skill_id: None,
                skill_name: None,
            });
            continue;
        }
        if !options.force && path_exists(&destination).await {
            results.push(InstallResult {
                target_id: target_id.clone(),
                ok: true,
                action: "skipped".to_string(),
                message: "destination exists".to_string(),
                install_name: Some(install_name),
                renamed: Some(renamed),
                skill_id: None,
                skill_name: None,
            });
            continue;
        }
        let destination_string = destination.to_string_lossy().to_string();
        match materialize(
            &options.source_path,
            &destination_string,
            if options.link { "symlink" } else { "copy" },
        )
        .await
        {
            Ok(_) => {
                results.push(InstallResult {
                    target_id: target_id.clone(),
                    ok: true,
                    action: "installed".to_string(),
                    message: destination_string.clone(),
                    install_name: Some(install_name.clone()),
                    renamed: Some(renamed),
                    skill_id: None,
                    skill_name: None,
                });
                successful_targets.push(target_id.clone());
                installed_as.insert(target_id.clone(), install_name);
                installed_paths.insert(target_id.clone(), destination_string.clone());
            }
            Err(error) => {
                results.push(InstallResult {
                    target_id: target_id.clone(),
                    ok: false,
                    action: "failed".to_string(),
                    message: error.message,
                    install_name: None,
                    renamed: None,
                    skill_id: None,
                    skill_name: None,
                });
            }
        }
    }

    if !options.dry_run && !successful_targets.is_empty() {
        let (merged_targets, merged_installed_as, merged_installed_paths) = if replacing {
            (
                successful_targets.clone(),
                installed_as.clone(),
                installed_paths.clone(),
            )
        } else {
            let mut merged_targets = existing
                .as_ref()
                .map(|entry| entry.targets.clone())
                .unwrap_or_default();
            for target in &successful_targets {
                if !merged_targets.contains(target) {
                    merged_targets.push(target.clone());
                }
            }
            let mut merged_installed_as = existing
                .as_ref()
                .and_then(|entry| entry.installed_as.clone())
                .unwrap_or_default();
            for (target, name) in &installed_as {
                merged_installed_as.insert(target.clone(), name.clone());
            }
            let mut merged_installed_paths = existing
                .as_ref()
                .and_then(|entry| entry.installed_paths.clone())
                .unwrap_or_default();
            for (target, path) in &installed_paths {
                merged_installed_paths.insert(target.clone(), path.clone());
            }
            (merged_targets, merged_installed_as, merged_installed_paths)
        };
        let source = options.source.clone().unwrap_or_else(|| LockSource::Local {
            path: options.source_path.clone(),
        });
        let content = options
            .content
            .clone()
            .or_else(|| existing.as_ref().and_then(|entry| entry.content.clone()));
        lock.skills.insert(
            lock_key,
            crate::types::LockEntry {
                name: skill.name.clone(),
                source_path: options.source_path.clone(),
                source,
                hash: skill.hash.clone(),
                targets: merged_targets,
                installed_at: now_iso(),
                installed_as: Some(merged_installed_as),
                installed_paths: Some(merged_installed_paths),
                content,
                audit: existing.as_ref().and_then(|entry| entry.audit.clone()),
            },
        );
        write_lock(&options.home, &lock).await?;
    }

    Ok(results)
}
