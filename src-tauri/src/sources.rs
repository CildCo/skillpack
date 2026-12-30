use crate::archive::{extract_repo_archive, extract_skill_from_archive, github_archive_url};
use crate::error::{AppError, AppResult};
use crate::path_safety::is_safe_relative_path;
use crate::progress::InstallProgress;
use crate::registry::registry_source_cache_dir;
use crate::registry_manifest::{hash_file_set, verify_file_manifest, verify_skill_dir};
use crate::types::{AcquireAttempt, RegistryEntry};
use crate::util::random_suffix;
use futures_util::future::join_all;
use futures_util::StreamExt;
use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use reqwest::Client;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::fs;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

const SEGMENT_SET: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'_')
    .remove(b'.')
    .remove(b'~');
const CONCURRENCY: usize = 4;
const FILE_TIMEOUT_MS: u64 = 20_000;
const RETRIES: usize = 2;

fn encode_segment(value: &str) -> String {
    utf8_percent_encode(value, SEGMENT_SET).to_string()
}

fn encode_path(path: &str) -> String {
    path.split('/')
        .filter(|part| !part.is_empty())
        .map(encode_segment)
        .collect::<Vec<_>>()
        .join("/")
}

fn raw_base(entry: &RegistryEntry) -> String {
    format!(
        "https://raw.githubusercontent.com/{}/{}/{}",
        entry.source.repo,
        entry.source.commit,
        encode_path(&entry.source.path)
    )
}

fn jsdelivr_base(entry: &RegistryEntry) -> String {
    format!(
        "https://cdn.jsdelivr.net/gh/{}@{}/{}",
        entry.source.repo,
        entry.source.commit,
        encode_path(&entry.source.path)
    )
}

#[derive(Clone, Debug)]
pub struct AcquiredSkill {
    pub dir: String,
    pub transport: String,
    pub attempts: Vec<AcquireAttempt>,
}

async fn path_exists_dir(path: &str) -> bool {
    fs::metadata(path)
        .await
        .map(|metadata| metadata.is_dir())
        .unwrap_or(false)
}

async fn create_temp_dir(parent: &Path, prefix: &str) -> AppResult<PathBuf> {
    fs::create_dir_all(parent).await?;
    let name = format!("{prefix}{}", random_suffix());
    let dir = parent.join(name);
    fs::create_dir_all(&dir).await?;
    Ok(dir)
}

async fn cache_available(entry: &RegistryEntry, cache_dir: &str) -> bool {
    if entry.files.is_empty() || !path_exists_dir(cache_dir).await {
        return false;
    }
    verify_file_manifest(cache_dir, &entry.files).await.is_ok()
}

async fn fetch_file_bytes(
    url: &str,
    transport: &str,
    progress: &InstallProgress,
    downloaded: &AtomicU64,
    total_bytes: u64,
    files_done: &AtomicU64,
    files_total: u64,
) -> AppResult<Vec<u8>> {
    let client = Client::builder()
        .timeout(Duration::from_millis(FILE_TIMEOUT_MS))
        .build()?;
    let mut last_error = String::new();
    for _attempt in 0..=RETRIES {
        progress.ensure_active()?;
        match client.get(url).send().await {
            Ok(response) => {
                if !response.status().is_success() {
                    last_error = format!("HTTP {} for {url}", response.status().as_u16());
                    continue;
                }
                let mut stream = response.bytes_stream();
                let mut buffer: Vec<u8> = Vec::new();
                let mut stream_error: Option<String> = None;
                loop {
                    progress.ensure_active()?;
                    match stream.next().await {
                        Some(Ok(chunk)) => {
                            buffer.extend_from_slice(&chunk);
                            let total = downloaded.fetch_add(chunk.len() as u64, Ordering::SeqCst)
                                + chunk.len() as u64;
                            progress.download(
                                transport,
                                total,
                                Some(total_bytes),
                                Some(files_done.load(Ordering::SeqCst)),
                                Some(files_total),
                            );
                        }
                        Some(Err(error)) => {
                            stream_error = Some(error.to_string());
                            break;
                        }
                        None => break,
                    }
                }
                if let Some(error) = stream_error {
                    downloaded.fetch_sub(buffer.len() as u64, Ordering::SeqCst);
                    last_error = error;
                    continue;
                }
                let done = files_done.fetch_add(1, Ordering::SeqCst) + 1;
                progress.download(
                    transport,
                    downloaded.load(Ordering::SeqCst),
                    Some(total_bytes),
                    Some(done),
                    Some(files_total),
                );
                return Ok(buffer);
            }
            Err(error) => last_error = error.to_string(),
        }
    }
    Err(AppError::environment(if last_error.is_empty() {
        format!("failed to fetch {url}")
    } else {
        last_error
    }))
}

