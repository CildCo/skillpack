use crate::config::load_config;
use crate::error::{AppError, AppResult};
use crate::lockfile::read_lock;
use crate::path_safety::safe_child_path;
use crate::targets::{all_targets, resolve_skills_dir};
use std::path::Path;
use tokio::fs;

async fn has_skill_file(dir: &Path) -> bool {
    fs::metadata(dir.join("SKILL.md"))
        .await
        .map(|metadata| metadata.is_file())
        .unwrap_or(false)
}

pub async fn resolve_skill_source(home: &str, name: &str) -> AppResult<Option<(String, String)>> {
    let lock = read_lock(home).await?;
    let Some(entry) = lock.skills.get(name) else {
        return Ok(None);
    };
    if has_skill_file(Path::new(&entry.source_path)).await {
        return Ok(Some((entry.source_path.clone(), "source".to_string())));
    }
    let config = load_config(home).await?;
    let targets = all_targets(&config);
    for target_id in &entry.targets {
        let Some(target) = targets.iter().find(|item| &item.id == target_id) else {
            continue;
        };
        let skills_dir = resolve_skills_dir(target, home, &config);
        let dir = Path::new(&skills_dir).join(name);
        if has_skill_file(&dir).await {
            return Ok(Some((
                dir.to_string_lossy().to_string(),
                "installed".to_string(),
            )));
        }
    }
    Ok(None)
}

pub async fn open_skill_source(home: &str, name: &str) -> AppResult<String> {
    let Some((dir, _)) = resolve_skill_source(home, name).await? else {
        return Err(AppError::environment(
            "source unavailable; refresh the store or reinstall",
        ));
    };
    let info = fs::metadata(&dir)
        .await
        .map_err(|_| AppError::environment("source unavailable; refresh the store or reinstall"))?;
    if !info.is_dir() {
        return Err(AppError::environment("source is not a directory"));
    }
    Ok(dir)
}

pub async fn resolve_skill_file(home: &str, name: &str, file: &str) -> AppResult<String> {
    let Some((source_dir, _)) = resolve_skill_source(home, name).await? else {
        return Err(AppError::environment(
            "source unavailable; refresh the store or reinstall",
        ));
    };
    let Some(candidate) = safe_child_path(&source_dir, file) else {
        return Err(AppError::environment(
            "file path is outside the skill directory",
        ));
    };
    let real_root =
        std::fs::canonicalize(&source_dir).map_err(|_| AppError::environment("file not found"))?;
    let real_target =
        std::fs::canonicalize(&candidate).map_err(|_| AppError::environment("file not found"))?;
    let rel = real_target
        .strip_prefix(&real_root)
        .map_err(|_| AppError::environment("file path is outside the skill directory"))?;
    if rel.as_os_str().is_empty() {
        return Err(AppError::environment(
            "file path is outside the skill directory",
        ));
    }
    let info = fs::metadata(&real_target)
        .await
        .map_err(|_| AppError::environment("file not found"))?;
    if !info.is_file() {
        return Err(AppError::environment("file not found"));
    }
    Ok(real_target.to_string_lossy().to_string())
}

pub async fn resolve_reveal_target(home: &str, name: &str, file: &str) -> AppResult<String> {
    resolve_skill_file(home, name, file).await
}
