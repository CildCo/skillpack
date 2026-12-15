use crate::error::{AppError, AppResult};
use crate::registry::{parse_registry_index, registry_cache_path, registry_meta_path};
use crate::types::{
    IndexMeta, IndexMetaSource, RegistryIndex, RegistryStatus, RegistryTranslations,
    RegistryUpdateLocal, RegistryUpdateRemote, RegistryUpdateStatus, SkillpackConfig,
};
use crate::util::{now_iso, now_millis};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, UNIX_EPOCH};
use tokio::fs;

const BUNDLED_INDEX: &str = include_str!("../../registry/index.json");
const BUNDLED_META: &str = include_str!("../../registry/index.meta.json");
const BUNDLED_ZH: &str = include_str!("../../registry/i18n/zh.json");
const ETAG_HEADER: &str = "etag";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryMeta {
    pub source_url: String,
    #[serde(default)]
    pub fetched_at: Option<String>,
    #[serde(default)]
    pub etag: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub index_hash: Option<String>,
}

#[derive(Clone, Debug)]
pub struct RegistryCache {
    pub index: Option<RegistryIndex>,
    pub meta: Option<RegistryMeta>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct UpdateState {
    #[serde(default)]
    source_url: Option<String>,
    #[serde(default)]
    etag: Option<String>,
    #[serde(default)]
    checked_at: Option<String>,
    #[serde(default)]
    remote: Option<RemoteMetaSummary>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoteMetaSummary {
    generated_at: String,
    entry_count: u64,
    index_hash: String,
}

struct CachedIndex {
    mtime_nanos: u128,
    size: u64,
    source_url: String,
    index: RegistryIndex,
}

fn index_cache() -> &'static Mutex<HashMap<String, CachedIndex>> {
    static CACHE: OnceLock<Mutex<HashMap<String, CachedIndex>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn clear_registry_index_cache() {
    if let Ok(mut cache) = index_cache().lock() {
        cache.clear();
    }
}

fn index_meta_path(home: &str) -> String {
    Path::new(home)
        .join(".skillpack")
        .join("registry")
        .join("index.meta.json")
        .to_string_lossy()
        .to_string()
}

fn update_state_path(home: &str) -> String {
    Path::new(home)
        .join(".skillpack")
        .join("registry")
        .join("update.json")
        .to_string_lossy()
        .to_string()
}

fn validate_meta(meta: &IndexMeta) -> AppResult<()> {
    if meta.schema_version != 1 {
        return Err(AppError::config("Invalid index meta"));
    }
    if meta.generated_at.is_empty() {
        return Err(AppError::config("Invalid index meta"));
    }
    if meta.index_hash.len() != 64 || !meta.index_hash.chars().all(|ch| ch.is_ascii_hexdigit()) {
        return Err(AppError::config("Invalid index meta"));
    }
    url::Url::parse(&meta.index_url)?;
    Ok(())
}

fn parse_meta(raw: &str) -> AppResult<IndexMeta> {
    let meta: IndexMeta = serde_json::from_str(raw)
        .map_err(|error| AppError::config(format!("Invalid index meta: {error}")))?;
    validate_meta(&meta)?;
    Ok(meta)
}

pub fn normalize_repo_address(value: &str) -> Option<String> {
    let trimmed = value.trim().trim_end_matches(".git").trim_end_matches('/');
    let candidate = if let Some(rest) = trimmed.strip_prefix("https://github.com/") {
        rest
    } else if let Some(rest) = trimmed.strip_prefix("http://github.com/") {
        rest
    } else if let Some(rest) = trimmed.strip_prefix("git@github.com:") {
        rest
    } else {
        trimmed
    };
    let parts: Vec<&str> = candidate
        .split('/')
        .filter(|part| !part.is_empty())
        .collect();
    if parts.len() != 2 {
        return None;
    }
    let valid = |part: &str| {
        !part.is_empty()
            && part
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-'))
    };
    if valid(parts[0]) && valid(parts[1]) {
        Some(format!("{}/{}", parts[0], parts[1]))
    } else {
        None
    }
}

pub fn official_repo() -> Option<String> {
    if let Ok(value) = std::env::var("SKILLPACK_OFFICIAL_REPO") {
        if let Some(repo) = normalize_repo_address(&value) {
            return Some(repo);
        }
    }
    option_env!("SKILLPACK_OFFICIAL_REPO").and_then(normalize_repo_address)
}

pub fn official_repo_url() -> Option<String> {
    official_repo().map(|repo| format!("https://github.com/{repo}"))
}

fn official_branch() -> String {
    if let Ok(value) = std::env::var("SKILLPACK_OFFICIAL_BRANCH") {
        if !value.trim().is_empty() {
            return value.trim().to_string();
        }
    }
    option_env!("SKILLPACK_OFFICIAL_BRANCH")
        .map(str::to_string)
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "main".to_string())
}

pub fn official_index_url_for(repo: &str, branch: &str) -> Option<String> {
    let repo = normalize_repo_address(repo)?;
    let branch = branch.trim();
    if branch.is_empty() {
        return None;
    }
    Some(format!(
        "https://raw.githubusercontent.com/{repo}/{branch}/registry/index.json"
    ))
}

pub fn official_index_url() -> Option<String> {
    let repo = official_repo()?;
    official_index_url_for(&repo, &official_branch())
}

pub fn resolve_registry_url(config: &SkillpackConfig) -> String {
    if let Some(url) = &config.registry.url {
        if !url.is_empty() {
            return url.clone();
        }
    }
    if let Ok(value) = std::env::var("SKILLPACK_REGISTRY_URL") {
        if !value.trim().is_empty() {
            return value;
        }
    }
    official_index_url().unwrap_or_default()
}

pub fn is_custom_registry(config: &SkillpackConfig) -> bool {
    config
        .registry
        .url
        .as_deref()
        .map(|value| !value.trim().is_empty())
        .unwrap_or(false)
}

fn cache_source_matches(meta: &RegistryMeta, effective_url: &str) -> bool {
    !effective_url.is_empty() && meta.source_url == effective_url
}

fn assert_url(url: &str) -> AppResult<()> {
    let parsed = url::Url::parse(url)?;
    if parsed.scheme() == "https" {
        return Ok(());
    }
    let local = parsed.scheme() == "http"
        && matches!(parsed.host_str(), Some("127.0.0.1") | Some("localhost"))
        && std::env::var("SKILLPACK_ALLOW_INSECURE_REGISTRY")
            .ok()
            .as_deref()
            == Some("1");
    if !local {
        return Err(AppError::config("registry URL must be HTTPS"));
    }
    Ok(())
}

pub fn resolve_meta_url(config: &SkillpackConfig, index_url: &str) -> Option<String> {
    if let Some(url) = &config.registry.meta_url {
        if !url.is_empty() {
            return Some(url.clone());
        }
    }
    if index_url.ends_with("/index.json") {
        return Some(format!(
            "{}index.meta.json",
            &index_url[..index_url.len() - "index.json".len()]
        ));
    }
    None
}

pub async fn read_index_meta(home: &str) -> Option<IndexMeta> {
    if let Ok(raw) = fs::read_to_string(index_meta_path(home)).await {
        if let Ok(meta) = parse_meta(&raw) {
            return Some(meta);
        }
    }
    parse_meta(BUNDLED_META).ok()
}

pub async fn read_index_meta_for(home: &str, config: &SkillpackConfig) -> Option<IndexMeta> {
    let effective = resolve_registry_url(config);
    if !effective.is_empty() {
        if let Ok(raw) = fs::read_to_string(index_meta_path(home)).await {
            if let Ok(meta) = parse_meta(&raw) {
                if meta.index_url == effective {
                    return Some(meta);
                }
            }
        }
    }
    parse_meta(BUNDLED_META).ok()
}

fn summarize_meta(meta: &IndexMeta) -> RemoteMetaSummary {
    RemoteMetaSummary {
        generated_at: meta.generated_at.clone(),
        entry_count: meta.entry_count,
        index_hash: meta.index_hash.clone(),
    }
}

fn is_update_available(local: Option<&IndexMeta>, remote: &RemoteMetaSummary) -> bool {
    match local {
        None => true,
        Some(local) => {
            local.index_hash != remote.index_hash || local.generated_at != remote.generated_at
        }
    }
}

async fn read_update_state(home: &str) -> UpdateState {
    match fs::read_to_string(update_state_path(home)).await {
        Ok(raw) => serde_json::from_str(&raw).unwrap_or_default(),
        Err(_) => UpdateState::default(),
    }
}

fn derive_index_meta(index: &RegistryIndex) -> IndexMeta {
    let mut tier_counts: BTreeMap<String, u64> = BTreeMap::new();
    for tier in ["official", "verified", "community", "blocked"] {
        tier_counts.insert(tier.to_string(), 0);
    }
    let mut source_counts: BTreeMap<String, IndexMetaSource> = BTreeMap::new();
    for entry in &index.entries {
        *tier_counts.entry(entry.tier.clone()).or_insert(0) += 1;
        let id = entry
            .source_id
            .clone()
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| "unknown".to_string());
        let source = source_counts
            .entry(id.clone())
            .or_insert_with(|| IndexMetaSource {
                id,
                source_type: "repo".to_string(),
                count: 0,
                url: None,
            });
        source.count += 1;
    }
    let json = serde_json::to_string(index).unwrap_or_default();
    let mut hash = Sha256::new();
    hash.update(json.as_bytes());
    IndexMeta {
        schema_version: 1,
        generated_at: index.generated_at.clone(),
        entry_count: index.entries.len() as u64,
        tier_counts,
        sources: source_counts.into_values().collect(),
        index_hash: hex::encode(hash.finalize()),
        index_url: index.registry_url.clone(),
    }
}

