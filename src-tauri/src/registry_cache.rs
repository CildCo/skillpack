use crate::error::{AppError, AppResult};
use crate::registry::{
    parse_registry_index, registry_cache_path, registry_meta_path, MAX_REGISTRY_PAYLOAD_BYTES,
};
use crate::types::{
    IndexMeta, IndexMetaSource, RegistryIndex, RegistryStatus, RegistryTranslations,
    RegistryUpdateLocal, RegistryUpdateRemote, RegistryUpdateStatus, SkillpackConfig,
};
use crate::util::{now_iso, now_millis};
use futures_util::StreamExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, UNIX_EPOCH};
use tokio::fs;
use tokio::time::Instant;

const BUNDLED_INDEX: &str = include_str!("../../registry/index.json");
const BUNDLED_META: &str = include_str!("../../registry/index.meta.json");
const BUNDLED_ZH: &str = include_str!("../../registry/i18n/zh.json");
const ETAG_HEADER: &str = "etag";
const MAX_INDEX_BYTES: usize = MAX_REGISTRY_PAYLOAD_BYTES;
const MAX_META_BYTES: usize = 64 * 1024;

#[derive(Clone, Copy)]
struct FetchLimits {
    connect: Duration,
    idle: Duration,
    total: Duration,
    max_bytes: usize,
}

const META_LIMITS: FetchLimits = FetchLimits {
    connect: Duration::from_secs(5),
    idle: Duration::from_secs(5),
    total: Duration::from_secs(6),
    max_bytes: MAX_META_BYTES,
};

const INDEX_LIMITS: FetchLimits = FetchLimits {
    connect: Duration::from_secs(15),
    idle: Duration::from_secs(30),
    total: Duration::from_secs(120),
    max_bytes: MAX_INDEX_BYTES,
};

#[derive(Debug)]
enum FetchOutcome {
    NotModified,
    Success { text: String, etag: Option<String> },
}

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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fetched_via: Option<String>,
}

#[derive(Clone, Debug)]
pub struct RegistryCache {
    pub index: Option<Arc<RegistryIndex>>,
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
    etag_url: Option<String>,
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

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
struct CacheKey {
    home: String,
    source_url: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Fingerprint {
    index_mtime_nanos: u128,
    index_size: u64,
    meta_mtime_nanos: u128,
    meta_size: u64,
}

struct LoadedIndex {
    index: Arc<RegistryIndex>,
    meta: Option<RegistryMeta>,
    translations: OnceLock<RegistryTranslations>,
}

struct CachedEntry {
    fingerprint: Fingerprint,
    loaded: Arc<LoadedIndex>,
}

pub struct RegistryService {
    entries: Mutex<HashMap<CacheKey, CachedEntry>>,
    bundled: Mutex<Option<Arc<LoadedIndex>>>,
    load_lock: tokio::sync::Mutex<()>,
}

impl RegistryService {
    pub fn new() -> Self {
        Self {
            entries: Mutex::new(HashMap::new()),
            bundled: Mutex::new(None),
            load_lock: tokio::sync::Mutex::new(()),
        }
    }

    fn cached(&self, key: &CacheKey, fingerprint: &Fingerprint) -> Option<Arc<LoadedIndex>> {
        let entries = self.entries.lock().ok()?;
        let entry = entries.get(key)?;
        (entry.fingerprint == *fingerprint).then(|| entry.loaded.clone())
    }

    fn insert(
        &self,
        home: &str,
        source_url: &str,
        fingerprint: Fingerprint,
        loaded: Arc<LoadedIndex>,
    ) {
        if let Ok(mut entries) = self.entries.lock() {
            entries.retain(|key, _| key.home != home);
            entries.insert(
                CacheKey {
                    home: home.to_string(),
                    source_url: source_url.to_string(),
                },
                CachedEntry {
                    fingerprint,
                    loaded,
                },
            );
        }
    }

    pub fn invalidate_home(&self, home: &str) {
        if let Ok(mut entries) = self.entries.lock() {
            entries.retain(|key, _| key.home != home);
        }
    }

    pub fn invalidate_all(&self) {
        if let Ok(mut entries) = self.entries.lock() {
            entries.clear();
        }
        if let Ok(mut bundled) = self.bundled.lock() {
            *bundled = None;
        }
    }

    async fn bundled(&self) -> Option<Arc<LoadedIndex>> {
        if let Some(loaded) = self.bundled.lock().ok().and_then(|slot| slot.clone()) {
            return Some(loaded);
        }
        let _guard = self.load_lock.lock().await;
        if let Some(loaded) = self.bundled.lock().ok().and_then(|slot| slot.clone()) {
            return Some(loaded);
        }
        let index = parse_registry_index(BUNDLED_INDEX, "bundled://registry/index.json").ok()?;
        let loaded = Arc::new(LoadedIndex {
            index: Arc::new(index),
            meta: Some(RegistryMeta {
                source_url: "bundled://registry/index.json".to_string(),
                fetched_at: None,
                etag: None,
                index_hash: None,
                fetched_via: None,
            }),
            translations: OnceLock::new(),
        });
        if let Ok(mut slot) = self.bundled.lock() {
            *slot = Some(loaded.clone());
        }
        Some(loaded)
    }

