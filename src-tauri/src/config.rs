use crate::error::{AppError, AppResult};
use crate::types::{
    SkillpackAuditConfig, SkillpackConfig, SkillpackContentConfig, SkillpackRegistryConfig,
    SkillpackTargetConfig,
};
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::Path;
use tokio::fs;

pub fn config_path(home: &str) -> String {
    Path::new(home)
        .join(".skillpack")
        .join("config.json")
        .to_string_lossy()
        .to_string()
}

fn validate_url(value: &str, field: &str) -> AppResult<()> {
    let parsed = url::Url::parse(value)
        .map_err(|_| AppError::config(format!("Invalid config.json: {field} must be a URL")))?;
    if parsed.scheme().is_empty() || parsed.host_str().is_none() {
        return Err(AppError::config(format!(
            "Invalid config.json: {field} must be a URL"
        )));
    }
    Ok(())
}

fn validate_config(config: &mut SkillpackConfig) -> AppResult<()> {
    if config.version != 1 {
        return Err(AppError::config("Invalid config.json: version must be 1"));
    }
    if config.language != "en" && config.language != "zh-CN" {
        return Err(AppError::config(
            "Invalid config.json: language must be en or zh-CN",
        ));
    }
    if !["system", "light", "dark"].contains(&config.theme.as_str()) {
        return Err(AppError::config(
            "Invalid config.json: theme must be system, light, or dark",
        ));
    }
    if !["quit", "minimize", "tray"].contains(&config.close_behavior.as_str()) {
        return Err(AppError::config(
            "Invalid config.json: closeBehavior must be quit, minimize, or tray",
        ));
    }
    if !["none", "review"].contains(&config.content.fail_on.as_str()) {
        return Err(AppError::config(
            "Invalid config.json: content.failOn is invalid",
        ));
    }
    if let Some(audit) = &config.audit {
        if !["none", "high", "medium", "low"].contains(&audit.fail_on.as_str()) {
            return Err(AppError::config(
                "Invalid config.json: audit.failOn is invalid",
            ));
        }
    }
    for (id, target) in &config.targets {
        if id.is_empty() {
            return Err(AppError::config(
                "Invalid config.json: target id must not be empty",
            ));
        }
        if let Some(dir) = &target.skills_dir {
            if dir.is_empty() {
                return Err(AppError::config(
                    "Invalid config.json: target skillsDir must not be empty",
                ));
            }
        }
    }
    if let Some(url) = &config.registry.url {
        if url.is_empty() {
            config.registry.url = None;
        } else {
            validate_url(url, "registry.url")?;
        }
    }
    if let Some(url) = &config.registry.repo_url {
        if url.is_empty() {
            config.registry.repo_url = None;
        } else {
            validate_url(url, "registry.repoUrl")?;
        }
    }
    if let Some(url) = &config.registry.meta_url {
        if url.is_empty() {
            config.registry.meta_url = None;
        } else {
            validate_url(url, "registry.metaUrl")?;
        }
    }
    if !["daily", "weekly", "off"].contains(&config.registry.update_check.as_str()) {
        return Err(AppError::config(
            "Invalid config.json: registry.updateCheck is invalid",
        ));
    }
    Ok(())
}

fn normalize_config(mut config: SkillpackConfig) -> SkillpackConfig {
    if let Some(audit) = &config.audit {
        if audit.fail_on != "none" && config.content.fail_on == "none" {
            config.content = SkillpackContentConfig {
                fail_on: "review".to_string(),
            };
        }
    }
    config
}

fn parse_value(raw: Value) -> AppResult<SkillpackConfig> {
    let mut config: SkillpackConfig = serde_json::from_value(raw)
        .map_err(|error| AppError::config(format!("Invalid config.json: {error}")))?;
    validate_config(&mut config)?;
    Ok(normalize_config(config))
}

pub async fn load_config(home: &str) -> AppResult<SkillpackConfig> {
    let path = config_path(home);
    match fs::read_to_string(&path).await {
        Ok(raw) => {
            let value: Value = serde_json::from_str(&raw)
                .map_err(|error| AppError::config(format!("Invalid config.json: {error}")))?;
            parse_value(value)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            Ok(SkillpackConfig::default())
        }
        Err(error) => Err(AppError::config(format!("Invalid config.json: {error}"))),
    }
}

pub fn load_config_sync(home: &str) -> AppResult<SkillpackConfig> {
    let path = config_path(home);
    match std::fs::read_to_string(&path) {
        Ok(raw) => {
            let value: Value = serde_json::from_str(&raw)
                .map_err(|error| AppError::config(format!("Invalid config.json: {error}")))?;
            parse_value(value)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            Ok(SkillpackConfig::default())
        }
        Err(error) => Err(AppError::config(format!("Invalid config.json: {error}"))),
    }
}

fn merge_object(
    target: &mut serde_json::Map<String, Value>,
    patch: &serde_json::Map<String, Value>,
) {
    for (key, value) in patch {
        target.insert(key.clone(), value.clone());
    }
}