async fn write_index_meta(home: &str, meta: &IndexMeta) -> AppResult<()> {
    fs::create_dir_all(Path::new(home).join(".skillpack").join("registry")).await?;
    fs::write(
        index_meta_path(home),
        format!("{}\n", serde_json::to_string_pretty(meta)?),
    )
    .await?;
    Ok(())
}

async fn fetch_and_store_index_meta(
    home: &str,
    config: &SkillpackConfig,
    index: &RegistryIndex,
) -> AppResult<IndexMeta> {
    let url = resolve_meta_url(config, &index.registry_url);
    let mut meta: Option<IndexMeta> = None;
    if let Some(url) = url {
        if assert_url(&url).is_ok() {
            let client = Client::builder()
                .timeout(Duration::from_millis(20_000))
                .build()?;
            if let Ok(response) = client.get(&url).send().await {
                if response.status().is_success() {
                    if let Ok(text) = response.text().await {
                        if text.len() <= 64 * 1024 {
                            if let Ok(parsed) = parse_meta(&text) {
                                meta = Some(parsed);
                            }
                        }
                    }
                }
            }
        }
    }
    let stored = meta.unwrap_or_else(|| derive_index_meta(index));
    write_index_meta(home, &stored).await?;
    Ok(stored)
}

async fn write_update_state(home: &str, state: &UpdateState) -> AppResult<()> {
    fs::create_dir_all(Path::new(home).join(".skillpack").join("registry")).await?;
    fs::write(update_state_path(home), serde_json::to_string(state)?).await?;
    Ok(())
}

