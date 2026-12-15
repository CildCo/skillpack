use crate::error::{AppError, AppResult};
use crate::util::{now_millis, relative_path};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use tokio::fs;

const EXCLUDED: &[&str] = &[".git", "node_modules", "__pycache__", ".DS_Store"];

#[derive(Clone, Debug)]
pub struct WalkEntry {
    pub path: PathBuf,
    pub relative_path: String,
    pub is_file: bool,
}

async fn walk_dir(root: &Path, dir: &Path, entries: &mut Vec<WalkEntry>) -> AppResult<()> {
    let mut children = fs::read_dir(dir).await?;
    while let Some(child) = children.next_entry().await? {
        let name = child.file_name().to_string_lossy().to_string();
        if EXCLUDED.contains(&name.as_str()) {
            continue;
        }
        let full = child.path();
        let metadata = fs::symlink_metadata(&full).await?;
        if metadata.file_type().is_symlink() {
            return Err(AppError::environment(format!(
                "symbolic link not allowed: {}",
                relative_path(root, &full)
            )));
        }
        if metadata.is_dir() {
            Box::pin(walk_dir(root, &full, entries)).await?;
        } else if metadata.is_file() {
            entries.push(WalkEntry {
                path: full.clone(),
                relative_path: relative_path(root, &full),
                is_file: true,
            });
        }
    }
    Ok(())
}

pub async fn walk_skill_files(skill_dir: &str) -> AppResult<Vec<WalkEntry>> {
    let root = Path::new(skill_dir);
    let mut entries = Vec::new();
    walk_dir(root, root, &mut entries).await?;
    entries.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
    Ok(entries)
}

pub async fn hash_skill_dir(skill_dir: &str) -> AppResult<String> {
    let mut hash = Sha256::new();
    let files = walk_skill_files(skill_dir).await?;
    for file in files {
        hash.update(file.relative_path.as_bytes());
        hash.update(b"\0");
        hash.update(fs::read(&file.path).await?);
        hash.update(b"\0");
    }
    Ok(hex::encode(hash.finalize()))
}

pub async fn copy_dir_atomic(source: &str, destination: &str) -> AppResult<()> {
    let dest = PathBuf::from(destination);
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).await?;
    }
    let pid = std::process::id();
    let millis = now_millis();
    let temp = PathBuf::from(format!("{}.tmp-{}-{}", destination, pid, millis));
    let backup = PathBuf::from(format!("{}.old-{}-{}", destination, pid, millis));
    fs::create_dir_all(&temp).await?;
    let files = walk_skill_files(source).await?;
    for file in files {
        let target = temp.join(&file.relative_path);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).await?;
        }
        fs::copy(&file.path, &target).await?;
    }
    let _ = fs::rename(&dest, &backup).await;
    match fs::rename(&temp, &dest).await {
        Ok(()) => {
            let _ = fs::remove_dir_all(&backup).await;
        }
        Err(error) => {
            let _ = fs::remove_dir_all(&temp).await;
            let _ = fs::rename(&backup, &dest).await;
            return Err(error.into());
        }
    }
    Ok(())
}

pub fn hash_bytes(bytes: &[u8]) -> String {
    let mut hash = Sha256::new();
    hash.update(bytes);
    hex::encode(hash.finalize())
}