async fn file_transport_fetch(
    entry: &RegistryEntry,
    cache_dir: &str,
    base: &str,
    transport: &str,
    progress: &InstallProgress,
) -> AppResult<u64> {
    progress.ensure_active()?;
    let base = base.trim_end_matches('/').to_string();
    for file in &entry.files {
        if !is_safe_relative_path(&file.path) {
            return Err(AppError::environment(format!(
                "unsafe file path: {}",
                file.path
            )));
        }
    }
    let cache_path = Path::new(cache_dir);
    let parent = cache_path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."));
    fs::create_dir_all(&parent).await?;
    let temp = create_temp_dir(&parent, "files-").await?;
    let result: AppResult<u64> = async {
        let mut bytes_total: u64 = 0;
        let total_bytes: u64 = entry.files.iter().map(|file| file.size).sum();
        let files_total = entry.files.len() as u64;
        let downloaded = Arc::new(AtomicU64::new(0));
        let files_done = Arc::new(AtomicU64::new(0));
        for chunk in entry.files.chunks(CONCURRENCY) {
            let results = join_all(chunk.iter().map(|file| {
                let url = format!("{base}/{}", encode_path(&file.path));
                let target = temp.join(&file.path);
                let downloaded = Arc::clone(&downloaded);
                let files_done = Arc::clone(&files_done);
                async move {
                    let content = fetch_file_bytes(
                        &url,
                        transport,
                        progress,
                        &downloaded,
                        total_bytes,
                        &files_done,
                        files_total,
                    )
                    .await?;
                    if let Some(parent) = target.parent() {
                        fs::create_dir_all(parent).await?;
                    }
                    fs::write(&target, &content).await?;
                    Ok::<u64, AppError>(content.len() as u64)
                }
            }))
            .await;
            for result in results {
                bytes_total += result?;
            }
        }
        progress.ensure_active()?;
        progress.emit("verify", serde_json::json!({ "transport": transport }));
        verify_file_manifest(&temp.to_string_lossy(), &entry.files).await?;
        progress.ensure_active()?;
        let _ = fs::remove_dir_all(cache_path).await;
        if let Some(parent) = cache_path.parent() {
            fs::create_dir_all(parent).await?;
        }
        fs::rename(&temp, cache_path).await?;
        Ok(bytes_total)
    }
    .await;
    if result.is_err() {
        let _ = fs::remove_dir_all(&temp).await;
    }
    result
}