pub async fn check_index_update(home: &str, config: &SkillpackConfig) -> RegistryUpdateStatus {
    let index_url = resolve_registry_url(config);
    let meta_url = if index_url.is_empty() {
        None
    } else {
        resolve_meta_url(config, &index_url)
    };
    let local = read_index_meta_for(home, config).await;
    let checked_at = now_iso();
    let local_state = RegistryUpdateLocal {
        generated_at: local.as_ref().map(|meta| meta.generated_at.clone()),
        entry_count: local.as_ref().map(|meta| meta.entry_count).unwrap_or(0),
        index_hash: local.as_ref().map(|meta| meta.index_hash.clone()),
    };
    let Some(meta_url) = meta_url else {
        return RegistryUpdateStatus {
            available: false,
            checked_at,
            local: local_state,
            remote: None,
            error: Some("not configured".to_string()),
        };
    };
    let result: AppResult<RegistryUpdateStatus> = async {
        assert_url(&meta_url)?;
        let stored_state = read_update_state(home).await;
        let state = if stored_state.source_url.as_deref() == Some(meta_url.as_str()) {
            stored_state
        } else {
            UpdateState::default()
        };
        let mut request = Client::builder()
            .timeout(Duration::from_millis(20_000))
            .build()?
            .get(&meta_url);
        if let Some(etag) = &state.etag {
            if !etag.is_empty() {
                request = request.header("if-none-match", etag);
            }
        }
        let response = request.send().await?;
        if response.status().as_u16() == 304 {
            let remote = state.remote.clone();
            let next = UpdateState {
                source_url: Some(meta_url.clone()),
                etag: state.etag.clone(),
                checked_at: Some(checked_at.clone()),
                remote: remote.clone(),
            };
            write_update_state(home, &next).await?;
            let available = remote
                .as_ref()
                .map(|remote| is_update_available(local.as_ref(), remote))
                .unwrap_or(false);
            let remote_status = remote.as_ref().map(|remote| RegistryUpdateRemote {
                generated_at: remote.generated_at.clone(),
                entry_count: remote.entry_count,
                index_hash: remote.index_hash.clone(),
            });
            return Ok(RegistryUpdateStatus {
                available,
                checked_at: checked_at.clone(),
                local: local_state.clone(),
                remote: remote_status,
                error: None,
            });
        }
        if !response.status().is_success() {
            let status = response.status().as_u16();
            return Ok(RegistryUpdateStatus {
                available: false,
                checked_at: checked_at.clone(),
                local: local_state.clone(),
                remote: None,
                error: Some(format!("HTTP {status}")),
            });
        }
        let etag = response
            .headers()
            .get(ETAG_HEADER)
            .and_then(|value| value.to_str().ok())
            .map(|value| value.to_string());
        let text = response.text().await?;
        if text.len() > 64 * 1024 {
            return Ok(RegistryUpdateStatus {
                available: false,
                checked_at: checked_at.clone(),
                local: local_state.clone(),
                remote: None,
                error: Some("meta too large".to_string()),
            });
        }
        let remote_meta = parse_meta(&text)?;
        let summary = summarize_meta(&remote_meta);
        let next = UpdateState {
            source_url: Some(meta_url.clone()),
            etag,
            checked_at: Some(checked_at.clone()),
            remote: Some(summary.clone()),
        };
        write_update_state(home, &next).await?;
        Ok(RegistryUpdateStatus {
            available: is_update_available(local.as_ref(), &summary),
            checked_at: checked_at.clone(),
            local: local_state.clone(),
            remote: Some(RegistryUpdateRemote {
                generated_at: summary.generated_at.clone(),
                entry_count: summary.entry_count,
                index_hash: summary.index_hash.clone(),
            }),
            error: None,
        })
    }
    .await;
    match result {
        Ok(status) => status,
        Err(error) => RegistryUpdateStatus {
            available: false,
            checked_at,
            local: local_state,
            remote: None,
            error: Some(error.message),
        },
    }
}

