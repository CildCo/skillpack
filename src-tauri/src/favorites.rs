use crate::error::{AppError, AppResult};
use crate::util::{now_iso, random_suffix};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::Path;
use std::sync::LazyLock;
use tokio::fs;

const MAX_FAVORITES: usize = 200;
const MAX_NOTE_CHARS: usize = 300;

static SKILL_NAME_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[a-zA-Z0-9][a-zA-Z0-9._-]*$").expect("skill name regex"));

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteSkill {
    pub skill_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    #[serde(default)]
    pub added_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FavoritesFile {
    version: u32,
    #[serde(default)]
    items: Vec<FavoriteSkill>,
}

impl Default for FavoritesFile {
    fn default() -> Self {
        Self {
            version: 1,
            items: Vec::new(),
        }
    }
}

pub fn favorites_path(home: &str) -> String {
    Path::new(home)
        .join(".skillpack")
        .join("favorites.json")
        .to_string_lossy()
        .to_string()
}

fn normalize_items(items: Vec<FavoriteSkill>) -> AppResult<Vec<FavoriteSkill>> {
    if items.len() > MAX_FAVORITES {
        return Err(AppError::config(format!(
            "favorites cannot contain more than {MAX_FAVORITES} items"
        )));
    }
    let mut seen = HashSet::new();
    let mut normalized = Vec::with_capacity(items.len());
    for mut item in items {
        let name = item.skill_name.trim().to_string();
        if name.is_empty() || name.len() > 128 || !SKILL_NAME_RE.is_match(&name) {
            return Err(AppError::config(format!(
                "favorite skill name is invalid: {}",
                item.skill_name
            )));
        }
        if !seen.insert(name.clone()) {
            return Err(AppError::config(format!(
                "duplicate favorite skill: {name}"
            )));
        }
        item.skill_name = name;
        item.note = item.note.and_then(|note| {
            let trimmed = note.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        });
        if let Some(note) = &item.note {
            if note.chars().count() > MAX_NOTE_CHARS {
                return Err(AppError::config(format!(
                    "favorite note cannot exceed {MAX_NOTE_CHARS} characters"
                )));
            }
        }
        if item.added_at.trim().is_empty() {
            item.added_at = now_iso();
        }
        normalized.push(item);
    }
    Ok(normalized)
}

pub async fn load_favorites(home: &str) -> AppResult<Vec<FavoriteSkill>> {
    let path = favorites_path(home);
    if fs::metadata(&path).await.is_err() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(&path)
        .await
        .map_err(|error| AppError::config(format!("Invalid favorites.json: {error}")))?;
    let file: FavoritesFile = serde_json::from_str(&raw)
        .map_err(|error| AppError::config(format!("Invalid favorites.json: {error}")))?;
    if file.version != 1 {
        return Err(AppError::config(
            "Invalid favorites.json: version must be 1",
        ));
    }
    normalize_items(file.items)
}

pub async fn save_favorites(
    home: &str,
    items: Vec<FavoriteSkill>,
) -> AppResult<Vec<FavoriteSkill>> {
    let normalized = normalize_items(items)?;
    fs::create_dir_all(Path::new(home).join(".skillpack"))
        .await
        .map_err(|error| AppError::config(error.to_string()))?;
    let path = favorites_path(home);
    let temp = format!(
        "{}.tmp-{}-{}",
        path,
        std::process::id(),
        &random_suffix()[..8]
    );
    let file = FavoritesFile {
        version: 1,
        items: normalized.clone(),
    };
    let payload =
        serde_json::to_vec_pretty(&file).map_err(|error| AppError::config(error.to_string()))?;
    fs::write(&temp, payload)
        .await
        .map_err(|error| AppError::config(error.to_string()))?;
    if let Err(error) = fs::rename(&temp, &path).await {
        let _ = fs::remove_file(&temp).await;
        return Err(AppError::config(error.to_string()));
    }
    Ok(normalized)
}
