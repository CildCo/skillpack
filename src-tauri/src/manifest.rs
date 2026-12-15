use crate::error::{AppError, AppResult};
use crate::fs_utils::walk_skill_files;
use crate::types::SkillManifest;
use regex::Regex;
use serde_json::Value;
use std::path::Path;
use tokio::fs;

const MAX_FILES: usize = 500;
const MAX_BYTES: u64 = 10 * 1024 * 1024;

fn name_pattern() -> Regex {
    Regex::new(r"^[a-zA-Z0-9][a-zA-Z0-9._-]*$").expect("valid name regex")
}

fn frontmatter_regex() -> Regex {
    Regex::new(r"(?s)^---\r?\n(.*?)\r?\n---").expect("valid frontmatter regex")
}

fn parse_frontmatter(raw: &str) -> Value {
    let Some(capture) = frontmatter_regex().captures(raw) else {
        return Value::Object(Default::default());
    };
    let content = capture.get(1).map(|m| m.as_str()).unwrap_or("");
    match serde_yaml::from_str::<serde_yaml::Value>(content) {
        Ok(value) => serde_json::to_value(value).unwrap_or(Value::Object(Default::default())),
        Err(_) => Value::Object(Default::default()),
    }
}

pub async fn read_manifest(skill_dir: &str) -> AppResult<SkillManifest> {
    let path = Path::new(skill_dir).join("SKILL.md");
    let raw = fs::read_to_string(&path)
        .await
        .map_err(|_| AppError::invalid_skill(format!("SKILL.md not found in {skill_dir}")))?;
    let data = parse_frontmatter(&raw);
    let name = data
        .get("name")
        .and_then(|value| value.as_str())
        .map(|value| value.trim().to_string())
        .unwrap_or_default();
    let description = data
        .get("description")
        .and_then(|value| value.as_str())
        .map(|value| value.trim().to_string())
        .unwrap_or_default();
    if !name_pattern().is_match(&name) {
        return Err(AppError::invalid_skill(
            "SKILL.md name must be a single segment of letters, numbers, dot, dash, or underscore",
        ));
    }
    if description.is_empty() {
        return Err(AppError::invalid_skill("SKILL.md description is required"));
    }
    Ok(SkillManifest {
        name,
        description,
        raw: data,
    })
}

pub async fn validate_skill_dir(skill_dir: &str) -> AppResult<SkillManifest> {
    let manifest = read_manifest(skill_dir).await?;
    let files = walk_skill_files(skill_dir).await?;
    if files.len() > MAX_FILES {
        return Err(AppError::invalid_skill(format!(
            "skill has more than {MAX_FILES} files"
        )));
    }
    let mut bytes: u64 = 0;
    for file in files {
        let info = fs::metadata(&file.path).await?;
        bytes += info.len();
    }
    if bytes > MAX_BYTES {
        return Err(AppError::invalid_skill(format!(
            "skill is larger than {MAX_BYTES} bytes"
        )));
    }
    Ok(manifest)
}

pub use crate::fs_utils::hash_skill_dir;