pub fn slim_registry_index(index: &RegistryIndex) -> RegistryIndex {
    let mut slim = index.clone();
    for entry in &mut slim.entries {
        entry.files = Vec::new();
        entry.readme_excerpt = String::new();
        entry.audit = None;
        for skill in &mut entry.skills {
            skill.files = Vec::new();
            skill.audit = None;
        }
    }
    slim
}

pub async fn load_registry_translations(home: &str) -> RegistryTranslations {
    let cache = read_registry_cache(home).await.unwrap_or(RegistryCache {
        index: None,
        meta: None,
    });
    load_registry_translations_from_cache(home, cache).await
}

pub async fn load_registry_translations_for(
    home: &str,
    config: &SkillpackConfig,
) -> RegistryTranslations {
    let cache = read_registry_cache_for(home, config)
        .await
        .unwrap_or(RegistryCache {
            index: None,
            meta: None,
        });
    load_registry_translations_from_cache(home, cache).await
}

async fn load_registry_translations_from_cache(
    _home: &str,
    cache: RegistryCache,
) -> RegistryTranslations {
    let result: AppResult<RegistryTranslations> = async {
        let file: Value = serde_json::from_str(BUNDLED_ZH)?;
        let texts = file.get("texts").and_then(|value| value.as_object());
        let entry_hashes = file.get("entries").and_then(|value| value.as_object());
        let skill_hashes = file.get("skills").and_then(|value| value.as_object());
        let Some(index) = cache.index else {
            return Ok(RegistryTranslations {
                entries: BTreeMap::new(),
                skills: BTreeMap::new(),
            });
        };
        let hash_text = |text: &str| {
            let mut hash = Sha256::new();
            hash.update(text.as_bytes());
            hex::encode(hash.finalize())
        };
        let mut entries = BTreeMap::new();
        let mut skills = BTreeMap::new();
        for entry in &index.entries {
            if let (Some(entry_hash), Some(texts)) =
                (entry_hashes.and_then(|map| map.get(&entry.id)), texts)
            {
                if let Some(entry_hash) = entry_hash.as_str() {
                    if let Some(text) = texts.get(entry_hash).and_then(|value| value.as_str()) {
                        if hash_text(&entry.description) == entry_hash {
                            entries.insert(entry.id.clone(), text.to_string());
                        }
                    }
                }
            }
            for skill in &entry.skills {
                if let (Some(skill_hash), Some(texts)) =
                    (skill_hashes.and_then(|map| map.get(&skill.id)), texts)
                {
                    if let Some(skill_hash) = skill_hash.as_str() {
                        if let Some(text) = texts.get(skill_hash).and_then(|value| value.as_str()) {
                            if hash_text(&skill.description) == skill_hash {
                                skills.insert(skill.id.clone(), text.to_string());
                            }
                        }
                    }
                }
            }
        }
        Ok(RegistryTranslations { entries, skills })
    }
    .await;
    result.unwrap_or_else(|_| RegistryTranslations {
        entries: BTreeMap::new(),
        skills: BTreeMap::new(),
    })
}

