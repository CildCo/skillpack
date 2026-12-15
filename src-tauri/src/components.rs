use crate::error::{AppError, AppResult};
use crate::fs_utils::copy_dir_atomic;
use crate::types::{ComponentHookPreview, ComponentHostSupport, LockedComponentFile};
use crate::util::now_millis;
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use tokio::fs;

#[derive(Clone, Copy)]
enum Layout {
    Namespace,
    Flat,
}

struct TargetComponents {
    base: &'static str,
    commands: Option<(&'static str, Layout)>,
    agents: Option<(&'static str, Layout)>,
}

fn target_components(target_id: &str) -> Option<TargetComponents> {
    match target_id {
        "claude" => Some(TargetComponents {
            base: ".claude",
            commands: Some(("commands", Layout::Namespace)),
            agents: Some(("agents", Layout::Flat)),
        }),
        "codex" => Some(TargetComponents {
            base: ".codex",
            commands: Some(("prompts", Layout::Flat)),
            agents: None,
        }),
        "opencode" => Some(TargetComponents {
            base: ".config/opencode",
            commands: Some(("command", Layout::Flat)),
            agents: Some(("agent", Layout::Flat)),
        }),
        _ => None,
    }
}

pub fn component_support(target_id: &str) -> ComponentHostSupport {
    match target_components(target_id) {
        Some(support) => ComponentHostSupport {
            commands: support.commands.is_some(),
            agents: support.agents.is_some(),
            hooks: target_id == "claude",
        },
        None => ComponentHostSupport {
            commands: false,
            agents: false,
            hooks: target_id == "claude",
        },
    }
}

pub fn slug(value: &str) -> String {
    let mut out = String::new();
    let mut last_dash = false;
    for ch in value.to_lowercase().chars() {
        if ch.is_ascii_lowercase() || ch.is_ascii_digit() {
            out.push(ch);
            last_dash = false;
        } else if !last_dash && !out.is_empty() {
            out.push('-');
            last_dash = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    out.chars().take(80).collect()
}

async fn list_files(root: &str, sub: &str) -> Vec<String> {
    let root = PathBuf::from(root);
    let sub = sub.to_string();
    tokio::task::spawn_blocking(move || futures_lite_block(root, sub))
        .await
        .unwrap_or_default()
}

fn futures_lite_block(root: PathBuf, sub: String) -> Vec<String> {
    let mut result = Vec::new();
    fn walk(dir: &Path, prefix: &str, result: &mut Vec<String>) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let relative = if prefix.is_empty() {
                name.clone()
            } else {
                format!("{prefix}/{name}")
            };
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if file_type.is_dir() {
                walk(&entry.path(), &relative, result);
            } else if file_type.is_file() {
                result.push(relative);
            }
        }
    }
    walk(&root.join(&sub), "", &mut result);
    result.sort();
    result
}

fn destination_name(layout: Layout, package_slug: &str, relative_path: &str) -> String {
    match layout {
        Layout::Namespace => format!("{package_slug}/{relative_path}"),
        Layout::Flat => format!("{package_slug}__{}", relative_path.replace('/', "__")),
    }
}

pub async fn plan_component_files(
    home: &str,
    package_id: &str,
    package_dir: &str,
    target_id: &str,
) -> AppResult<(Vec<LockedComponentFile>, Vec<String>)> {
    let Some(support) = target_components(target_id) else {
        return Ok((
            Vec::new(),
            vec!["commands".to_string(), "agents".to_string()],
        ));
    };
    let package_slug = slug(package_id);
    let mut files = Vec::new();
    let mut unsupported = Vec::new();
    let plans: [(&str, &str, Option<(&str, Layout)>); 2] = [
        ("command", "commands", support.commands),
        ("agent", "agents", support.agents),
    ];
    for (kind, source_dir, config) in plans {
        let Some((dir, layout)) = config else {
            unsupported.push(if kind == "command" {
                "commands".to_string()
            } else {
                "agents".to_string()
            });
            continue;
        };
        for relative_path in list_files(package_dir, source_dir).await {
            let mut target = PathBuf::from(home);
            for segment in support.base.split('/') {
                target.push(segment);
            }
            target.push(dir);
            let name = destination_name(layout, &package_slug, &relative_path);
            for segment in name.split('/') {
                target.push(segment);
            }
            files.push(LockedComponentFile {
                target_id: target_id.to_string(),
                kind: kind.to_string(),
                source_relative: Some(relative_path),
                path: target.to_string_lossy().to_string(),
            });
        }
    }
    Ok((files, unsupported))
}

pub async fn copy_component_files(
    package_dir: &str,
    files: &[LockedComponentFile],
) -> AppResult<()> {
    for file in files {
        let source_dir = if file.kind == "command" {
            "commands"
        } else {
            "agents"
        };
        let Some(source_relative) = &file.source_relative else {
            continue;
        };
        let source = Path::new(package_dir)
            .join(source_dir)
            .join(source_relative);
        let destination = Path::new(&file.path);
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent).await?;
        }
        fs::copy(&source, destination).await?;
    }
    Ok(())
}

