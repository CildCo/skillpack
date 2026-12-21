use crate::error::{AppError, AppResult};
use crate::path_safety::is_safe_relative_path;
use crate::types::{ContentSummary, RegistryEntry, RegistryIndex, RegistrySkill};
use regex::Regex;
use serde_json::Value;
use std::collections::HashSet;
use std::path::Path;
use std::sync::LazyLock;

const MAX_ENTRIES: usize = 2000;
pub const MAX_REGISTRY_PAYLOAD_BYTES: usize = 32 * 1024 * 1024;

static REPO_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^[A-Za-z0-9][A-Za-z0-9_.-]*/[A-Za-z0-9][A-Za-z0-9_.-]*$").unwrap()
});
static COMMIT_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[0-9a-f]{40}$").unwrap());
static HASH_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[0-9a-f]{64}$").unwrap());
static ID_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[a-z0-9-]+$").unwrap());

fn validate_source_path(path: &str) -> AppResult<()> {
    let normalized = path.replace('\\', "/");
    if normalized.starts_with('/')
        || (normalized.len() >= 3
            && normalized.as_bytes()[0].is_ascii_alphabetic()
            && normalized.as_bytes()[1] == b':'
            && normalized.as_bytes()[2] == b'/')
        || normalized.split('/').any(|part| part == "..")
    {
        return Err(AppError::config(format!("invalid source path: {path}")));
    }
    Ok(())
}

fn validate_entry(entry: &RegistryEntry) -> AppResult<()> {
    if !ID_RE.is_match(&entry.id) || entry.id.len() > 256 {
        return Err(AppError::config(format!(
            "Invalid registry index: invalid entry id {}",
            entry.id
        )));
    }
    if entry.name.is_empty() || entry.name.len() > 128 {
        return Err(AppError::config(
            "Invalid registry index: invalid entry name",
        ));
    }
    if entry.description.is_empty() || entry.description.len() > 4096 {
        return Err(AppError::config(
            "Invalid registry index: invalid entry description",
        ));
    }
    if !["official", "verified", "community", "blocked"].contains(&entry.tier.as_str()) {
        return Err(AppError::config("Invalid registry index: invalid tier"));
    }
    if !["skill", "package", "plugin", "extension"].contains(&entry.kind.as_str()) {
        return Err(AppError::config("Invalid registry index: invalid kind"));
    }
    if !REPO_RE.is_match(&entry.source.repo) {
        return Err(AppError::config(
            "Invalid registry index: invalid source repo",
        ));
    }
    if !COMMIT_RE.is_match(&entry.source.commit) {
        return Err(AppError::config(
            "Invalid registry index: invalid source commit",
        ));
    }
    if !HASH_RE.is_match(&entry.hash) {
        return Err(AppError::config(
            "Invalid registry index: invalid entry hash",
        ));
    }
    url::Url::parse(&entry.source.url)?;
    url::Url::parse(&entry.source.archive_url)?;
    validate_source_path(&entry.source.path)?;
    if entry.kind == "skill"
        || entry.kind == "package"
        || entry.kind == "plugin"
        || entry.kind == "extension"
    {
        // validated above
    }
    for (_, compat) in &entry.compatibility {
        if !["native", "adapter", "unknown"].contains(&compat.support.as_str()) {
            return Err(AppError::config(
                "Invalid registry index: invalid compatibility",
            ));
        }
    }
    for skill in &entry.skills {
        if !ID_RE.is_match(&skill.id) || skill.id.len() > 256 {
            return Err(AppError::config("Invalid registry index: invalid skill id"));
        }
        if skill.name.is_empty() || skill.name.len() > 128 {
            return Err(AppError::config(
                "Invalid registry index: invalid skill name",
            ));
        }
        if skill.description.is_empty() || skill.description.len() > 4096 {
            return Err(AppError::config(
                "Invalid registry index: invalid skill description",
            ));
        }
        if skill.path.is_empty() || skill.path.len() > 1024 {
            return Err(AppError::config(
                "Invalid registry index: invalid skill path",
            ));
        }
        validate_source_path(&skill.path)?;
        if !HASH_RE.is_match(&skill.hash) {
            return Err(AppError::config(
                "Invalid registry index: invalid skill hash",
            ));
        }
        for file in &skill.files {
            if !is_safe_relative_path(&file.path) || file.path.len() > 1024 {
                return Err(AppError::config(
                    "Invalid registry index: invalid file path",
                ));
            }
            if !HASH_RE.is_match(&file.sha256) {
                return Err(AppError::config(
                    "Invalid registry index: invalid file hash",
                ));
            }
        }
    }
    for file in &entry.files {
        if !is_safe_relative_path(&file.path) || file.path.len() > 1024 {
            return Err(AppError::config(
                "Invalid registry index: invalid file path",
            ));
        }
        if !HASH_RE.is_match(&file.sha256) {
            return Err(AppError::config(
                "Invalid registry index: invalid file hash",
            ));
        }
    }
    Ok(())
}