async fn read_index_file(path: &str, source_url: &str) -> AppResult<RegistryIndex> {
    let metadata = fs::metadata(path).await?;
    let modified = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let size = metadata.len();
    if let Ok(cache) = index_cache().lock() {
        if let Some(cached) = cache.get(path) {
            if cached.mtime_nanos == modified
                && cached.size == size
                && cached.source_url == source_url
            {
                return Ok(cached.index.clone());
            }
        }
    }
    let raw = match fs::read_to_string(path).await {
        Ok(raw) => raw,
        Err(error) => {
            if let Ok(mut cache) = index_cache().lock() {
                cache.remove(path);
            }
            return Err(error.into());
        }
    };
    let index = parse_registry_index(&raw, source_url)?;
    if let Ok(mut cache) = index_cache().lock() {
        cache.insert(
            path.to_string(),
            CachedIndex {
                mtime_nanos: modified,
                size,
                source_url: source_url.to_string(),
                index: index.clone(),
            },
        );
    }
    Ok(index)
}

async fn read_bundled_index() -> AppResult<RegistryIndex> {
    let key = "bundled://registry/index.json".to_string();
    if let Ok(cache) = index_cache().lock() {
        if let Some(cached) = cache.get(&key) {
            return Ok(cached.index.clone());
        }
    }
    let index = parse_registry_index(BUNDLED_INDEX, "bundled://registry/index.json")?;
    if let Ok(mut cache) = index_cache().lock() {
        cache.insert(
            key,
            CachedIndex {
                mtime_nanos: 0,
                size: BUNDLED_INDEX.len() as u64,
                source_url: "bundled://registry/index.json".to_string(),
                index: index.clone(),
            },
        );
    }
    Ok(index)
}