#[derive(Clone, Debug, Default)]
pub struct ComponentFileRemoval {
    pub removed: u32,
    pub failed: Vec<(String, String)>,
}

pub async fn remove_component_files(files: &[LockedComponentFile]) -> ComponentFileRemoval {
    let mut outcome = ComponentFileRemoval::default();
    for file in files {
        match fs::remove_file(&file.path).await {
            Ok(()) => outcome.removed += 1,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                outcome.removed += 1;
            }
            Err(error) => outcome
                .failed
                .push((file.path.clone(), format!("could not remove file: {error}"))),
        }
    }
    outcome
}

pub async fn cleanup_hook_backups(settings_path: &str, keep: usize) {
    let path = Path::new(settings_path);
    let Some(parent) = path.parent() else {
        return;
    };
    let Some(file_name) = path.file_name().and_then(|value| value.to_str()) else {
        return;
    };
    let prefix = format!("{file_name}.skillpack-");
    let Ok(mut entries) = fs::read_dir(parent).await else {
        return;
    };
    let mut backups: Vec<(String, String)> = Vec::new();
    while let Ok(Some(entry)) = entries.next_entry().await {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with(&prefix) && name.ends_with(".bak") {
            backups.push((name, entry.path().to_string_lossy().to_string()));
        }
    }
    backups.sort_by(|a, b| a.0.cmp(&b.0));
    if backups.len() <= keep {
        return;
    }
    let remove_count = backups.len() - keep;
    for (_, path) in backups.into_iter().take(remove_count) {
        let _ = fs::remove_file(path).await;
    }
}

pub async fn copy_package_runtime(
    home: &str,
    package_id: &str,
    package_dir: &str,
) -> AppResult<String> {
    let destination = Path::new(home)
        .join(".skillpack")
        .join("packages")
        .join(slug(package_id));
    let destination_string = destination.to_string_lossy().to_string();
    let _ = fs::remove_dir_all(&destination).await;
    copy_dir_atomic(package_dir, &destination_string).await?;
    Ok(destination_string)
}

pub async fn read_hooks_manifest(package_dir: &str) -> Option<Value> {
    let path = Path::new(package_dir).join("hooks").join("hooks.json");
    let raw = fs::read_to_string(&path).await.ok()?;
    let parsed: Value = serde_json::from_str(&raw).ok()?;
    let object = parsed.as_object()?;
    if !object
        .get("hooks")
        .map(|value| value.is_object())
        .unwrap_or(false)
    {
        return None;
    }
    Some(parsed)
}

pub fn hook_preview(manifest: Option<&Value>) -> Vec<ComponentHookPreview> {
    let Some(manifest) = manifest else {
        return Vec::new();
    };
    let Some(hooks) = manifest.get("hooks").and_then(|value| value.as_object()) else {
        return Vec::new();
    };
    let mut result = Vec::new();
    for (event, matchers) in hooks {
        let mut commands = Vec::new();
        if let Some(matchers) = matchers.as_array() {
            for matcher in matchers {
                if let Some(items) = matcher.get("hooks").and_then(|value| value.as_array()) {
                    for hook in items {
                        if let Some(command) = hook.get("command").and_then(|value| value.as_str())
                        {
                            commands.push(command.to_string());
                        }
                    }
                }
            }
        }
        result.push(ComponentHookPreview {
            event: event.clone(),
            commands,
        });
    }
    result
}

fn rewrite_root(value: &Value, runtime_path: &str) -> Value {
    let normalized = runtime_path.replace('\\', "/");
    match value {
        Value::String(text) => Value::String(text.replace("${CLAUDE_PLUGIN_ROOT}", &normalized)),
        Value::Array(items) => Value::Array(
            items
                .iter()
                .map(|item| rewrite_root(item, runtime_path))
                .collect(),
        ),
        Value::Object(map) => {
            let mut next = Map::new();
            for (key, item) in map {
                next.insert(key.clone(), rewrite_root(item, runtime_path));
            }
            Value::Object(next)
        }
        other => other.clone(),
    }
}

async fn write_json_atomic(path: &str, value: &Value) -> AppResult<()> {
    let temp = format!("{}.tmp-{}-{}", path, std::process::id(), now_millis());
    let content = format!("{}\n", serde_json::to_string_pretty(value)?);
    fs::write(&temp, content).await?;
    if let Err(error) = fs::rename(&temp, path).await {
        let _ = fs::remove_file(&temp).await;
        return Err(error.into());
    }
    Ok(())
}

