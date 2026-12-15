use crate::error::{AppError, AppResult};
use crate::util::{now_millis, random_suffix};
use flate2::read::GzDecoder;
use regex::Regex;
use reqwest::Client;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::fs;
use tokio::io::AsyncWriteExt;

const MAX_ARCHIVE_BYTES: u64 = 10 * 1024 * 1024;
const REPO_MAX_FILES: usize = 50_000;
const REPO_MAX_BYTES: u64 = 1536 * 1024 * 1024;

fn repo_regex() -> Regex {
    Regex::new(r"^[A-Za-z0-9][A-Za-z0-9_.-]*/[A-Za-z0-9][A-Za-z0-9_.-]*$").expect("repo regex")
}

fn commit_regex() -> Regex {
    Regex::new(r"^[0-9a-f]{40}$").expect("commit regex")
}

pub fn github_archive_url(repo: &str, commit: &str) -> AppResult<String> {
    if !repo_regex().is_match(repo) {
        return Err(AppError::config(format!("invalid registry repo: {repo}")));
    }
    if !commit_regex().is_match(commit) {
        return Err(AppError::config(format!(
            "invalid registry commit: {commit}"
        )));
    }
    Ok(format!(
        "https://codeload.github.com/{repo}/tar.gz/{commit}"
    ))
}

pub fn is_safe_archive_path(path: &str) -> bool {
    let normalized = path.replace('\\', "/");
    if normalized.starts_with('/') {
        return false;
    }
    if normalized.len() >= 3
        && normalized.as_bytes()[0].is_ascii_alphabetic()
        && normalized.as_bytes()[1] == b':'
        && normalized.as_bytes()[2] == b'/'
    {
        return false;
    }
    !normalized.split('/').any(|part| part == "..")
}

#[derive(Clone, Debug, Default)]
pub struct DownloadOptions {
    pub allow_insecure_localhost: bool,
    pub max_bytes: Option<u64>,
    pub timeout_ms: Option<u64>,
}

pub async fn download_archive(
    url: &str,
    destination: &str,
    options: DownloadOptions,
) -> AppResult<()> {
    let parsed = url::Url::parse(url)?;
    let is_local = options.allow_insecure_localhost
        && parsed.scheme() == "http"
        && matches!(parsed.host_str(), Some("127.0.0.1") | Some("localhost"));
    if parsed.scheme() != "https" && !is_local {
        return Err(AppError::config(format!(
            "archive URL must be HTTPS: {url}"
        )));
    }
    let timeout = Duration::from_millis(options.timeout_ms.unwrap_or(20_000));
    let client = Client::builder()
        .timeout(timeout)
        .redirect(reqwest::redirect::Policy::limited(10))
        .build()?;
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|error| AppError::environment(format!("archive download failed: {error}")))?;
    if !response.status().is_success() {
        return Err(AppError::environment(format!(
            "archive download failed: HTTP {}",
            response.status().as_u16()
        )));
    }
    let max_bytes = options.max_bytes.unwrap_or(MAX_ARCHIVE_BYTES);
    if let Some(length) = response.content_length() {
        if length > max_bytes {
            return Err(AppError::invalid_skill("archive is too large"));
        }
    }
    let mut stream = response.bytes_stream();
    use futures_util::StreamExt;
    let mut buffer: Vec<u8> = Vec::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        if buffer.len() as u64 + chunk.len() as u64 > max_bytes {
            return Err(AppError::invalid_skill("archive is too large"));
        }
        buffer.extend_from_slice(&chunk);
    }
    if let Some(parent) = Path::new(destination).parent() {
        fs::create_dir_all(parent).await?;
    }
    let mut file = fs::File::create(destination).await?;
    file.write_all(&buffer).await?;
    file.flush().await?;
    Ok(())
}