async fn download_with_budget(
    url: &str,
    destination: &str,
    first_byte_ms: u64,
    total_ms: u64,
    max_bytes: u64,
    transport: &str,
    progress: &InstallProgress,
) -> AppResult<u64> {
    progress.ensure_active()?;
    let client = Client::builder()
        .timeout(Duration::from_millis(total_ms))
        .redirect(reqwest::redirect::Policy::limited(10))
        .build()?;
    let response =
        tokio::time::timeout(Duration::from_millis(first_byte_ms), client.get(url).send())
            .await
            .map_err(|_| AppError::environment("first byte timeout"))?
            .map_err(|error| AppError::environment(error.to_string()))?;
    if !response.status().is_success() {
        return Err(AppError::environment(format!(
            "HTTP {} for {url}",
            response.status().as_u16()
        )));
    }
    let total = response.content_length();
    if let Some(length) = total {
        if length > max_bytes {
            return Err(AppError::environment(format!(
                "archive exceeds {max_bytes} bytes"
            )));
        }
    }
    if let Some(parent) = Path::new(destination).parent() {
        fs::create_dir_all(parent).await?;
    }
    let result: AppResult<u64> = async {
        let mut file = fs::File::create(destination).await?;
        let mut stream = response.bytes_stream();
        let mut bytes: u64 = 0;
        let mut first = true;
        progress.download(transport, 0, total, None, None);
        loop {
            progress.ensure_active()?;
            let next = if first {
                tokio::time::timeout(Duration::from_millis(first_byte_ms), stream.next())
                    .await
                    .map_err(|_| AppError::environment("first byte timeout"))?
            } else {
                stream.next().await
            };
            first = false;
            let Some(chunk) = next else {
                break;
            };
            let chunk = chunk.map_err(|error| AppError::environment(error.to_string()))?;
            bytes += chunk.len() as u64;
            if bytes > max_bytes {
                return Err(AppError::environment(format!(
                    "archive exceeds {max_bytes} bytes"
                )));
            }
            file.write_all(&chunk).await?;
            progress.download(transport, bytes, total, None, None);
        }
        file.flush().await?;
        Ok(bytes)
    }
    .await;
    if result.is_err() {
        let _ = fs::remove_file(destination).await;
    }
    result
}

async fn only_repo_root(dir: &Path) -> PathBuf {
    let mut dirs = Vec::new();
    if let Ok(mut entries) = fs::read_dir(dir).await {
        while let Ok(Some(entry)) = entries.next_entry().await {
            if entry
                .file_type()
                .await
                .map(|kind| kind.is_dir())
                .unwrap_or(false)
            {
                dirs.push(entry.path());
            }
        }
    }
    if dirs.len() == 1 {
        dirs.remove(0)
    } else {
        dir.to_path_buf()
    }
}

pub(crate) async fn materialize_package(
    archive: &str,
    temp: &Path,
    entry: &RegistryEntry,
    progress: &InstallProgress,
) -> AppResult<String> {
    if entry.files.is_empty() {
        progress.emit("extract", serde_json::json!({ "transport": "archive" }));
        let skill_dir =
            extract_skill_from_archive(archive, &temp.to_string_lossy(), &entry.source.path)
                .await?;
        progress.ensure_active()?;
        progress.emit("verify", serde_json::json!({ "transport": "archive" }));
        verify_skill_dir(&skill_dir, &entry.files, &entry.hash).await?;
        return Ok(skill_dir);
    }
    progress.emit("extract", serde_json::json!({ "transport": "archive" }));
    let repo_dir = temp.join("repo");
    fs::create_dir_all(&repo_dir).await?;
    extract_repo_archive(archive, &repo_dir.to_string_lossy()).await?;
    progress.ensure_active()?;
    let root = only_repo_root(&repo_dir).await;
    let source_root = if entry.source.path.is_empty() {
        root
    } else {
        root.join(&entry.source.path)
    };
    let stage = temp.join("stage");
    for file in &entry.files {
        let from = source_root.join(&file.path);
        let to = stage.join(&file.path);
        if let Some(parent) = to.parent() {
            fs::create_dir_all(parent).await?;
        }
        fs::copy(&from, &to).await?;
    }
    progress.ensure_active()?;
    progress.emit("verify", serde_json::json!({ "transport": "archive" }));
    let stage_dir = stage.to_string_lossy().to_string();
    verify_file_manifest(&stage_dir, &entry.files).await?;
    let actual_hash = hash_file_set(&stage_dir, &entry.files).await?;
    if actual_hash != entry.hash {
        return Err(AppError::invalid_skill(format!(
            "registry hash mismatch: expected {}, got {actual_hash}",
            entry.hash
        )));
    }
    Ok(stage_dir)
}

