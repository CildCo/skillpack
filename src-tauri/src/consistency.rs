use crate::config::load_config;
use crate::error::AppResult;
use crate::fs_utils::hash_skill_dir;
use crate::lockfile::read_lock;
use crate::operations::install_dir_for_entry;
use crate::targets::all_targets;
use crate::util::now_iso;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use std::path::Path;
use tokio::fs;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsistencyIssue {
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    pub message: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsistencyReport {
    pub ok: bool,
    pub checked_at: String,
    pub lock_skills: usize,
    pub lock_packages: usize,
    pub source_cache_dirs: usize,
    pub issues: Vec<ConsistencyIssue>,
}

fn short_hash_prefix(value: &str) -> String {
    value.chars().take(12).collect()
}

fn normalize_key(value: &str) -> String {
    value
        .replace("\\", "/")
        .trim_end_matches('/')
        .to_lowercase()
}

fn push_issue(
    issues: &mut Vec<ConsistencyIssue>,
    kind: &str,
    path: Option<String>,
    message: impl Into<String>,
) {
    issues.push(ConsistencyIssue {
        kind: kind.to_string(),
        path,
        message: message.into(),
    });
}

fn collect_marker_strings(value: &Value, marker: &str, out: &mut HashSet<String>) {
    match value {
        Value::String(text) => {
            let normalized = normalize_key(text);
            if normalized.contains(marker) {
                out.insert(normalized);
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_marker_strings(item, marker, out);
            }
        }
        Value::Object(map) => {
            for item in map.values() {
                collect_marker_strings(item, marker, out);
            }
        }
        _ => {}
    }
}

fn has_unregistered_skillpack_hook(
    value: &Value,
    marker: &str,
    registered: &HashSet<String>,
) -> bool {
    match value {
        Value::String(text) => {
            let normalized = normalize_key(text);
            normalized.contains(marker) && !registered.contains(&normalized)
        }
        Value::Array(items) => items
            .iter()
            .any(|item| has_unregistered_skillpack_hook(item, marker, registered)),
        Value::Object(map) => map
            .values()
            .any(|item| has_unregistered_skillpack_hook(item, marker, registered)),
        _ => false,
    }
}

pub async fn check_consistency(home: &str) -> AppResult<ConsistencyReport> {
    let config = load_config(home).await?;
    let lock = read_lock(home).await?;
    let targets = all_targets(&config);
    let mut issues = Vec::new();
    let mut referenced_sources: Vec<String> = Vec::new();

    for (name, entry) in &lock.skills {
        referenced_sources.push(normalize_key(&entry.source_path));
        if entry.targets.is_empty() {
            push_issue(
                &mut issues,
                "empty-target-list",
                None,
                format!("{name}: lock entry has no installed targets"),
            );
        }
        for target_id in &entry.targets {
            let target = targets.iter().find(|item| &item.id == target_id);
            match install_dir_for_entry(entry, target_id, target, home, &config) {
                Some(path) => match fs::metadata(&path).await {
                    Ok(metadata) if metadata.is_dir() => match hash_skill_dir(&path).await {
                        Ok(actual) if actual == entry.hash => {}
                        Ok(actual) => push_issue(
                            &mut issues,
                            "skill-hash-mismatch",
                            Some(path.clone()),
                            format!(
                                "{name}: installed files for {target_id} do not match the lock hash (expected {}, got {})",
                                short_hash_prefix(&entry.hash),
                                short_hash_prefix(&actual)
                            ),
                        ),
                        Err(error) => push_issue(
                            &mut issues,
                            "skill-hash-mismatch",
                            Some(path.clone()),
                            format!(
                                "{name}: could not hash installed files for {target_id}: {}",
                                error.message
                            ),
                        ),
                    },
                    Ok(_) => push_issue(
                        &mut issues,
                        "not-a-directory",
                        Some(path),
                        format!("{name}: installed path for {target_id} is not a directory"),
                    ),
                    Err(_) => push_issue(
                        &mut issues,
                        "missing-skill-dir",
                        Some(path),
                        format!("{name}: installed folder for {target_id} is missing"),
                    ),
                },
                None => push_issue(
                    &mut issues,
                    "missing-target",
                    None,
                    format!(
                        "{name}: target {target_id} is not configured and has no recorded path"
                    ),
                ),
            }
        }
    }

    let mut known_runtime_dirs: Vec<String> = Vec::new();
    for (package_id, record) in lock.packages.iter().flatten() {
        for file in &record.files {
            if fs::metadata(&file.path).await.is_err() {
                push_issue(
                    &mut issues,
                    "missing-component-file",
                    Some(file.path.clone()),
                    format!("{package_id}: component file is missing"),
                );
            }
        }
        if !record.runtime_path.is_empty() && fs::metadata(&record.runtime_path).await.is_err() {
            push_issue(
                &mut issues,
                "missing-runtime-dir",
                Some(record.runtime_path.clone()),
                format!("{package_id}: runtime folder is missing"),
            );
        }
        if !record.runtime_path.is_empty() {
            known_runtime_dirs.push(normalize_key(&record.runtime_path));
        }
    }

    let packages_dir = Path::new(home).join(".skillpack").join("packages");
    let mut runtime_count = 0usize;
    if let Ok(mut entries) = fs::read_dir(&packages_dir).await {
        while let Ok(Some(entry)) = entries.next_entry().await {
            if !entry
                .file_type()
                .await
                .map(|kind| kind.is_dir())
                .unwrap_or(false)
            {
                continue;
            }
            runtime_count += 1;
            let path = entry.path();
            let key = normalize_key(&path.to_string_lossy());
            if !known_runtime_dirs.iter().any(|known| known == &key) {
                push_issue(
                    &mut issues,
                    "orphan-runtime-dir",
                    Some(path.to_string_lossy().to_string()),
                    "runtime folder is not referenced by any installed package",
                );
            }
        }
    }

    let cache_dir = Path::new(home)
        .join(".skillpack")
        .join("cache")
        .join("sources");
    let mut source_cache_dirs = 0usize;
    if let Ok(mut entries) = fs::read_dir(&cache_dir).await {
        while let Ok(Some(entry)) = entries.next_entry().await {
            if !entry
                .file_type()
                .await
                .map(|kind| kind.is_dir())
                .unwrap_or(false)
            {
                continue;
            }
            source_cache_dirs += 1;
            let path = entry.path();
            let key = normalize_key(&path.to_string_lossy());
            let prefix = format!("{key}/");
            let used = referenced_sources
                .iter()
                .any(|source| source == &key || source.starts_with(&prefix));
            if !used {
                push_issue(
                    &mut issues,
                    "unused-source-cache",
                    Some(path.to_string_lossy().to_string()),
                    "downloaded source cache is not referenced by installed skills",
                );
            }
        }
    }

    let settings_path = Path::new(home).join(".claude").join("settings.json");
    if fs::metadata(&settings_path).await.is_ok() {
        match fs::read_to_string(&settings_path).await {
            Ok(raw) => match serde_json::from_str::<Value>(&raw) {
                Ok(value) => {
                    let marker = normalize_key(
                        &Path::new(home)
                            .join(".skillpack")
                            .join("packages")
                            .to_string_lossy(),
                    );
                    let settings_key = normalize_key(&settings_path.to_string_lossy());
                    let mut registered_hooks = HashSet::new();
                    for record in lock
                        .packages
                        .as_ref()
                        .into_iter()
                        .flat_map(|packages| packages.values())
                    {
                        let Some(hooks) = &record.hooks else {
                            continue;
                        };
                        if normalize_key(&hooks.settings_path) != settings_key {
                            continue;
                        }
                        for items in hooks.added.values() {
                            for item in items {
                                collect_marker_strings(item, &marker, &mut registered_hooks);
                            }
                        }
                    }
                    if has_unregistered_skillpack_hook(&value, &marker, &registered_hooks) {
                        push_issue(
                            &mut issues,
                            "leftover-hook",
                            Some(settings_path.to_string_lossy().to_string()),
                            "Claude settings.json still references a skillpack runtime hook",
                        );
                    }
                }
                Err(_) => push_issue(
                    &mut issues,
                    "settings-unreadable",
                    Some(settings_path.to_string_lossy().to_string()),
                    "Claude settings.json could not be parsed",
                ),
            },
            Err(error) => push_issue(
                &mut issues,
                "settings-unreadable",
                Some(settings_path.to_string_lossy().to_string()),
                format!("Claude settings.json could not be read: {error}"),
            ),
        }
    }

    let backups = hook_backups(&settings_path).await;
    if backups.len() > 1 {
        push_issue(
            &mut issues,
            "extra-hook-backups",
            Some(settings_path.to_string_lossy().to_string()),
            format!("{} old hook backup files remain", backups.len()),
        );
    }

    let _ = runtime_count;
    Ok(ConsistencyReport {
        ok: issues.is_empty(),
        checked_at: now_iso(),
        lock_skills: lock.skills.len(),
        lock_packages: lock.packages.as_ref().map(|items| items.len()).unwrap_or(0),
        source_cache_dirs,
        issues,
    })
}

async fn hook_backups(settings_path: &Path) -> Vec<String> {
    let Some(parent) = settings_path.parent() else {
        return Vec::new();
    };
    let Some(file_name) = settings_path.file_name().and_then(|value| value.to_str()) else {
        return Vec::new();
    };
    let prefix = format!("{file_name}.skillpack-");
    let mut backups = Vec::new();
    if let Ok(mut entries) = fs::read_dir(parent).await {
        while let Ok(Some(entry)) = entries.next_entry().await {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with(&prefix) && name.ends_with(".bak") {
                backups.push(entry.path().to_string_lossy().to_string());
            }
        }
    }
    backups.sort();
    backups
}