fn extract_archive_blocking(
    archive_path: PathBuf,
    dest_dir: PathBuf,
    strip: usize,
    max_files: usize,
    max_bytes: u64,
) -> AppResult<()> {
    std::fs::create_dir_all(&dest_dir)
        .map_err(|error| AppError::invalid_skill(error.to_string()))?;
    let file = std::fs::File::open(&archive_path)
        .map_err(|error| AppError::invalid_skill(error.to_string()))?;
    let decoder = GzDecoder::new(file);
    let mut archive = tar::Archive::new(decoder);
    let entries = archive
        .entries()
        .map_err(|error| AppError::invalid_skill(error.to_string()))?;
    let mut files = 0usize;
    let mut bytes = 0u64;
    let mut over_limit = false;
    let mut unsafe_entry = false;
    let mut extracted_paths: Vec<PathBuf> = Vec::new();
    for entry in entries {
        let mut entry = match entry {
            Ok(entry) => entry,
            Err(error) => {
                let _ = std::fs::remove_dir_all(&dest_dir);
                return Err(AppError::invalid_skill(error.to_string()));
            }
        };
        let entry_type = entry.header().entry_type();
        if entry_type.is_symlink() || entry_type.is_hard_link() {
            continue;
        }
        let raw_path = entry
            .path()
            .map_err(|error| AppError::invalid_skill(error.to_string()))?
            .to_string_lossy()
            .to_string();
        let normalized = raw_path.replace('\\', "/");
        if !is_safe_archive_path(&normalized) {
            unsafe_entry = true;
            continue;
        }
        let segments: Vec<&str> = normalized
            .split('/')
            .filter(|part| !part.is_empty())
            .collect();
        if segments.len() <= strip {
            continue;
        }
        let relative = segments[strip..].join("/");
        if relative.is_empty() {
            continue;
        }
        files += 1;
        let declared_size = entry.header().size().unwrap_or(0);
        bytes += declared_size;
        if files > max_files || bytes > max_bytes {
            over_limit = true;
            break;
        }
        let target = dest_dir.join(&relative);
        if entry_type.is_dir() {
            let _ = std::fs::create_dir_all(&target);
            continue;
        }
        if let Some(parent) = target.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let mut out = match std::fs::File::create(&target) {
            Ok(out) => out,
            Err(error) => {
                let _ = std::fs::remove_dir_all(&dest_dir);
                return Err(AppError::invalid_skill(error.to_string()));
            }
        };
        if let Err(error) = std::io::copy(&mut entry, &mut out) {
            let _ = std::fs::remove_dir_all(&dest_dir);
            return Err(AppError::invalid_skill(error.to_string()));
        }
        extracted_paths.push(target);
    }
    if over_limit || unsafe_entry {
        let _ = std::fs::remove_dir_all(&dest_dir);
        return Err(AppError::invalid_skill(if over_limit {
            "archive exceeds file or size limits"
        } else {
            "archive contains an unsafe entry"
        }));
    }
    Ok(())
}

async fn extract_archive(
    archive_path: &str,
    dest_dir: &str,
    strip: usize,
    max_files: usize,
    max_bytes: u64,
) -> AppResult<()> {
    let archive_path = PathBuf::from(archive_path);
    let dest_dir = PathBuf::from(dest_dir);
    tokio::task::spawn_blocking(move || {
        extract_archive_blocking(archive_path, dest_dir, strip, max_files, max_bytes)
    })
    .await
    .map_err(|error| AppError::environment(error.to_string()))?
}

pub async fn extract_repo_archive(archive_path: &str, dest_dir: &str) -> AppResult<()> {
    extract_archive(archive_path, dest_dir, 0, REPO_MAX_FILES, REPO_MAX_BYTES).await
}

pub async fn extract_skill_from_archive(
    archive_path: &str,
    dest_dir: &str,
    skill_path: &str,
) -> AppResult<String> {
    if skill_path.is_empty() || !is_safe_archive_path(skill_path) {
        return Err(AppError::invalid_skill(format!(
            "invalid skill path: {skill_path}"
        )));
    }
    let temp = Path::new(dest_dir).join(format!(
        "extract-{}-{}",
        now_millis(),
        &random_suffix()[..6]
    ));
    fs::create_dir_all(&temp).await?;
    let temp_string = temp.to_string_lossy().to_string();
    let result = async {
        extract_archive(
            archive_path,
            &temp_string,
            1,
            REPO_MAX_FILES,
            REPO_MAX_BYTES,
        )
        .await?;
        let normalized_skill_path = skill_path.replace('\\', "/");
        let skill_segments: Vec<&str> = normalized_skill_path
            .split('/')
            .filter(|part| !part.is_empty() && *part != ".")
            .collect();
        if skill_segments.contains(&"..") {
            return Err(AppError::invalid_skill(format!(
                "skill path escapes archive: {skill_path}"
            )));
        }
        let mut skill_dir = temp.clone();
        for segment in skill_segments {
            skill_dir.push(segment);
        }
        let marker = skill_dir.join("SKILL.md");
        fs::metadata(&marker).await.map_err(|_| {
            AppError::invalid_skill(format!("SKILL.md not found in {}", skill_path))
        })?;
        Ok::<String, AppError>(skill_dir.to_string_lossy().to_string())
    }
    .await;
    if result.is_err() {
        let _ = fs::remove_dir_all(&temp).await;
    }
    result
}
