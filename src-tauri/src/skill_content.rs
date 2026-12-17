use crate::archive::extract_skill_from_archive;
use crate::registry_install::relative_to_package;
use crate::types::{RegistryEntry, RegistryIndex, SkillContentResult};
use crate::util::random_suffix;
use std::collections::HashMap;
use std::path::{Component, Path};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

const MAX_BYTES: usize = 512 * 1024;

fn cache() -> &'static Mutex<HashMap<String, String>> {
    static CACHE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn valid_relative_path(path: &str, allow_empty: bool) -> bool {
    if path.is_empty() {
        return allow_empty;
    }
    if path.starts_with('/')
        || path.starts_with('\\')
        || path.contains('\\')
        || path.contains(':')
    {
        return false;
    }
    let mut components = 0;
    for component in Path::new(path).components() {
        match component {
            Component::Normal(_) => components += 1,
            _ => return false,
        }
    }
    components > 0
        && path
            .split('/')
            .all(|part| !part.is_empty() && part != "." && part != "..")
}

fn valid_repo(repo: &str) -> bool {
    let mut parts = repo.split('/');
    let (Some(owner), Some(name), None) = (parts.next(), parts.next(), parts.next()) else {
        return false;
    };
    let valid = |part: &str| {
        !part.is_empty()
            && part
                .chars()
                .next()
                .map(|ch| ch.is_ascii_alphanumeric())
                .unwrap_or(false)
            && part
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '_' | '.' | '-'))
    };
    valid(owner) && valid(name)
}

fn valid_commit(commit: &str) -> bool {
    commit.len() == 40
        && commit
            .chars()
            .all(|ch| ch.is_ascii_hexdigit() && !ch.is_ascii_uppercase())
}

fn cache_text(key: &str, text: &str) {
    if let Ok(mut cache) = cache().lock() {
        cache.insert(key.to_string(), text.to_string());
    }
}

async fn read_local_skill_content(
    home: &str,
    entry: &RegistryEntry,
    relative: &str,
    archive_override: Option<&Path>,
) -> Option<String> {
    let cache_root = Path::new(home)
        .join(".skillpack")
        .join("cache")
        .join("sources")
        .join(&entry.hash);
    let cache_file = if relative.is_empty() {
        cache_root.join("SKILL.md")
    } else {
        cache_root.join(relative).join("SKILL.md")
    };
    if let Ok(text) = tokio::fs::read_to_string(&cache_file).await {
        if text.len() <= MAX_BYTES {
            return Some(text);
        }
    }
    let archive = match archive_override {
        Some(path) => path.to_path_buf(),
        None => {
            let dir = std::env::var("SKILLPACK_REGISTRY_ARCHIVE_DIR").ok()?;
            if dir.is_empty() {
                return None;
            }
            let path = Path::new(&dir).join(format!(
                "{}-{}.tar.gz",
                entry.source.repo.replace('/', "-"),
                entry.source.commit
            ));
            if !path.is_file() {
                return None;
            }
            path
        }
    };
    if !archive.is_file() {
        return None;
    }
    let temp = Path::new(home)
        .join(".skillpack")
        .join("cache")
        .join(format!("content-{}", random_suffix()));
    let result = async {
        tokio::fs::create_dir_all(&temp).await.ok()?;
        let extracted = extract_skill_from_archive(
            &archive.to_string_lossy(),
            &temp.to_string_lossy(),
            &entry.source.path,
        )
        .await
        .ok()?;
        let file = if relative.is_empty() {
            Path::new(&extracted).join("SKILL.md")
        } else {
            Path::new(&extracted).join(relative).join("SKILL.md")
        };
        let text = tokio::fs::read_to_string(&file).await.ok()?;
        (text.len() <= MAX_BYTES).then_some(text)
    }
    .await;
    let _ = tokio::fs::remove_dir_all(&temp).await;
    result
}

pub async fn read_skill_content(
    index: Option<&RegistryIndex>,
    home: &str,
    package_id: &str,
    skill_id: &str,
) -> SkillContentResult {
    read_skill_content_inner(index, home, package_id, skill_id, None).await
}

pub async fn read_skill_content_from_archive(
    index: Option<&RegistryIndex>,
    home: &str,
    package_id: &str,
    skill_id: &str,
    archive: &Path,
) -> SkillContentResult {
    read_skill_content_inner(index, home, package_id, skill_id, Some(archive)).await
}

async fn read_skill_content_inner(
    index: Option<&RegistryIndex>,
    home: &str,
    package_id: &str,
    skill_id: &str,
    archive_override: Option<&Path>,
) -> SkillContentResult {
    let Some(entry) =
        index.and_then(|index| index.entries.iter().find(|item| item.id == package_id))
    else {
        return SkillContentResult {
            text: None,
            error: Some("package not found".to_string()),
        };
    };
    let Some(skill) = entry.skills.iter().find(|item| item.id == skill_id) else {
        return SkillContentResult {
            text: None,
            error: Some("skill not found".to_string()),
        };
    };
    if !valid_repo(&entry.source.repo) || !valid_commit(&entry.source.commit) {
        return SkillContentResult {
            text: None,
            error: Some("invalid source".to_string()),
        };
    }
    if !valid_relative_path(&skill.path, false) {
        return SkillContentResult {
            text: None,
            error: Some("invalid skill path".to_string()),
        };
    }
    let relative = relative_to_package(&skill.path, &entry.source.path);
    let relative = relative.trim_matches('/').to_string();
    if !valid_relative_path(&relative, true) {
        return SkillContentResult {
            text: None,
            error: Some("invalid skill path".to_string()),
        };
    }
    let key = format!(
        "{}@{}:{}",
        entry.source.repo, entry.source.commit, skill.path
    );
    if let Ok(cache) = cache().lock() {
        if let Some(text) = cache.get(&key) {
            return SkillContentResult {
                text: Some(text.clone()),
                error: None,
            };
        }
    }
    if let Some(text) = read_local_skill_content(home, entry, &relative, archive_override).await {
        cache_text(&key, &text);
        return SkillContentResult {
            text: Some(text),
            error: None,
        };
    }
    let url = format!(
        "https://raw.githubusercontent.com/{}/{}/{}/SKILL.md",
        entry.source.repo, entry.source.commit, skill.path
    );
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_millis(10_000))
        .build()
    {
        Ok(client) => client,
        Err(error) => {
            return SkillContentResult {
                text: None,
                error: Some(error.to_string()),
            };
        }
    };
    match client.get(&url).send().await {
        Ok(response) => {
            if !response.status().is_success() {
                return SkillContentResult {
                    text: None,
                    error: Some(format!("HTTP {}", response.status().as_u16())),
                };
            }
            match response.text().await {
                Ok(text) => {
                    if text.len() > MAX_BYTES {
                        return SkillContentResult {
                            text: None,
                            error: Some("file too large".to_string()),
                        };
                    }
                    cache_text(&key, &text);
                    SkillContentResult {
                        text: Some(text),
                        error: None,
                    }
                }
                Err(error) => SkillContentResult {
                    text: None,
                    error: Some(error.to_string()),
                },
            }
        }
        Err(error) => SkillContentResult {
            text: None,
            error: Some(error.to_string()),
        },
    }
}
