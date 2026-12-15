use crate::error::{AppError, AppResult};
use crate::types::{LockEntry, LockFile, LockSource, LockedPackage};
use serde::Deserialize;
use std::collections::BTreeMap;
use std::path::Path;
use tokio::fs;

fn lock_path(home: &str) -> String {
    Path::new(home)
        .join(".skillpack")
        .join("lock.json")
        .to_string_lossy()
        .to_string()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawEntry {
    name: String,
    source_path: String,
    #[serde(default)]
    source: Option<LockSource>,
    hash: String,
    targets: Vec<String>,
    installed_at: String,
    #[serde(default)]
    installed_as: Option<BTreeMap<String, String>>,
    #[serde(default)]
    installed_paths: Option<BTreeMap<String, String>>,
    #[serde(default)]
    content: Option<crate::types::ContentProfile>,
    #[serde(default)]
    audit: Option<serde_json::Value>,
}

#[derive(Deserialize)]
struct RawLock {
    version: u8,
    #[serde(default)]
    skills: BTreeMap<String, RawEntry>,
    #[serde(default)]
    packages: Option<BTreeMap<String, LockedPackage>>,
}

pub async fn read_lock(home: &str) -> AppResult<LockFile> {
    let path = lock_path(home);
    let raw = match fs::read_to_string(&path).await {
        Ok(raw) => raw,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(LockFile::empty());
        }
        Err(error) => {
            return Err(AppError::config(format!("Invalid lock.json: {}", error)));
        }
    };
    let parsed: RawLock = serde_json::from_str(&raw)
        .map_err(|error| AppError::config(format!("Invalid lock.json: {error}")))?;
    if !(1..=3).contains(&parsed.version) {
        return Err(AppError::config("Invalid lock.json: unsupported version"));
    }
    let mut skills = BTreeMap::new();
    for (name, entry) in parsed.skills {
        let source = entry.source.unwrap_or_else(|| LockSource::Local {
            path: entry.source_path.clone(),
        });
        skills.insert(
            name,
            LockEntry {
                name: entry.name,
                source_path: entry.source_path,
                source,
                hash: entry.hash,
                targets: entry.targets,
                installed_at: entry.installed_at,
                installed_as: entry.installed_as,
                installed_paths: entry.installed_paths,
                content: entry.content,
                audit: entry.audit,
            },
        );
    }
    Ok(LockFile {
        version: 3,
        skills,
        packages: Some(parsed.packages.unwrap_or_default()),
    })
}

pub async fn write_lock(home: &str, lock: &LockFile) -> AppResult<()> {
    fs::create_dir_all(Path::new(home).join(".skillpack")).await?;
    let path = lock_path(home);
    let temp = format!(
        "{}.tmp-{}-{}",
        path,
        std::process::id(),
        crate::util::now_millis()
    );
    let mut output = lock.clone();
    output.version = 3;
    fs::write(
        &temp,
        format!("{}\n", serde_json::to_string_pretty(&output)?),
    )
    .await?;
    fs::rename(&temp, &path).await?;
    Ok(())
}

pub fn export_lock_path(home: &str) -> String {
    lock_path(home)
}
