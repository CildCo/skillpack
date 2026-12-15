use crate::error::{AppError, AppResult};
use crate::fs_utils::{hash_skill_dir, walk_skill_files};
use crate::path_safety::is_safe_relative_path;
use crate::types::RegistryFile;
use crate::util::normalize_slashes;
use std::path::Path;
use tokio::fs;

pub async fn build_file_manifest(dir: &str) -> AppResult<Vec<RegistryFile>> {
    let entries = walk_skill_files(dir).await?;
    let mut files = Vec::new();
    for entry in entries {
        let content = fs::read(&entry.path).await?;
        files.push(RegistryFile {
            path: normalize_slashes(&entry.relative_path),
            size: content.len() as u64,
            sha256: crate::fs_utils::hash_bytes(&content),
        });
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(files)
}

pub async fn verify_file_manifest(dir: &str, expected: &[RegistryFile]) -> AppResult<()> {
    for file in expected {
        if !is_safe_relative_path(&file.path) {
            return Err(AppError::invalid_skill(format!(
                "unsafe file path: {}",
                file.path
            )));
        }
    }
    let actual = build_file_manifest(dir).await?;
    let mut expected_by_path: std::collections::BTreeMap<String, &RegistryFile> =
        std::collections::BTreeMap::new();
    for file in expected {
        expected_by_path.insert(file.path.clone(), file);
    }
    for file in &actual {
        let Some(want) = expected_by_path.remove(&file.path) else {
            return Err(AppError::invalid_skill(format!(
                "unexpected file: {}",
                file.path
            )));
        };
        if want.sha256 != file.sha256 || want.size != file.size {
            return Err(AppError::invalid_skill(format!(
                "file hash mismatch: {}",
                file.path
            )));
        }
    }
    if let Some(missing) = expected_by_path.keys().next() {
        return Err(AppError::invalid_skill(format!("missing file: {missing}")));
    }
    Ok(())
}

pub async fn verify_skill_dir(
    dir: &str,
    files: &[RegistryFile],
    expected_hash: &str,
) -> AppResult<()> {
    if !files.is_empty() {
        return verify_file_manifest(dir, files).await;
    }
    let actual = hash_skill_dir(dir).await?;
    if actual != expected_hash {
        return Err(AppError::invalid_skill(format!(
            "directory hash mismatch: expected {expected_hash}, got {actual}"
        )));
    }
    Ok(())
}

pub async fn build_file_manifest_from_paths(
    root: &str,
    paths: &[String],
) -> AppResult<Vec<RegistryFile>> {
    let mut files = Vec::new();
    for path in paths {
        let relative = normalize_slashes(path);
        if !is_safe_relative_path(&relative) {
            return Err(AppError::invalid_skill(format!("unsafe file path: {path}")));
        }
        let content = fs::read(Path::new(root).join(&relative)).await?;
        files.push(RegistryFile {
            path: relative,
            size: content.len() as u64,
            sha256: crate::fs_utils::hash_bytes(&content),
        });
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(files)
}

pub async fn hash_file_set(root: &str, files: &[RegistryFile]) -> AppResult<String> {
    let mut sorted: Vec<&RegistryFile> = files.iter().collect();
    sorted.sort_by(|a, b| a.path.cmp(&b.path));
    let mut hash = sha2::Sha256::new();
    use sha2::Digest;
    for file in sorted {
        hash.update(file.path.as_bytes());
        hash.update(b"\0");
        hash.update(fs::read(Path::new(root).join(&file.path)).await?);
        hash.update(b"\0");
    }
    Ok(hex::encode(hash.finalize()))
}