pub fn parse_registry_index(raw: &str, source_url: &str) -> AppResult<RegistryIndex> {
    if raw.len() > MAX_REGISTRY_PAYLOAD_BYTES {
        return Err(AppError::config("registry index is too large"));
    }
    let input: Value = serde_json::from_str(raw)
        .map_err(|error| AppError::config(format!("Invalid registry index: {error}")))?;
    let object = input
        .as_object()
        .ok_or_else(|| AppError::config("Invalid registry index: expected object"))?;
    if let Some(entries) = object.get("entries").and_then(|value| value.as_array()) {
        if entries.len() > MAX_ENTRIES {
            return Err(AppError::config("registry index has too many entries"));
        }
    }
    let mut normalized = object.clone();
    normalized.insert(
        "registryUrl".to_string(),
        Value::String(source_url.to_string()),
    );
    let mut index: RegistryIndex = serde_json::from_value(Value::Object(normalized))
        .map_err(|error| AppError::config(format!("Invalid registry index: {error}")))?;
    if !(1..=4).contains(&index.schema_version) {
        return Err(AppError::config(
            "Invalid registry index: unsupported schemaVersion",
        ));
    }
    if index.generated_at.is_empty() {
        return Err(AppError::config(
            "Invalid registry index: generatedAt is required",
        ));
    }
    if index.entries.len() > MAX_ENTRIES {
        return Err(AppError::config("registry index has too many entries"));
    }
    for entry in &mut index.entries {
        validate_entry(entry)?;
    }
    if index.schema_version < 3 {
        for entry in &mut index.entries {
            entry.kind = "skill".to_string();
            if entry.skills.is_empty() {
                entry.skills = vec![RegistrySkill {
                    id: entry.id.clone(),
                    name: entry.name.clone(),
                    description: entry.description.clone(),
                    path: entry.source.path.clone(),
                    hash: entry.hash.clone(),
                    files: entry.files.clone(),
                    content: entry.content.as_ref().map(|profile| ContentSummary {
                        level: profile.level.clone(),
                        capabilities: profile.capabilities.clone(),
                        summary: profile.summary.clone(),
                    }),
                    audit: entry.audit.clone(),
                }];
            }
        }
        index.schema_version = 3;
    }
    for entry in &mut index.entries {
        if entry.tier == "verified" {
            entry.tier = "community".to_string();
        }
    }
    let mut seen = HashSet::new();
    for entry in &index.entries {
        if !seen.insert(entry.id.clone()) {
            return Err(AppError::config(format!(
                "duplicate registry id: {}",
                entry.id
            )));
        }
    }
    Ok(index)
}

pub fn registry_cache_path(home: &str) -> String {
    Path::new(home)
        .join(".skillpack")
        .join("registry")
        .join("index.json")
        .to_string_lossy()
        .to_string()
}

pub fn registry_meta_path(home: &str) -> String {
    Path::new(home)
        .join(".skillpack")
        .join("registry")
        .join("meta.json")
        .to_string_lossy()
        .to_string()
}

pub fn registry_source_cache_dir(home: &str, hash: &str) -> String {
    Path::new(home)
        .join(".skillpack")
        .join("cache")
        .join("sources")
        .join(hash)
        .to_string_lossy()
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_registry_index_accepts_payloads_above_old_limit() {
        let mut raw = String::from(
            r#"{"schemaVersion":4,"generatedAt":"2026-12-21T00:00:00Z","registryUrl":"https://example.test/index.json","entries":[],"padding":""#,
        );
        raw.push_str(&"x".repeat(17 * 1024 * 1024));
        raw.push_str(r#""}"#);
        let index = parse_registry_index(&raw, "https://example.test/index.json").unwrap();
        assert!(index.entries.is_empty());
        assert_eq!(index.schema_version, 4);
    }

    #[test]
    fn parse_registry_index_rejects_payloads_over_limit() {
        let raw = "x".repeat(33 * 1024 * 1024);
        let error = parse_registry_index(&raw, "https://example.test/index.json").unwrap_err();
        assert!(error.to_string().contains("too large"));
    }
}