async fn read_bundled_cache() -> RegistryCache {
    match read_bundled_index().await {
        Ok(index) => RegistryCache {
            index: Some(index),
            meta: Some(RegistryMeta {
                source_url: "bundled://registry/index.json".to_string(),
                fetched_at: None,
                etag: None,
                index_hash: None,
            }),
        },
        Err(_) => RegistryCache {
            index: None,
            meta: None,
        },
    }
}

fn cache_index_matches(meta: &RegistryMeta, index: &RegistryIndex) -> bool {
    match meta.index_hash.as_deref() {
        Some(expected) => expected == derive_index_meta(index).index_hash,
        None => true,
    }
}

pub async fn read_registry_cache(home: &str) -> AppResult<RegistryCache> {
    if let Ok(meta_raw) = fs::read_to_string(registry_meta_path(home)).await {
        if let Ok(meta) = serde_json::from_str::<RegistryMeta>(&meta_raw) {
            if let Ok(index) = read_index_file(&registry_cache_path(home), &meta.source_url).await {
                if cache_index_matches(&meta, &index) {
                    return Ok(RegistryCache {
                        index: Some(index),
                        meta: Some(meta),
                    });
                }
            }
        }
    }
    Ok(read_bundled_cache().await)
}

pub async fn read_registry_cache_for(
    home: &str,
    config: &SkillpackConfig,
) -> AppResult<RegistryCache> {
    let effective = resolve_registry_url(config);
    if effective.is_empty() {
        return Ok(read_bundled_cache().await);
    }
    if let Ok(meta_raw) = fs::read_to_string(registry_meta_path(home)).await {
        if let Ok(meta) = serde_json::from_str::<RegistryMeta>(&meta_raw) {
            if cache_source_matches(&meta, &effective) {
                if let Ok(index) =
                    read_index_file(&registry_cache_path(home), &meta.source_url).await
                {
                    if cache_index_matches(&meta, &index) {
                        return Ok(RegistryCache {
                            index: Some(index),
                            meta: Some(meta),
                        });
                    }
                }
            }
        }
    }
    Ok(read_bundled_cache().await)
}

async fn write_registry_cache(
    home: &str,
    index: &RegistryIndex,
    meta: &RegistryMeta,
) -> AppResult<()> {
    fs::create_dir_all(Path::new(home).join(".skillpack").join("registry")).await?;
    let pid = std::process::id();
    let index_path = registry_cache_path(home);
    let meta_path = registry_meta_path(home);
    let index_temp = format!("{index_path}.tmp-{pid}-{}", now_millis());
    let meta_temp = format!("{meta_path}.tmp-{pid}-{}", now_millis());
    fs::write(
        &index_temp,
        format!("{}\n", serde_json::to_string_pretty(index)?),
    )
    .await?;
    fs::write(
        &meta_temp,
        format!("{}\n", serde_json::to_string_pretty(meta)?),
    )
    .await?;
    fs::rename(&index_temp, &index_path).await?;
    fs::rename(&meta_temp, &meta_path).await?;
    if let Ok(mut cache) = index_cache().lock() {
        cache.remove(&index_path);
    }
    Ok(())
}