    async fn read_disk_cached(
        &self,
        home: &str,
        effective_url: &str,
    ) -> Option<Arc<LoadedIndex>> {
        let key = CacheKey {
            home: home.to_string(),
            source_url: effective_url.to_string(),
        };
        if let Some(fingerprint) = current_fingerprint(home).await {
            if let Some(loaded) = self.cached(&key, &fingerprint) {
                return Some(loaded);
            }
        }
        let _guard = self.load_lock.lock().await;
        let fingerprint = current_fingerprint(home).await?;
        if let Some(loaded) = self.cached(&key, &fingerprint) {
            return Some(loaded);
        }
        let loaded = load_disk_index(home, effective_url).await?;
        self.insert(home, effective_url, fingerprint, loaded.clone());
        Some(loaded)
    }

    async fn loaded_for_config(
        &self,
        home: &str,
        config: &SkillpackConfig,
    ) -> Option<Arc<LoadedIndex>> {
        let effective = resolve_registry_url(config);
        if effective.is_empty() {
            return self.bundled().await;
        }
        let cached = self.read_disk_cached(home, &effective).await;
        let bundled = if explicit_registry_url(config).is_none() {
            self.bundled().await
        } else {
            None
        };
        if let (Some(cached), Some(bundled)) = (cached.as_ref(), bundled.as_ref()) {
            if bundled.index.generated_at > cached.index.generated_at {
                return Some(bundled.clone());
            }
        }
        match cached {
            Some(cached) => Some(cached),
            None => match bundled {
                Some(bundled) => Some(bundled),
                None => self.bundled().await,
            },
        }
    }

    async fn loaded_for_home(&self, home: &str) -> Option<Arc<LoadedIndex>> {
        let meta_url = fs::read_to_string(registry_meta_path(home))
            .await
            .ok()
            .and_then(|raw| serde_json::from_str::<RegistryMeta>(&raw).ok())
            .map(|meta| meta.source_url);
        if let Some(url) = meta_url {
            if let Some(cached) = self.read_disk_cached(home, &url).await {
                if official_index_url().as_deref() == Some(url.as_str()) {
                    if let Some(bundled) = self.bundled().await {
                        if bundled.index.generated_at > cached.index.generated_at {
                            return Some(bundled);
                        }
                    }
                }
                return Some(cached);
            }
        }
        self.bundled().await
    }

    pub async fn read_cache(&self, home: &str) -> AppResult<RegistryCache> {
        Ok(to_cache(self.loaded_for_home(home).await))
    }

    pub async fn read_cache_for(
        &self,
        home: &str,
        config: &SkillpackConfig,
    ) -> AppResult<RegistryCache> {
        Ok(to_cache(self.loaded_for_config(home, config).await))
    }

    pub async fn translations_for(
        &self,
        home: &str,
        config: &SkillpackConfig,
    ) -> RegistryTranslations {
        match self.loaded_for_config(home, config).await {
            Some(loaded) => loaded
                .translations
                .get_or_init(|| compute_registry_translations(&loaded.index))
                .clone(),
            None => empty_translations(),
        }
    }

    pub async fn translations_for_home(&self, home: &str) -> RegistryTranslations {
        match self.loaded_for_home(home).await {
            Some(loaded) => loaded
                .translations
                .get_or_init(|| compute_registry_translations(&loaded.index))
                .clone(),
            None => empty_translations(),
        }
    }

