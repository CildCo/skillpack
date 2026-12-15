use crate::types::{RegistryIndex, SkillContentResult};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

const MAX_BYTES: usize = 512 * 1024;

fn cache() -> &'static Mutex<HashMap<String, String>> {
    static CACHE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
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

pub async fn read_skill_content(
    index: Option<&RegistryIndex>,
    package_id: &str,
    skill_id: &str,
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
    let segments: Vec<&str> = skill
        .path
        .split('/')
        .filter(|part| !part.is_empty())
        .collect();
    if segments.is_empty() || segments.iter().any(|part| *part == "." || *part == "..") {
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
                    if let Ok(mut cache) = cache().lock() {
                        cache.insert(key, text.clone());
                    }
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