async fn archive_transport_fetch(
    entry: &RegistryEntry,
    cache_dir: &str,
    progress: &InstallProgress,
) -> AppResult<u64> {
    progress.ensure_active()?;
    let cache_path = Path::new(cache_dir);
    let parent = cache_path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."));
    fs::create_dir_all(&parent).await?;
    let temp = create_temp_dir(&parent, "archive-").await?;
    let result: AppResult<u64> = async {
        let archive_part = temp.join("source.tar.gz.part");
        let archive = temp.join("source.tar.gz");
        let bytes = download_with_budget(
            &github_archive_url(&entry.source.repo, &entry.source.commit)?,
            &archive_part.to_string_lossy(),
            4_000,
            60_000,
            80 * 1024 * 1024,
            "archive",
            progress,
        )
        .await?;
        progress.ensure_active()?;
        fs::rename(&archive_part, &archive).await?;
        let skill_dir =
            materialize_package(&archive.to_string_lossy(), &temp, entry, progress).await?;
        progress.ensure_active()?;
        let _ = fs::remove_dir_all(cache_path).await;
        if let Some(parent) = cache_path.parent() {
            fs::create_dir_all(parent).await?;
        }
        fs::rename(&skill_dir, cache_path).await?;
        Ok(bytes)
    }
    .await;
    let _ = fs::remove_dir_all(&temp).await;
    result
}