    pub(crate) fn store_refreshed(
        &self,
        home: &str,
        source_url: &str,
        fingerprint: Fingerprint,
        index: RegistryIndex,
        meta: RegistryMeta,
    ) -> Arc<RegistryIndex> {
        let index = Arc::new(index);
        let loaded = Arc::new(LoadedIndex {
            index: index.clone(),
            meta: Some(meta),
            translations: OnceLock::new(),
        });
        self.insert(home, source_url, fingerprint, loaded);
        index
    }
}

pub fn registry_service() -> &'static RegistryService {
    static SERVICE: OnceLock<RegistryService> = OnceLock::new();
    SERVICE.get_or_init(RegistryService::new)
}

pub fn clear_registry_index_cache() {
    registry_service().invalidate_all();
}

pub fn invalidate_registry_cache(home: &str) {
    registry_service().invalidate_home(home);
}

async fn file_version(path: &str) -> Option<(u128, u64)> {
    let metadata = fs::metadata(path).await.ok()?;
    let modified = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    Some((modified, metadata.len()))
}

async fn current_fingerprint(home: &str) -> Option<Fingerprint> {
    let (index_mtime_nanos, index_size) = file_version(&registry_cache_path(home)).await?;
    let (meta_mtime_nanos, meta_size) = file_version(&registry_meta_path(home)).await?;
    Some(Fingerprint {
        index_mtime_nanos,
        index_size,
        meta_mtime_nanos,
        meta_size,
    })
}

async fn load_disk_index(home: &str, effective_url: &str) -> Option<Arc<LoadedIndex>> {
    let meta_raw = fs::read_to_string(registry_meta_path(home)).await.ok()?;
    let meta: RegistryMeta = serde_json::from_str(&meta_raw).ok()?;
    if !cache_source_matches(&meta, effective_url) {
        return None;
    }
    let raw = fs::read_to_string(registry_cache_path(home)).await.ok()?;
    let index = parse_registry_index(&raw, &meta.source_url).ok()?;
    if let Some(expected) = meta.index_hash.as_deref() {
        let derived = derive_index_meta(&index);
        if expected != derived.index_hash {
            return None;
        }
    }
    Some(Arc::new(LoadedIndex {
        index: Arc::new(index),
        meta: Some(meta),
        translations: OnceLock::new(),
    }))
}

fn to_cache(loaded: Option<Arc<LoadedIndex>>) -> RegistryCache {
    match loaded {
        Some(loaded) => RegistryCache {
            index: Some(loaded.index.clone()),
            meta: loaded.meta.clone(),
        },
        None => RegistryCache {
            index: None,
            meta: None,
        },
    }
}

fn empty_translations() -> RegistryTranslations {
    RegistryTranslations {
        entries: BTreeMap::new(),
        skills: BTreeMap::new(),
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

fn explicit_registry_url(config: &SkillpackConfig) -> Option<String> {
    if let Some(url) = &config.registry.url {
        if !url.is_empty() {
            return Some(url.clone());
        }
    }
    if let Ok(value) = std::env::var("SKILLPACK_REGISTRY_URL") {
        if !value.trim().is_empty() {
            return Some(value);
        }
    }
    None
}

pub fn resolve_registry_url(config: &SkillpackConfig) -> String {
    explicit_registry_url(config)
        .or_else(official_index_url)
        .unwrap_or_default()
}

fn allow_registry_mirror(config: &SkillpackConfig) -> bool {
    explicit_registry_url(config).is_none()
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

fn jsdelivr_mirror_url(url: &str) -> Option<String> {
    let parsed = url::Url::parse(url).ok()?;
    if parsed.scheme() != "https" || parsed.host_str() != Some("raw.githubusercontent.com") {
        return None;
    }
    let path = parsed.path().trim_start_matches('/');
    let parts: Vec<&str> = path.split('/').collect();
    if parts.len() < 4 || parts.iter().any(|part| part.is_empty()) {
        return None;
    }
    Some(format!(
        "https://cdn.jsdelivr.net/gh/{}/{}@{}/{}",
        parts[0],
        parts[1],
        parts[2],
        parts[3..].join("/")
    ))
}

pub fn registry_candidates(url: &str, allow_mirror: bool) -> Vec<String> {
    let mut candidates = vec![url.to_string()];
    if allow_mirror {
        if let Some(mirror) = jsdelivr_mirror_url(url) {
            if mirror != url {
                candidates.push(mirror);
            }
        }
    }
    candidates
}

fn source_label(url: &str) -> String {
    url::Url::parse(url)
        .ok()
        .and_then(|parsed| parsed.host_str().map(str::to_string))
        .unwrap_or_else(|| "registry".to_string())
}

fn meta_request_candidates(
    config: &SkillpackConfig,
    index_url: &str,
    allow_mirror: bool,
) -> Vec<String> {
    let Some(meta_url) = resolve_meta_url(config, index_url) else {
        return Vec::new();
    };
    let explicit_meta = config
        .registry
        .meta_url
        .as_deref()
        .map(|value| !value.is_empty())
        .unwrap_or(false);
    registry_candidates(&meta_url, allow_mirror && !explicit_meta)
}

async fn fetch_text_candidate(
    url: &str,
    etag: Option<&str>,
    limits: FetchLimits,
) -> AppResult<FetchOutcome> {
    let client = Client::builder()
        .connect_timeout(limits.connect)
        .timeout(limits.total)
        .build()?;
    let mut request = client.get(url);
    if let Some(etag) = etag {
        if !etag.is_empty() {
            request = request.header("if-none-match", etag);
        }
    }
    let response = tokio::time::timeout(limits.total, request.send())
        .await
        .map_err(|_| AppError::environment("registry request timed out"))??;
    if response.status().as_u16() == 304 {
        return Ok(FetchOutcome::NotModified);
    }
    if !response.status().is_success() {
        return Err(AppError::environment(format!(
            "registry request failed: HTTP {}",
            response.status().as_u16()
        )));
    }
    if let Some(length) = response.content_length() {
        if length > limits.max_bytes as u64 {
            return Err(AppError::config("registry response is too large"));
        }
    }
    let etag = response
        .headers()
        .get(ETAG_HEADER)
        .and_then(|value| value.to_str().ok())
        .map(str::to_string);
    let deadline = Instant::now() + limits.total;
    let mut stream = response.bytes_stream();
    let mut bytes: Vec<u8> = Vec::new();
    loop {
        let now = Instant::now();
        if now >= deadline {
            return Err(AppError::environment("registry response body timed out"));
        }
        let wait = limits.idle.min(deadline - now);
        let next = tokio::time::timeout(wait, stream.next())
            .await
            .map_err(|_| AppError::environment("registry response body timed out"))?;
        match next {
            Some(Ok(chunk)) => {
                bytes.extend_from_slice(&chunk);
                if bytes.len() > limits.max_bytes {
                    return Err(AppError::config("registry response is too large"));
                }
            }
            Some(Err(error)) => return Err(AppError::environment(error.to_string())),
            None => break,
        }
    }
    let text = String::from_utf8(bytes)
        .map_err(|_| AppError::config("registry response is not valid UTF-8"))?;
    Ok(FetchOutcome::Success { text, etag })
}

fn candidate_attempts(
    requests: Vec<(String, Option<String>)>,
    limits: FetchLimits,
) -> impl futures_util::Stream<Item = (String, AppResult<FetchOutcome>)> {
    let concurrency = requests.len().max(1);
    futures_util::stream::iter(requests)
        .map(move |(url, etag)| async move {
            let outcome = fetch_text_candidate(&url, etag.as_deref(), limits).await;
            (url, outcome)
        })
        .buffer_unordered(concurrency)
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
    let cached = if effective.is_empty() {
        None
    } else {
        fs::read_to_string(index_meta_path(home))
            .await
            .ok()
            .and_then(|raw| parse_meta(&raw).ok())
            .filter(|meta| meta.index_url == effective)
    };
    let bundled = parse_meta(BUNDLED_META).ok();
    if explicit_registry_url(config).is_none() {
        if let (Some(cached), Some(bundled)) = (cached.as_ref(), bundled.as_ref()) {
            if bundled.generated_at > cached.generated_at {
                return Some(bundled.clone());
            }
        }
    }
    cached.or(bundled)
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
            if remote.generated_at < local.generated_at {
                return false;
            }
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
    let requests: Vec<(String, Option<String>)> = meta_request_candidates(
        config,
        &index.registry_url,
        allow_registry_mirror(config),
    )
    .into_iter()
    .filter(|candidate| assert_url(candidate).is_ok())
    .map(|candidate| (candidate, None))
    .collect();
    let mut attempts = candidate_attempts(requests, META_LIMITS);
    let mut meta: Option<IndexMeta> = None;
    while let Some((_candidate, outcome)) = attempts.next().await {
        if let Ok(FetchOutcome::Success { text, .. }) = outcome {
            if text.len() <= MAX_META_BYTES {
                if let Ok(parsed) = parse_meta(&text) {
                    // A CDN branch cache can lag behind the freshly downloaded index;
                    // ignore mismatched metadata and derive it from the index below.
                    if parsed.generated_at == index.generated_at {
                        meta = Some(parsed);
                        break;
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

#[allow(clippy::too_many_lines)]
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
    let candidates = meta_request_candidates(config, &index_url, allow_registry_mirror(config));
    let result: AppResult<RegistryUpdateStatus> = async {
        let stored_state = read_update_state(home).await;
        let state = if stored_state.source_url.as_deref() == Some(meta_url.as_str()) {
            stored_state
        } else {
            UpdateState::default()
        };
        let mut errors: Vec<String> = Vec::new();
        for candidate in &candidates {
            if let Err(error) = assert_url(candidate) {
                errors.push(format!("{}: {}", source_label(candidate), error.message));
                continue;
            }
            let etag = if state.source_url.as_deref() == Some(meta_url.as_str()) {
                let matches = state
                    .etag_url
                    .as_deref()
                    .map(|url| url == candidate.as_str())
                    .unwrap_or(candidate == &meta_url);
                if matches {
                    state.etag.clone()
                } else {
                    None
                }
            } else {
                None
            };
            match fetch_text_candidate(candidate, etag.as_deref(), META_LIMITS).await {
                Ok(FetchOutcome::NotModified) => {
                    let remote = state.remote.clone();
                    let next = UpdateState {
                        source_url: Some(meta_url.clone()),
                        etag: state.etag.clone(),
                        etag_url: Some(candidate.clone()),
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
                Ok(FetchOutcome::Success { text, etag }) => {
                    if text.len() > MAX_META_BYTES {
                        errors.push(format!("{}: meta too large", source_label(candidate)));
                        continue;
                    }
                    let remote_meta = match parse_meta(&text) {
                        Ok(meta) => meta,
                        Err(error) => {
                            errors.push(format!(
                                "{}: {}",
                                source_label(candidate),
                                error.message
                            ));
                            continue;
                        }
                    };
                    let summary = summarize_meta(&remote_meta);
                    let next = UpdateState {
                        source_url: Some(meta_url.clone()),
                        etag,
                        etag_url: Some(candidate.clone()),
                        checked_at: Some(checked_at.clone()),
                        remote: Some(summary.clone()),
                    };
                    write_update_state(home, &next).await?;
                    return Ok(RegistryUpdateStatus {
                        available: is_update_available(local.as_ref(), &summary),
                        checked_at: checked_at.clone(),
                        local: local_state.clone(),
                        remote: Some(RegistryUpdateRemote {
                            generated_at: summary.generated_at.clone(),
                            entry_count: summary.entry_count,
                            index_hash: summary.index_hash.clone(),
                        }),
                        error: None,
                    });
                }
                Err(error) => {
                    errors.push(format!("{}: {}", source_label(candidate), error.message));
                }
            }
        }
        Ok(RegistryUpdateStatus {
            available: false,
            checked_at: checked_at.clone(),
            local: local_state.clone(),
            remote: None,
            error: Some(format!(
                "all registry sources failed ({})",
                errors.join("; ")
            )),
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
    registry_service().translations_for_home(home).await
}

pub async fn load_registry_translations_for(
    home: &str,
    config: &SkillpackConfig,
) -> RegistryTranslations {
    registry_service().translations_for(home, config).await
}

fn compute_registry_translations(index: &RegistryIndex) -> RegistryTranslations {
    let Ok(file) = serde_json::from_str::<Value>(BUNDLED_ZH) else {
        return empty_translations();
    };
    let texts = file.get("texts").and_then(|value| value.as_object());
    let entry_hashes = file.get("entries").and_then(|value| value.as_object());
    let skill_hashes = file.get("skills").and_then(|value| value.as_object());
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
    RegistryTranslations { entries, skills }
}

pub async fn read_registry_cache(home: &str) -> AppResult<RegistryCache> {
    registry_service().read_cache(home).await
}

pub async fn read_registry_cache_for(
    home: &str,
    config: &SkillpackConfig,
) -> AppResult<RegistryCache> {
    registry_service().read_cache_for(home, config).await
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
    Ok(())
}

#[allow(clippy::too_many_lines)]
pub async fn refresh_registry(home: &str, config: &SkillpackConfig) -> AppResult<Arc<RegistryIndex>> {
    let url = resolve_registry_url(config);
    if url.is_empty() {
        return Err(AppError::config("registry URL is not configured"));
    }
    assert_url(&url)?;
    let candidates = registry_candidates(&url, allow_registry_mirror(config));
    let cached = read_registry_cache_for(home, config).await?;
    let mut errors: Vec<String> = Vec::new();
    let mut requests: Vec<(String, Option<String>)> = Vec::new();
    for candidate in &candidates {
        if let Err(error) = assert_url(candidate) {
            errors.push(format!("{}: {}", source_label(candidate), error.message));
            continue;
        }
        let etag = cached
            .meta
            .as_ref()
            .filter(|meta| {
                cache_source_matches(meta, &url)
                    && meta
                        .fetched_via
                        .as_deref()
                        .unwrap_or(meta.source_url.as_str())
                        == candidate.as_str()
            })
            .and_then(|meta| meta.etag.clone());
        requests.push((candidate.clone(), etag));
    }
    let mut attempts = candidate_attempts(requests, INDEX_LIMITS);
    let mut saw_stale = false;
    while let Some((candidate, outcome)) = attempts.next().await {
        match outcome {
            Ok(FetchOutcome::NotModified) => {
                if let Some(index) = cached.index.clone() {
                    return Ok(index);
                }
                errors.push(format!(
                    "{}: not modified but no cached index",
                    source_label(&candidate)
                ));
            }
            Ok(FetchOutcome::Success { text, etag }) => {
                let index = match parse_registry_index(&text, &url) {
                    Ok(index) => index,
                    Err(error) => {
                        errors.push(format!("{}: {}", source_label(&candidate), error.message));
                        continue;
                    }
                };
                if let Some(cached_index) = cached.index.as_ref() {
                    if index.generated_at < cached_index.generated_at {
                        saw_stale = true;
                        errors.push(format!(
                            "{}: stale index ({})",
                            source_label(&candidate),
                            index.generated_at
                        ));
                        continue;
                    }
                }
                let index_hash = derive_index_meta(&index).index_hash;
                let meta = RegistryMeta {
                    source_url: url.clone(),
                    fetched_at: Some(now_iso()),
                    etag,
                    index_hash: Some(index_hash),
                    fetched_via: Some(candidate),
                };
                write_registry_cache(home, &index, &meta).await?;
                let stored_meta = fetch_and_store_index_meta(home, config, &index).await?;
                let state = UpdateState {
                    source_url: resolve_meta_url(config, &url),
                    etag: None,
                    etag_url: None,
                    checked_at: Some(now_iso()),
                    remote: Some(summarize_meta(&stored_meta)),
                };
                write_update_state(home, &state).await?;
                let fingerprint = current_fingerprint(home).await.unwrap_or(Fingerprint {
                    index_mtime_nanos: 0,
                    index_size: 0,
                    meta_mtime_nanos: 0,
                    meta_size: 0,
                });
                let index =
                    registry_service().store_refreshed(home, &url, fingerprint, index, meta);
                return Ok(index);
            }
            Err(error) => {
                errors.push(format!("{}: {}", source_label(&candidate), error.message));
            }
        }
    }
    if saw_stale {
        if let Some(index) = cached.index.clone() {
            return Ok(index);
        }
    }
    Err(AppError::environment(format!(
        "all registry sources failed ({})",
        errors.join("; ")
    )))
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

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    fn local_limits(max_bytes: usize, total_ms: u64) -> FetchLimits {
        FetchLimits {
            connect: Duration::from_millis(500),
            idle: Duration::from_millis(500),
            total: Duration::from_millis(total_ms),
            max_bytes,
        }
    }

    #[tokio::test]
    async fn fetch_text_candidate_reads_body_and_enforces_size_limit() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buffer = [0u8; 1024];
            let _ = socket.read(&mut buffer).await;
            socket
                .write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\nContent-Type: application/json\r\n\r\nhello",
                )
                .await
                .unwrap();
        });
        let outcome = fetch_text_candidate(
            &format!("http://{address}/index.json"),
            None,
            local_limits(16, 2000),
        )
        .await
        .unwrap();
        match outcome {
            FetchOutcome::Success { text, .. } => assert_eq!(text, "hello"),
            FetchOutcome::NotModified => panic!("unexpected not modified"),
        }
        server.await.unwrap();

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buffer = [0u8; 1024];
            let _ = socket.read(&mut buffer).await;
            socket
                .write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Length: 11\r\nContent-Type: application/json\r\n\r\nhello world",
                )
                .await
                .unwrap();
        });
        let error = fetch_text_candidate(
            &format!("http://{address}/index.json"),
            None,
            local_limits(5, 2000),
        )
        .await;
        assert!(error.is_err());
        let _ = server.await;
    }

    #[test]
    fn ignores_stale_remote_metadata_for_update_checks() {
        let local = parse_meta(&format!(
            r#"{{"schemaVersion":1,"generatedAt":"2026-12-17T09:01:23.983Z","entryCount":792,"tierCounts":{{}},"sources":[],"indexHash":"{}","indexUrl":"https://example.test/index.json"}}"#,
            "a".repeat(64)
        ))
        .unwrap();
        let stale = RemoteMetaSummary {
            generated_at: "2026-12-16T02:46:56.586Z".to_string(),
            entry_count: 702,
            index_hash: "b".repeat(64),
        };
        let fresh = RemoteMetaSummary {
            generated_at: "2026-12-18T00:00:00.000Z".to_string(),
            entry_count: 800,
            index_hash: "c".repeat(64),
        };
        assert!(!is_update_available(Some(&local), &stale));
        assert!(is_update_available(Some(&local), &fresh));
    }

    #[tokio::test]
    async fn concurrent_candidates_use_fast_mirror_while_primary_stalls() {
        use futures_util::StreamExt;
        let slow_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let slow_addr = slow_listener.local_addr().unwrap();
        let slow_server = tokio::spawn(async move {
            let (mut socket, _) = slow_listener.accept().await.unwrap();
            let mut buffer = [0u8; 1024];
            let _ = socket.read(&mut buffer).await;
            tokio::time::sleep(Duration::from_millis(600)).await;
            let _ = socket
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nslow")
                .await;
        });
        let fast_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let fast_addr = fast_listener.local_addr().unwrap();
        let fast_server = tokio::spawn(async move {
            let (mut socket, _) = fast_listener.accept().await.unwrap();
            let mut buffer = [0u8; 1024];
            let _ = socket.read(&mut buffer).await;
            socket
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nfast")
                .await
                .unwrap();
        });
        let started = Instant::now();
        let slow_url = format!("http://{slow_addr}/index.json");
        let fast_url = format!("http://{fast_addr}/index.json");
        let mut attempts = candidate_attempts(
            vec![(slow_url, None), (fast_url.clone(), None)],
            local_limits(64, 2000),
        );
        let (candidate, outcome) = attempts.next().await.unwrap();
        let elapsed = started.elapsed();
        match outcome.unwrap() {
            FetchOutcome::Success { text, .. } => assert_eq!(text, "fast"),
            FetchOutcome::NotModified => panic!("unexpected not modified"),
        }
        assert_eq!(candidate, fast_url);
        assert!(
            elapsed < Duration::from_millis(400),
            "fallback waited for slow primary: {elapsed:?}"
        );
        slow_server.abort();
        let _ = fast_server.await;
    }

    #[tokio::test]
    async fn fetch_text_candidate_times_out_when_server_stalls() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buffer = [0u8; 1024];
            let _ = socket.read(&mut buffer).await;
            tokio::time::sleep(Duration::from_millis(300)).await;
        });
        let started = Instant::now();
        let result = fetch_text_candidate(
            &format!("http://{address}/index.json"),
            None,
            local_limits(16, 50),
        )
        .await;
        assert!(result.is_err());
        assert!(started.elapsed() < Duration::from_millis(250));
        let _ = server.await;
    }
}

#[cfg(test)]
mod service_tests {
    use super::*;
    use crate::config::parse_config;
    use serde_json::json;
    use std::fs as std_fs;
    use std::path::Path;

    fn temp_home(label: &str) -> String {
        let path = std::env::temp_dir().join(format!(
            "skillpack-registry-service-{label}-{}",
            crate::util::random_suffix()
        ));
        std_fs::create_dir_all(path.join(".skillpack").join("registry")).unwrap();
        path.to_string_lossy().to_string()
    }

    fn write_index(home: &str, generated_at: &str, entry_id: Option<&str>) {
        write_index_with_url(
            home,
            generated_at,
            entry_id,
            "https://example.test/index.json",
        );
    }

    fn write_index_with_url(
        home: &str,
        generated_at: &str,
        entry_id: Option<&str>,
        registry_url: &str,
    ) {
        let entries = match entry_id {
            Some(id) => vec![json!({
                "id": id,
                "name": id,
                "description": "demo",
                "source": {
                    "repo": "o/r",
                    "path": "skills/demo",
                    "ref": "main",
                    "commit": "a".repeat(40),
                    "url": "https://github.com/o/r",
                    "archiveUrl": "https://codeload.github.com/o/r/tar.gz/aaaa"
                },
                "license": "MIT",
                "stars": 1,
                "lastCommit": "2026-12-10T00:00:00Z",
                "categories": [],
                "compatibility": {},
                "hash": "b".repeat(64),
                "readmeExcerpt": "",
                "tier": "official",
                "kind": "skill",
                "hosts": [],
                "files": [],
                "skills": []
            })],
            None => Vec::new(),
        };
        let index = json!({
            "schemaVersion": 4,
            "generatedAt": generated_at,
            "registryUrl": registry_url,
            "entries": entries
        });
        std_fs::write(
            Path::new(home)
                .join(".skillpack")
                .join("registry")
                .join("index.json"),
            serde_json::to_string_pretty(&index).unwrap(),
        )
        .unwrap();
    }

    fn write_index_meta(home: &str, generated_at: &str, index_url: &str) {
        let meta = json!({
            "schemaVersion": 1,
            "generatedAt": generated_at,
            "entryCount": 1,
            "tierCounts": { "official": 1, "verified": 0, "community": 0, "blocked": 0 },
            "sources": [],
            "indexHash": "a".repeat(64),
            "indexUrl": index_url,
        });
        std_fs::write(
            Path::new(home)
                .join(".skillpack")
                .join("registry")
                .join("index.meta.json"),
            serde_json::to_string_pretty(&meta).unwrap(),
        )
        .unwrap();
    }

    static OFFICIAL_ENV_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    struct EnvVarGuard {
        key: &'static str,
        previous: Option<String>,
    }

    impl EnvVarGuard {
        fn set(key: &'static str, value: &str) -> Self {
            let previous = std::env::var(key).ok();
            std::env::set_var(key, value);
            Self { key, previous }
        }
    }

    impl Drop for EnvVarGuard {
        fn drop(&mut self) {
            match &self.previous {
                Some(value) => std::env::set_var(self.key, value),
                None => std::env::remove_var(self.key),
            }
        }
    }

    fn write_meta(home: &str, source_url: &str, index_hash: Option<&str>) {
        let meta = json!({
            "sourceUrl": source_url,
            "fetchedAt": "2026-12-16T00:00:00Z",
            "etag": null,
            "indexHash": index_hash,
        });
        std_fs::write(
            Path::new(home)
                .join(".skillpack")
                .join("registry")
                .join("meta.json"),
            serde_json::to_string_pretty(&meta).unwrap(),
        )
        .unwrap();
    }

    fn config_for(url: &str) -> SkillpackConfig {
        parse_config(json!({ "registry": { "url": url } })).unwrap()
    }

    #[tokio::test]
    async fn repeated_reads_share_loaded_index_and_reload_on_change() {
        let home = temp_home("reload");
        write_index(&home, "2026-12-16T00:00:00Z", None);
        write_meta(&home, "https://example.test/index.json", None);
        let config = config_for("https://example.test/index.json");
        let service = RegistryService::new();

        let first = service
            .read_cache_for(&home, &config)
            .await
            .unwrap()
            .index
            .unwrap();
        let second = service
            .read_cache_for(&home, &config)
            .await
            .unwrap()
            .index
            .unwrap();
        assert!(Arc::ptr_eq(&first, &second));
        assert_eq!(first.entries.len(), 0);

        write_index(&home, "2026-12-16T01:00:00Z", Some("fresh-entry"));
        let third = service
            .read_cache_for(&home, &config)
            .await
            .unwrap()
            .index
            .unwrap();
        assert!(!Arc::ptr_eq(&first, &third));
        assert_eq!(third.entries.len(), 1);
        assert_eq!(third.entries[0].id, "fresh-entry");
    }

    #[tokio::test]
    async fn concurrent_cold_reads_share_one_loaded_index() {
        let home = temp_home("singleflight");
        write_index(&home, "2026-12-16T00:00:00Z", None);
        write_meta(&home, "https://example.test/index.json", None);
        let config = config_for("https://example.test/index.json");
        let service = RegistryService::new();

        let (a, b) = tokio::join!(
            service.read_cache_for(&home, &config),
            service.read_cache_for(&home, &config)
        );
        let a = a.unwrap().index.unwrap();
        let b = b.unwrap().index.unwrap();
        assert!(Arc::ptr_eq(&a, &b));
    }

    #[tokio::test]
    async fn hash_mismatch_falls_back_to_bundled_index() {
        let home = temp_home("mismatch");
        write_index(&home, "2026-12-16T00:00:00Z", None);
        write_meta(
            &home,
            "https://example.test/index.json",
            Some(&"0".repeat(64)),
        );
        let config = config_for("https://example.test/index.json");
        let plugin_service = RegistryService::new();
        let cache = plugin_service
            .read_cache_for(&home, &config)
            .await
            .unwrap();
        let index = cache.index.unwrap();
        let bundled: RegistryIndex = serde_json::from_str(BUNDLED_INDEX).unwrap();
        assert_eq!(index.entries.len(), bundled.entries.len());
        assert!(cache.meta.unwrap().source_url.starts_with("bundled://"));
    }

    #[tokio::test]
    async fn invalidate_home_forces_reload() {
        let home = temp_home("invalidate");
        write_index(&home, "2026-12-16T00:00:00Z", None);
        write_meta(&home, "https://example.test/index.json", None);
        let config = config_for("https://example.test/index.json");
        let service = RegistryService::new();
        let first = service
            .read_cache_for(&home, &config)
            .await
            .unwrap()
            .index
            .unwrap();
        service.invalidate_home(&home);
        let second = service
            .read_cache_for(&home, &config)
            .await
            .unwrap()
            .index
            .unwrap();
        assert!(!Arc::ptr_eq(&first, &second));
    }

    #[tokio::test]
    async fn official_source_prefers_newer_bundled_index_and_keeps_newer_cache() {
        let _env_lock = OFFICIAL_ENV_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let _repo = EnvVarGuard::set("SKILLPACK_OFFICIAL_REPO", "example/skillpack");
        let _branch = EnvVarGuard::set("SKILLPACK_OFFICIAL_BRANCH", "main");
        let official_url =
            "https://raw.githubusercontent.com/example/skillpack/main/registry/index.json";
        let bundled: RegistryIndex = serde_json::from_str(BUNDLED_INDEX).unwrap();
        let bundled_meta = parse_meta(BUNDLED_META).unwrap();
        let config = parse_config(json!({})).unwrap();
        let service = RegistryService::new();

        let old_home = temp_home("official-old");
        write_index_with_url(
            &old_home,
            "2000-01-01T00:00:00.000Z",
            Some("stale-entry"),
            official_url,
        );
        write_meta(&old_home, official_url, None);
        write_index_meta(&old_home, "2000-01-01T00:00:00.000Z", official_url);
        let cache = service.read_cache_for(&old_home, &config).await.unwrap();
        let index = cache.index.unwrap();
        assert_eq!(index.generated_at, bundled.generated_at);
        assert!(cache.meta.unwrap().source_url.starts_with("bundled://"));
        let local_meta = read_index_meta_for(&old_home, &config).await.unwrap();
        assert_eq!(local_meta.generated_at, bundled_meta.generated_at);
        assert_eq!(local_meta.index_hash, bundled_meta.index_hash);

        let new_home = temp_home("official-new");
        write_index_with_url(
            &new_home,
            "2999-01-01T00:00:00.000Z",
            Some("future-entry"),
            official_url,
        );
        write_meta(&new_home, official_url, None);
        write_index_meta(&new_home, "2999-01-01T00:00:00.000Z", official_url);
        let cache = service.read_cache_for(&new_home, &config).await.unwrap();
        let index = cache.index.unwrap();
        assert_eq!(index.generated_at, "2999-01-01T00:00:00.000Z");
        assert_eq!(index.entries[0].id, "future-entry");
        assert_eq!(cache.meta.unwrap().source_url, official_url);
        let local_meta = read_index_meta_for(&new_home, &config).await.unwrap();
        assert_eq!(local_meta.generated_at, "2999-01-01T00:00:00.000Z");
    }

    #[tokio::test]
    async fn translations_reuse_loaded_index_once() {
        let home = temp_home("translations");
        write_index(&home, "2026-12-16T00:00:00Z", None);
        write_meta(&home, "https://example.test/index.json", None);
        let config = config_for("https://example.test/index.json");
        let service = RegistryService::new();
        let loaded = service.loaded_for_config(&home, &config).await.unwrap();
        assert!(loaded.translations.get().is_none());
        let first = service.translations_for(&home, &config).await;
        assert!(loaded.translations.get().is_some());
        let second = service.translations_for(&home, &config).await;
        assert_eq!(first.entries.len(), second.entries.len());
        let loaded_again = service.loaded_for_config(&home, &config).await.unwrap();
        assert!(Arc::ptr_eq(&loaded, &loaded_again));
    }
}