pub async fn save_config(home: &str, input: Value) -> AppResult<SkillpackConfig> {
    let existing = load_config(home).await?;
    let existing_value = serde_json::to_value(&existing)?;
    let patch = input
        .as_object()
        .ok_or_else(|| AppError::config("Invalid config.json: expected object"))?;
    let mut merged = existing_value.as_object().cloned().unwrap_or_default();
    merge_object(&mut merged, patch);
    for key in ["content", "targets", "registry"] {
        let Some(patch_section) = patch.get(key).and_then(|value| value.as_object()) else {
            continue;
        };
        if key == "targets" {
            merged.insert(key.to_string(), Value::Object(patch_section.clone()));
            continue;
        }
        let base = existing_value
            .get(key)
            .and_then(|value| value.as_object())
            .cloned()
            .unwrap_or_default();
        let mut next = base;
        merge_object(&mut next, patch_section);
        merged.insert(key.to_string(), Value::Object(next));
    }
    let mut config = parse_value(Value::Object(merged))?;
    config.audit = None;
    let mut output = serde_json::to_value(&config)?;
    if let Some(object) = output.as_object_mut() {
        object.remove("audit");
    }
    fs::create_dir_all(Path::new(home).join(".skillpack"))
        .await
        .map_err(|error| AppError::config(error.to_string()))?;
    fs::write(
        config_path(home),
        format!("{}\n", serde_json::to_string_pretty(&output)?),
    )
    .await
    .map_err(|error| AppError::config(error.to_string()))?;
    Ok(config)
}

pub async fn reset_config(home: &str) -> AppResult<SkillpackConfig> {
    let config = SkillpackConfig::default();
    fs::create_dir_all(Path::new(home).join(".skillpack"))
        .await
        .map_err(|error| AppError::config(error.to_string()))?;
    fs::write(
        config_path(home),
        format!("{}\n", serde_json::to_string_pretty(&config)?),
    )
    .await
    .map_err(|error| AppError::config(error.to_string()))?;
    Ok(config)
}

pub fn parse_config(raw: Value) -> AppResult<SkillpackConfig> {
    parse_value(raw)
}

pub async fn write_config(home: &str, input: SkillpackConfig) -> AppResult<SkillpackConfig> {
    let mut validated = input;
    validate_config(&mut validated)?;
    let validated = normalize_config(validated);
    fs::create_dir_all(Path::new(home).join(".skillpack"))
        .await
        .map_err(|error| AppError::config(error.to_string()))?;
    let path = config_path(home);
    let temp = format!(
        "{}.tmp-{}-{}",
        path,
        std::process::id(),
        crate::util::now_millis()
    );
    let write_result = async {
        fs::write(
            &temp,
            format!("{}\n", serde_json::to_string_pretty(&validated)?),
        )
        .await?;
        fs::rename(&temp, &path).await?;
        Ok::<(), std::io::Error>(())
    }
    .await;
    if let Err(error) = write_result {
        let _ = fs::remove_file(&temp).await;
        return Err(AppError::config(error.to_string()));
    }
    Ok(validated)
}

#[derive(Clone, Debug, Serialize)]
pub struct TargetPathDiff {
    pub added: Vec<String>,
    pub changed: Vec<String>,
    pub removed: Vec<String>,
}

fn target_path(value: &SkillpackTargetConfig) -> String {
    value
        .skills_dir
        .clone()
        .unwrap_or_else(|| "(default)".to_string())
}

pub fn diff_target_paths(current: &SkillpackConfig, next: &SkillpackConfig) -> TargetPathDiff {
    let mut ids = std::collections::BTreeSet::new();
    for key in current.targets.keys() {
        ids.insert(key.clone());
    }
    for key in next.targets.keys() {
        ids.insert(key.clone());
    }
    let mut diff = TargetPathDiff {
        added: Vec::new(),
        changed: Vec::new(),
        removed: Vec::new(),
    };
    for id in ids {
        let before = current.targets.get(&id);
        let after = next.targets.get(&id);
        match (before, after) {
            (None, Some(after)) => diff.added.push(format!("{id}: {}", target_path(after))),
            (Some(before), None) => diff.removed.push(format!("{id}: {}", target_path(before))),
            (Some(before), Some(after)) => {
                if before.skills_dir != after.skills_dir {
                    diff.changed.push(format!(
                        "{id}: {} → {}",
                        target_path(before),
                        target_path(after)
                    ));
                }
            }
            (None, None) => {}
        }
    }
    diff.added.sort();
    diff.changed.sort();
    diff.removed.sort();
    diff
}

pub fn default_content_config() -> SkillpackContentConfig {
    SkillpackContentConfig::default()
}

pub fn default_audit_config() -> SkillpackAuditConfig {
    SkillpackAuditConfig {
        fail_on: "none".to_string(),
    }
}

pub fn default_target_config() -> SkillpackTargetConfig {
    SkillpackTargetConfig {
        name: None,
        skills_dir: None,
        enabled: true,
    }
}

pub fn default_registry_config() -> SkillpackRegistryConfig {
    SkillpackRegistryConfig::default()
}

pub type TargetsMap = BTreeMap<String, SkillpackTargetConfig>;