async fn run_git(args: &[String], cwd: &Path, timeout_ms: u64) -> AppResult<String> {
    let mut command = Command::new("git");
    command.args(args).current_dir(cwd);
    let output = tokio::time::timeout(Duration::from_millis(timeout_ms), command.output())
        .await
        .map_err(|_| AppError::environment("git command timed out"))?
        .map_err(|error| AppError::environment(error.to_string()))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        return Err(AppError::environment(if stderr.is_empty() {
            stdout
        } else {
            stderr
        }));
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

async fn git_transport_fetch(
    entry: &RegistryEntry,
    cache_dir: &str,
    progress: &InstallProgress,
) -> AppResult<u64> {
    progress.ensure_active()?;
    progress.emit(
        "download",
        serde_json::json!({ "transport": "git", "indeterminate": true }),
    );
    let cache_path = Path::new(cache_dir);
    let parent = cache_path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."));
    fs::create_dir_all(&parent).await?;
    let temp = create_temp_dir(&parent, "git-").await?;
    let repo = temp.join("repo");
    let stage = temp.join("stage");
    let result: AppResult<u64> = async {
        fs::create_dir_all(&repo).await?;
        let url = format!("https://github.com/{}.git", entry.source.repo);
        let timeout = 120_000;
        run_git(&["init".into(), "--quiet".into()], &repo, timeout).await?;
        progress.ensure_active()?;
        run_git(
            &["remote".into(), "add".into(), "origin".into(), url],
            &repo,
            timeout,
        )
        .await?;
        run_git(
            &[
                "fetch".into(),
                "--quiet".into(),
                "--depth".into(),
                "1".into(),
                "origin".into(),
                entry.source.commit.clone(),
            ],
            &repo,
            timeout,
        )
        .await?;
        progress.ensure_active()?;
        let package_path = entry.source.path.clone();
        let checkout_target = if package_path.is_empty() {
            ".".to_string()
        } else {
            format!("{package_path}/")
        };
        run_git(
            &[
                "checkout".into(),
                "--quiet".into(),
                "FETCH_HEAD".into(),
                "--".into(),
                checkout_target,
            ],
            &repo,
            timeout,
        )
        .await?;
        let source_root = if package_path.is_empty() {
            repo.clone()
        } else {
            repo.join(&package_path)
        };
        for file in &entry.files {
            let from = source_root.join(&file.path);
            let to = stage.join(&file.path);
            if let Some(parent) = to.parent() {
                fs::create_dir_all(parent).await?;
            }
            fs::copy(&from, &to).await?;
        }
        progress.ensure_active()?;
        progress.emit("verify", serde_json::json!({ "transport": "git" }));
        verify_file_manifest(&stage.to_string_lossy(), &entry.files).await?;
        progress.ensure_active()?;
        let _ = fs::remove_dir_all(cache_path).await;
        if let Some(parent) = cache_path.parent() {
            fs::create_dir_all(parent).await?;
        }
        fs::rename(&stage, cache_path).await?;
        Ok(entry.files.iter().map(|file| file.size).sum())
    }
    .await;
    let _ = fs::remove_dir_all(&temp).await;
    result
}

pub async fn acquire_skill(
    entry: &RegistryEntry,
    cache_dir: &str,
    progress: &InstallProgress,
) -> AppResult<AcquiredSkill> {
    #[derive(Clone, Copy)]
    enum Transport {
        Cache,
        Archive,
        Raw,
        Jsdelivr,
        Git,
    }
    let transports = [
        Transport::Cache,
        Transport::Archive,
        Transport::Raw,
        Transport::Jsdelivr,
        Transport::Git,
    ];
    let mut attempts = Vec::new();
    for transport in transports {
        progress.ensure_active()?;
        let id = match transport {
            Transport::Cache => "cache",
            Transport::Archive => "archive",
            Transport::Raw => "raw",
            Transport::Jsdelivr => "jsdelivr",
            Transport::Git => "git",
        };
        let available = match transport {
            Transport::Cache => cache_available(entry, cache_dir).await,
            Transport::Archive => true,
            Transport::Raw | Transport::Jsdelivr => !entry.files.is_empty(),
            Transport::Git => !entry.files.is_empty() && !entry.source.repo.is_empty(),
        };
        if !available {
            continue;
        }
        progress.source_attempt(id, "trying", 0, 0, None);
        let started = Instant::now();
        let result: AppResult<(String, u64)> = match transport {
            Transport::Cache => {
                let bytes: u64 = entry.files.iter().map(|file| file.size).sum();
                Ok((cache_dir.to_string(), bytes))
            }
            Transport::Archive => archive_transport_fetch(entry, cache_dir, progress)
                .await
                .map(|bytes| (cache_dir.to_string(), bytes)),
            Transport::Raw => {
                let base = raw_base(entry);
                file_transport_fetch(entry, cache_dir, &base, "raw", progress)
                    .await
                    .map(|bytes| (cache_dir.to_string(), bytes))
            }
            Transport::Jsdelivr => {
                let base = jsdelivr_base(entry);
                file_transport_fetch(entry, cache_dir, &base, "jsdelivr", progress)
                    .await
                    .map(|bytes| (cache_dir.to_string(), bytes))
            }
            Transport::Git => git_transport_fetch(entry, cache_dir, progress)
                .await
                .map(|bytes| (cache_dir.to_string(), bytes)),
        };
        let elapsed_ms = started.elapsed().as_millis();
        match result {
            Ok((dir, bytes)) => {
                progress.source_attempt(id, "ok", bytes, elapsed_ms, None);
                attempts.push(AcquireAttempt {
                    transport: id.to_string(),
                    outcome: "ok".to_string(),
                    bytes,
                    elapsed_ms,
                    error: None,
                });
                return Ok(AcquiredSkill {
                    dir,
                    transport: id.to_string(),
                    attempts,
                });
            }
            Err(error) => {
                if progress.ensure_active().is_err() {
                    return Err(error);
                }
                progress.source_attempt(id, "failed", 0, elapsed_ms, Some(&error.message));
                attempts.push(AcquireAttempt {
                    transport: id.to_string(),
                    outcome: "failed".to_string(),
                    bytes: 0,
                    elapsed_ms,
                    error: Some(error.message),
                });
            }
        }
    }
    let detail = attempts
        .iter()
        .map(|attempt| {
            format!(
                "{}: {}",
                attempt.transport,
                attempt
                    .error
                    .clone()
                    .unwrap_or_else(|| "failed".to_string())
            )
        })
        .collect::<Vec<_>>()
        .join("; ");
    Err(AppError::environment(format!(
        "all transports failed ({detail})"
    )))
}

pub async fn acquire_skill_default(home: &str, entry: &RegistryEntry) -> AppResult<AcquiredSkill> {
    acquire_skill(
        entry,
        &registry_source_cache_dir(home, &entry.hash),
        &InstallProgress::default(),
    )
    .await
}