#[derive(Clone, Debug)]
pub struct InstalledHooks {
    pub settings_path: String,
    pub backup_path: String,
    pub added: BTreeMap<String, Vec<Value>>,
}

pub async fn install_hooks(
    home: &str,
    runtime_path: &str,
    manifest: &Value,
) -> AppResult<InstalledHooks> {
    let settings_path = Path::new(home)
        .join(".claude")
        .join("settings.json")
        .to_string_lossy()
        .to_string();
    let mut settings: Map<String, Value> = match fs::read_to_string(&settings_path).await {
        Ok(raw) => serde_json::from_str::<Value>(&raw)
            .ok()
            .and_then(|value| value.as_object().cloned())
            .unwrap_or_default(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Map::new(),
        Err(error) => {
            return Err(AppError::environment(format!(
                "cannot read Claude settings.json: {error}"
            )));
        }
    };
    if settings.contains_key("hooks") {
        // Keep whatever shape exists; the caller wrote it.
    }
    let mut hooks: Map<String, Value> = settings
        .get("hooks")
        .and_then(|value| value.as_object())
        .cloned()
        .unwrap_or_default();
    let mut added: BTreeMap<String, Vec<Value>> = BTreeMap::new();
    if let Some(manifest_hooks) = manifest.get("hooks").and_then(|value| value.as_object()) {
        for (event, matchers) in manifest_hooks {
            let mut list = hooks
                .get(event)
                .and_then(|value| value.as_array())
                .cloned()
                .unwrap_or_default();
            let appended: Vec<Value> = matchers
                .as_array()
                .map(|items| {
                    items
                        .iter()
                        .map(|matcher| rewrite_root(matcher, runtime_path))
                        .collect()
                })
                .unwrap_or_default();
            list.extend(appended.clone());
            hooks.insert(event.clone(), Value::Array(list));
            added.insert(event.clone(), appended);
        }
    }
    settings.insert("hooks".to_string(), Value::Object(hooks));
    if let Some(parent) = Path::new(&settings_path).parent() {
        fs::create_dir_all(parent).await?;
    }
    let backup_path = format!("{}.skillpack-{}.bak", settings_path, now_millis());
    if fs::copy(&settings_path, &backup_path).await.is_err() {
        fs::write(&backup_path, "{}\n").await?;
    }
    write_json_atomic(&settings_path, &Value::Object(settings)).await?;
    cleanup_hook_backups(&settings_path, 1).await;
    Ok(InstalledHooks {
        settings_path,
        backup_path,
        added,
    })
}

pub async fn uninstall_hooks(
    settings_path: &str,
    added: &BTreeMap<String, Vec<Value>>,
) -> AppResult<bool> {
    let raw = match fs::read_to_string(settings_path).await {
        Ok(raw) => raw,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(error) => {
            return Err(AppError::environment(format!(
                "cannot read Claude settings.json: {error}"
            )))
        }
    };
    let mut settings: Map<String, Value> =
        match serde_json::from_str::<Value>(&raw) {
            Ok(Value::Object(map)) => map,
            Ok(_) => return Err(AppError::config(
                "cannot parse Claude settings.json while removing hooks: root must be an object",
            )),
            Err(error) => {
                return Err(AppError::config(format!(
                    "cannot parse Claude settings.json while removing hooks: {error}"
                )))
            }
        };
    let Some(mut hooks) = settings
        .get("hooks")
        .and_then(|value| value.as_object())
        .cloned()
    else {
        return Ok(false);
    };
    let before = serde_json::to_string(&Value::Object(hooks.clone())).unwrap_or_default();
    for (event, candidates) in added {
        let current = hooks
            .get(event)
            .and_then(|value| value.as_array())
            .cloned()
            .unwrap_or_default();
        let remaining: Vec<Value> = current
            .into_iter()
            .filter(|item| !candidates.iter().any(|candidate| candidate == item))
            .collect();
        if remaining.is_empty() {
            hooks.remove(event);
        } else {
            hooks.insert(event.clone(), Value::Array(remaining));
        }
    }
    let after = serde_json::to_string(&Value::Object(hooks.clone())).unwrap_or_default();
    if before == after {
        return Ok(false);
    }
    if hooks.is_empty() {
        settings.remove("hooks");
    } else {
        settings.insert("hooks".to_string(), Value::Object(hooks));
    }
    write_json_atomic(settings_path, &Value::Object(settings)).await?;
    cleanup_hook_backups(settings_path, 1).await;
    Ok(true)
}

pub async fn runtime_exists(path: &str) -> bool {
    fs::metadata(path)
        .await
        .map(|metadata| metadata.is_dir())
        .unwrap_or(false)
}