pub async fn refresh_registry(home: &str, config: &SkillpackConfig) -> AppResult<RegistryIndex> {
    let url = resolve_registry_url(config);
    if url.is_empty() {
        return Err(AppError::config("registry URL is not configured"));
    }
    assert_url(&url)?;
    let cached = read_registry_cache_for(home, config).await?;
    let mut request = Client::builder()
        .timeout(Duration::from_millis(20_000))
        .build()?
        .get(&url);
    if let Some(meta) = &cached.meta {
        if cache_source_matches(meta, &url) {
            if let Some(etag) = &meta.etag {
                if !etag.is_empty() {
                    request = request.header("if-none-match", etag);
                }
            }
        }
    }
    let response = request.send().await?;
    if response.status().as_u16() == 304 {
        if let Some(index) = cached.index {
            return Ok(index);
        }
    }
    if !response.status().is_success() {
        return Err(AppError::environment(format!(
            "registry refresh failed: HTTP {}",
            response.status().as_u16()
        )));
    }
    if let Some(length) = response.content_length() {
        if length > 10 * 1024 * 1024 {
            return Err(AppError::config("registry index is too large"));
        }
    }
    let etag = response
        .headers()
        .get(ETAG_HEADER)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.to_string());
    let text = response.text().await?;
    if text.len() > 10 * 1024 * 1024 {
        return Err(AppError::config("registry index is too large"));
    }
    let index = parse_registry_index(&text, &url)?;
    let index_hash = derive_index_meta(&index).index_hash;
    let meta = RegistryMeta {
        source_url: url.clone(),
        fetched_at: Some(now_iso()),
        etag,
        index_hash: Some(index_hash),
    };
    write_registry_cache(home, &index, &meta).await?;
    let stored_meta = fetch_and_store_index_meta(home, config, &index).await?;
    let state = UpdateState {
        source_url: resolve_meta_url(config, &url),
        etag: None,
        checked_at: Some(now_iso()),
        remote: Some(summarize_meta(&stored_meta)),
    };
    write_update_state(home, &state).await?;
    Ok(index)
}

pub async fn get_registry_status(
    home: &str,
    config: &SkillpackConfig,
) -> AppResult<RegistryStatus> {
    let url = resolve_registry_url(config);
    let cache = read_registry_cache_for(home, config).await?;
    let local = read_index_meta_for(home, config).await;
    let state = read_update_state(home).await;
    let meta_url = if url.is_empty() {
        None
    } else {
        resolve_meta_url(config, &url)
    };
    let state_matches = state.source_url.is_some() && state.source_url == meta_url;
    let update_available = state
        .remote
        .as_ref()
        .filter(|_| state_matches)
        .map(|remote| is_update_available(local.as_ref(), remote))
        .unwrap_or(false);
    let bundled = cache
        .meta
        .as_ref()
        .map(|meta| meta.source_url.starts_with("bundled://"))
        .unwrap_or(false);
    Ok(RegistryStatus {
        configured: !url.is_empty(),
        custom: is_custom_registry(config),
        bundled,
        official_repo_url: official_repo_url(),
        source_url: if url.is_empty() { None } else { Some(url) },
        index_source_url: cache.meta.as_ref().map(|meta| meta.source_url.clone()),
        index_generated_at: cache
            .index
            .as_ref()
            .map(|index| index.generated_at.clone())
            .or_else(|| local.as_ref().map(|meta| meta.generated_at.clone())),
        fetched_at: cache.meta.as_ref().and_then(|meta| meta.fetched_at.clone()),
        entry_count: cache
            .index
            .as_ref()
            .map(|index| index.entries.len() as u64)
            .unwrap_or(0),
        from_cache: cache.index.is_some(),
        last_checked_at: if state_matches { state.checked_at } else { None },
        update_available,
        remote_entry_count: state.remote.map(|remote| remote.entry_count),
    })
}
