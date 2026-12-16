use crate::config::load_config;
use crate::error::AppResult;
use crate::targets::detect_targets;
use crate::types::TargetStatus;
use crate::util::now_iso;
use futures_util::future::join_all;
use regex::Regex;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use tokio::process::Command;

pub const PROBE_TIMEOUT_MS: u64 = 10_000;
const LATEST_TIMEOUT_MS: u64 = 8_000;
const LATEST_CONNECT_TIMEOUT_MS: u64 = 4_000;
const LATEST_CACHE_TTL: Duration = Duration::from_secs(6 * 60 * 60);

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

static VERSION_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(?:^|[^0-9a-z])v?(\d+\.\d+\.\d+(?:[-+][0-9a-z][0-9a-z.-]*)?)\b")
        .unwrap()
});

static LATEST_CACHE: LazyLock<Mutex<Option<(Instant, Vec<AgentLatestVersion>)>>> =
    LazyLock::new(|| Mutex::new(None));

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum AgentErrorKind {
    Timeout,
    SpawnFailed,
    ExitNonzero,
    VersionUnparsed,
    Other,
}

fn default_true() -> bool {
    true
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentInstallation {
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub real_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    pub runnable: bool,
    pub source: String,
    pub is_path_default: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(default = "default_true")]
    pub probed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_kind: Option<AgentErrorKind>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checked_at: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStatus {
    pub id: String,
    pub name: String,
    pub skills_dir: String,
    pub path_source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub env_var: Option<String>,
    pub known: bool,
    pub exists: bool,
    pub writable: bool,
    pub skill_count: u64,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub latest_version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cli_path: Option<String>,
    pub cli_runnable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cli_error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cli_error_kind: Option<AgentErrorKind>,
    pub installations: Vec<AgentInstallation>,
    pub conflict_reasons: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentProbeResult {
    pub checked_at: String,
    pub agents: Vec<AgentStatus>,
    #[serde(default)]
    pub refreshing: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentLatestVersion {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub latest_version: Option<String>,
    pub source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Clone, Copy)]
enum LatestSource {
    Npm(&'static str),
    Github(&'static str),
}

pub(crate) struct AgentCliSpec {
    id: &'static str,
    executable: &'static str,
    latest: Option<LatestSource>,
}

const CLI_SPECS: &[AgentCliSpec] = &[
    AgentCliSpec {
        id: "claude",
        executable: "claude",
        latest: Some(LatestSource::Npm("@anthropic-ai/claude-code")),
    },
    AgentCliSpec {
        id: "codex",
        executable: "codex",
        latest: Some(LatestSource::Npm("@openai/codex")),
    },
    AgentCliSpec {
        id: "opencode",
        executable: "opencode",
        latest: Some(LatestSource::Npm("opencode-ai")),
    },
    AgentCliSpec {
        id: "gemini",
        executable: "gemini",
        latest: Some(LatestSource::Npm("@google/gemini-cli")),
    },
    AgentCliSpec {
        id: "grok",
        executable: "grok",
        latest: Some(LatestSource::Npm("@xai-official/grok")),
    },
    AgentCliSpec {
        id: "openclaw",
        executable: "openclaw",
        latest: Some(LatestSource::Npm("openclaw")),
    },
    AgentCliSpec {
        id: "hermes",
        executable: "hermes",
        latest: Some(LatestSource::Github("NousResearch/hermes-agent")),
    },
    AgentCliSpec {
        id: "pi",
        executable: "pi",
        latest: Some(LatestSource::Npm("@earendil-works/pi-coding-agent")),
    },
];

pub(crate) fn cli_spec(id: &str) -> Option<&'static AgentCliSpec> {
    CLI_SPECS.iter().find(|spec| spec.id == id)
}

pub fn parse_version_output(output: &str) -> Option<String> {
    VERSION_RE
        .captures(output)
        .and_then(|captures| captures.get(1))
        .map(|value| value.as_str().to_string())
}

pub(crate) fn normalized_key(path: &Path) -> String {
    path.to_string_lossy()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_ascii_lowercase()
}

#[cfg(windows)]
fn is_windows_apps_dir(path: &Path) -> bool {
    normalized_key(path).ends_with("/microsoft/windowsapps")
}

#[cfg(not(windows))]
fn is_windows_apps_dir(_path: &Path) -> bool {
    false
}

fn push_env_dir(dirs: &mut Vec<PathBuf>, variable: &str, suffix: &[&str]) {
    let Some(raw) = std::env::var_os(variable) else {
        return;
    };
    let mut path = PathBuf::from(raw);
    if path.as_os_str().is_empty() {
        return;
    }
    for part in suffix {
        path.push(part);
    }
    dirs.push(path);
}

fn extra_search_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    push_env_dir(&mut dirs, "APPDATA", &["npm"]);
    push_env_dir(&mut dirs, "PNPM_HOME", &[]);
    push_env_dir(&mut dirs, "PNPM_HOME", &["bin"]);
    push_env_dir(&mut dirs, "VOLTA_HOME", &["bin"]);
    push_env_dir(&mut dirs, "LOCALAPPDATA", &["pnpm"]);
    push_env_dir(&mut dirs, "LOCALAPPDATA", &["pnpm", "bin"]);
    push_env_dir(&mut dirs, "LOCALAPPDATA", &["Volta", "bin"]);
    push_env_dir(&mut dirs, "LOCALAPPDATA", &["Yarn", "bin"]);
    push_env_dir(&mut dirs, "SCOOP", &["shims"]);
    push_env_dir(&mut dirs, "SCOOP_GLOBAL", &["shims"]);
    for home_var in ["USERPROFILE", "HOME"] {
        push_env_dir(&mut dirs, home_var, &[".bun", "bin"]);
        push_env_dir(&mut dirs, home_var, &["go", "bin"]);
        push_env_dir(&mut dirs, home_var, &[".local", "bin"]);
        push_env_dir(&mut dirs, home_var, &[".npm-global", "bin"]);
    }
    dirs
}

fn executable_candidates(dir: &Path, executable: &str) -> Vec<PathBuf> {
    #[cfg(windows)]
    {
        let pathext = std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".to_string());
        let mut candidates = Vec::new();
        for ext in pathext.split(';') {
            let ext = ext.trim().trim_start_matches('.');
            if ext.is_empty() {
                continue;
            }
            candidates.push(dir.join(format!("{executable}.{}", ext.to_ascii_lowercase())));
        }
        candidates
    }
    #[cfg(not(windows))]
    {
        vec![dir.join(executable)]
    }
}

fn classify_source(dir: &Path, is_path_default: bool) -> String {
    let lower = dir.to_string_lossy().replace('\\', "/").to_ascii_lowercase();
    if lower.contains("pnpm") {
        "pnpm".to_string()
    } else if lower.contains("volta") {
        "volta".to_string()
    } else if lower.contains("scoop") {
        "scoop".to_string()
    } else if lower.contains("yarn") {
        "yarn".to_string()
    } else if lower.contains("/npm") || lower.ends_with("npm") {
        "npm".to_string()
    } else if lower.contains(".bun") {
        "bun".to_string()
    } else if is_path_default {
        "path".to_string()
    } else {
        "directory".to_string()
    }
}

pub(crate) fn find_cli_candidates(spec: &AgentCliSpec) -> Vec<(PathBuf, Option<String>, bool, String)> {
    let mut dirs: Vec<(PathBuf, bool)> = Vec::new();
    if let Some(raw) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&raw) {
            if !dir.as_os_str().is_empty() {
                dirs.push((dir, true));
            }
        }
    }
    for dir in extra_search_dirs() {
        dirs.push((dir, false));
    }
    let mut seen_dirs: HashSet<String> = HashSet::new();
    let mut seen_files: HashSet<String> = HashSet::new();
    let mut path_default_taken = false;
    let mut results = Vec::new();
    for (dir, is_path) in dirs {
        if is_windows_apps_dir(&dir) {
            continue;
        }
        if !seen_dirs.insert(normalized_key(&dir)) {
            continue;
        }
        for file in executable_candidates(&dir, spec.executable) {
            if !file.is_file() {
                continue;
            }
            let real = std::fs::canonicalize(&file).ok();
            let key = real
                .as_deref()
                .map(normalized_key)
                .unwrap_or_else(|| normalized_key(&file));
            if !seen_files.insert(key) {
                continue;
            }
            let is_default = is_path && !path_default_taken;
            if is_default {
                path_default_taken = true;
            }
            let source = classify_source(&dir, is_default);
            results.push((
                file,
                real.map(|path| path.to_string_lossy().to_string()),
                is_default,
                source,
            ));
        }
    }
    results
}

#[cfg(windows)]
struct JobGuard {
    handle: windows_sys::Win32::Foundation::HANDLE,
}

// The guard only owns the job handle and is used from a single task; the
// handle is process-wide, so sending it across await points is safe.
#[cfg(windows)]
unsafe impl Send for JobGuard {}

#[cfg(windows)]
impl JobGuard {
    fn create() -> Option<Self> {
        use std::mem::size_of;
        use windows_sys::Win32::System::JobObjects::{
            CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        };
        unsafe {
            let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if handle.is_null() {
                return None;
            }
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let ok = SetInformationJobObject(
                handle,
                JobObjectExtendedLimitInformation,
                (&info as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            if ok == 0 {
                windows_sys::Win32::Foundation::CloseHandle(handle);
                return None;
            }
            Some(Self { handle })
        }
    }

    fn assign(&self, process: windows_sys::Win32::Foundation::HANDLE) -> bool {
        use windows_sys::Win32::System::JobObjects::AssignProcessToJobObject;
        unsafe { AssignProcessToJobObject(self.handle, process) != 0 }
    }

    fn terminate(&self) {
        use windows_sys::Win32::System::JobObjects::TerminateJobObject;
        unsafe {
            TerminateJobObject(self.handle, 1);
        }
    }
}

#[cfg(windows)]
impl Drop for JobGuard {
    fn drop(&mut self) {
        unsafe {
            windows_sys::Win32::Foundation::CloseHandle(self.handle);
        }
    }
}

pub(crate) async fn probe_executable(
    path: PathBuf,
    real_path: Option<String>,
    is_path_default: bool,
    source: String,
    timeout_ms: u64,
) -> AgentInstallation {
    let checked_at = Some(now_iso());
    let path_string = path.to_string_lossy().to_string();
    let is_batch = cfg!(windows)
        && path
            .extension()
            .and_then(|value| value.to_str())
            .map(|ext| ext.eq_ignore_ascii_case("cmd") || ext.eq_ignore_ascii_case("bat"))
            .unwrap_or(false);
    let mut command = if is_batch {
        let mut command = Command::new("cmd");
        command.arg("/C").arg(&path).arg("--version");
        command
    } else {
        let mut command = Command::new(&path);
        command.arg("--version");
        command
    };
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    {
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let child = match command.spawn() {
        Ok(child) => child,
        Err(error) => {
            return AgentInstallation {
                path: path_string,
                real_path,
                version: None,
                runnable: false,
                source,
                is_path_default,
                error: Some(error.to_string()),
                probed: true,
                error_kind: Some(AgentErrorKind::SpawnFailed),
                checked_at,
            };
        }
    };
    #[cfg(windows)]
    let job = child.raw_handle().and_then(|handle| {
        let job = JobGuard::create()?;
        if job.assign(handle) {
            Some(job)
        } else {
            None
        }
    });
    match tokio::time::timeout(Duration::from_millis(timeout_ms), child.wait_with_output()).await {
        Err(_) => {
            #[cfg(windows)]
            if let Some(job) = &job {
                job.terminate();
            }
            AgentInstallation {
                path: path_string,
                real_path,
                version: None,
                runnable: false,
                source,
                is_path_default,
                error: Some("version check timed out".to_string()),
                probed: true,
                error_kind: Some(AgentErrorKind::Timeout),
                checked_at,
            }
        }
        Ok(Err(error)) => AgentInstallation {
            path: path_string,
            real_path,
            version: None,
            runnable: false,
            source,
            is_path_default,
            error: Some(error.to_string()),
            probed: true,
            error_kind: Some(AgentErrorKind::Other),
            checked_at,
        },
        Ok(Ok(output)) => {
            let stdout = String::from_utf8_lossy(&output.stdout);
            let stderr = String::from_utf8_lossy(&output.stderr);
            let combined = format!("{stdout}\n{stderr}");
            let version = parse_version_output(&combined);
            if output.status.success() {
                let error_kind = if version.is_some() {
                    None
                } else {
                    Some(AgentErrorKind::VersionUnparsed)
                };
                AgentInstallation {
                    path: path_string,
                    real_path,
                    version,
                    runnable: true,
                    source,
                    is_path_default,
                    error: None,
                    probed: true,
                    error_kind,
                    checked_at,
                }
            } else {
                let detail = stderr
                    .trim()
                    .lines()
                    .next()
                    .filter(|line| !line.is_empty())
                    .map(str::to_string)
                    .unwrap_or_else(|| {
                        format!(
                            "process exited with code {}",
                            output.status.code().unwrap_or(-1)
                        )
                    });
                AgentInstallation {
                    path: path_string,
                    real_path,
                    version,
                    runnable: false,
                    source,
                    is_path_default,
                    error: Some(detail),
                    probed: true,
                    error_kind: Some(AgentErrorKind::ExitNonzero),
                    checked_at,
                }
            }
        }
    }
}

async fn probe_installation(
    path: PathBuf,
    real_path: Option<String>,
    is_path_default: bool,
    source: String,
) -> AgentInstallation {
    probe_executable(path, real_path, is_path_default, source, PROBE_TIMEOUT_MS).await
}

async fn probe_cli_installations(spec: &AgentCliSpec) -> Vec<AgentInstallation> {
    let candidates = find_cli_candidates(spec);
    let probes = candidates
        .into_iter()
        .map(|(path, real_path, is_path_default, source)| {
            async move { probe_installation(path, real_path, is_path_default, source).await }
        });
    join_all(probes).await
}

pub fn conflict_reasons(
    installations: &[AgentInstallation],
    has_cli_spec: bool,
    dir_exists: bool,
    writable: bool,
) -> Vec<String> {
    if !has_cli_spec {
        return Vec::new();
    }
    let mut reasons = Vec::new();
    if !installations.is_empty() {
        if installations.len() >= 2 {
            let versions: HashSet<&Option<String>> =
                installations.iter().map(|item| &item.version).collect();
            if versions.len() > 1 {
                reasons.push("version-mismatch".to_string());
            }
            let has_runnable = installations.iter().any(|item| item.runnable);
            let has_broken = installations.iter().any(|item| !item.runnable);
            if has_runnable && has_broken {
                reasons.push("runnable-mixed".to_string());
            }
        }
        if !dir_exists {
            reasons.push("skills-dir-missing".to_string());
        } else if !writable {
            reasons.push("skills-dir-not-writable".to_string());
        }
    } else if dir_exists {
        reasons.push("cli-not-found".to_string());
    }
    reasons
}

async fn probe_agent(target: TargetStatus) -> AgentStatus {
    let spec = cli_spec(&target.id);
    let installations = match spec {
        Some(spec) => probe_cli_installations(spec).await,
        None => Vec::new(),
    };
    let primary = installations
        .iter()
        .find(|item| item.is_path_default && item.runnable)
        .or_else(|| installations.iter().find(|item| item.runnable))
        .or_else(|| installations.iter().find(|item| item.is_path_default))
        .or_else(|| installations.first());
    let (status, cli_path, cli_runnable, cli_error, cli_error_kind, current_version) = match spec {
        None => (
            if target.exists {
                "directory"
            } else {
                "not-installed"
            },
            None,
            false,
            None,
            None,
            None,
        ),
        Some(_) if installations.is_empty() => (
            if target.exists {
                "directory-only"
            } else {
                "not-installed"
            },
            None,
            false,
            None,
            None,
            None,
        ),
        Some(_) => {
            let primary = primary.expect("non-empty installations");
            (
                if primary.runnable {
                    "installed"
                } else {
                    "installed-broken"
                },
                Some(primary.path.clone()),
                primary.runnable,
                primary.error.clone(),
                primary.error_kind,
                primary.version.clone(),
            )
        }
    };
    let reasons = conflict_reasons(
        &installations,
        spec.is_some(),
        target.exists,
        target.writable,
    );
    AgentStatus {
        id: target.id,
        name: target.name,
        skills_dir: target.skills_dir,
        path_source: target.path_source,
        env_var: target.env_var,
        known: target.known,
        exists: target.exists,
        writable: target.writable,
        skill_count: target.skill_count,
        status: status.to_string(),
        current_version,
        latest_version: None,
        cli_path,
        cli_runnable,
        cli_error,
        cli_error_kind,
        installations,
        conflict_reasons: reasons,
    }
}

pub async fn agents_probe(home: &str) -> AppResult<AgentProbeResult> {
    let config = load_config(home).await?;
    let targets = detect_targets(home, Some(&config)).await?;
    let agents = join_all(targets.into_iter().map(probe_agent)).await;
    Ok(AgentProbeResult {
        checked_at: now_iso(),
        agents,
        refreshing: false,
    })
}

async fn fetch_latest(client: &Client, spec: &AgentCliSpec) -> AgentLatestVersion {
    let Some(source) = spec.latest else {
        return AgentLatestVersion {
            id: spec.id.to_string(),
            latest_version: None,
            source: "none".to_string(),
            error: Some("no version source configured".to_string()),
        };
    };
    match source {
        LatestSource::Npm(package) => {
            let url = format!(
                "https://registry.npmjs.org/{}/latest",
                package.replace('/', "%2F")
            );
            match client.get(&url).send().await {
                Ok(response) if response.status().is_success() => {
                    match response.json::<serde_json::Value>().await {
                        Ok(value) => {
                            let version = value
                                .get("version")
                                .and_then(serde_json::Value::as_str)
                                .map(str::to_string);
                            AgentLatestVersion {
                                id: spec.id.to_string(),
                                latest_version: version,
                                source: "npm".to_string(),
                                error: if version_is_missing(&value) {
                                    Some("latest version not found".to_string())
                                } else {
                                    None
                                },
                            }
                        }
                        Err(error) => AgentLatestVersion {
                            id: spec.id.to_string(),
                            latest_version: None,
                            source: "npm".to_string(),
                            error: Some(error.to_string()),
                        },
                    }
                }
                Ok(response) => AgentLatestVersion {
                    id: spec.id.to_string(),
                    latest_version: None,
                    source: "npm".to_string(),
                    error: Some(format!("HTTP {}", response.status().as_u16())),
                },
                Err(error) => AgentLatestVersion {
                    id: spec.id.to_string(),
                    latest_version: None,
                    source: "npm".to_string(),
                    error: Some(error.to_string()),
                },
            }
        }
        LatestSource::Github(repo) => {
            let url = format!("https://api.github.com/repos/{repo}/releases/latest");
            match client
                .get(&url)
                .header("Accept", "application/vnd.github+json")
                .send()
                .await
            {
                Ok(response) if response.status().is_success() => {
                    match response.json::<serde_json::Value>().await {
                        Ok(value) => {
                            let version = value
                                .get("tag_name")
                                .and_then(serde_json::Value::as_str)
                                .map(|tag| tag.trim_start_matches(['v', 'V']).to_string());
                            AgentLatestVersion {
                                id: spec.id.to_string(),
                                latest_version: version,
                                source: "github".to_string(),
                                error: None,
                            }
                        }
                        Err(error) => AgentLatestVersion {
                            id: spec.id.to_string(),
                            latest_version: None,
                            source: "github".to_string(),
                            error: Some(error.to_string()),
                        },
                    }
                }
                Ok(response) => AgentLatestVersion {
                    id: spec.id.to_string(),
                    latest_version: None,
                    source: "github".to_string(),
                    error: Some(format!("HTTP {}", response.status().as_u16())),
                },
                Err(error) => AgentLatestVersion {
                    id: spec.id.to_string(),
                    latest_version: None,
                    source: "github".to_string(),
                    error: Some(error.to_string()),
                },
            }
        }
    }
}

fn version_is_missing(value: &serde_json::Value) -> bool {
    !value
        .get("version")
        .and_then(serde_json::Value::as_str)
        .is_some_and(|version| !version.is_empty())
}

pub async fn agents_latest_versions(force: bool) -> Vec<AgentLatestVersion> {
    if !force {
        if let Ok(cache) = LATEST_CACHE.lock() {
            if let Some((at, values)) = cache.as_ref() {
                if at.elapsed() < LATEST_CACHE_TTL {
                    return values.clone();
                }
            }
        }
    }
    let client = match Client::builder()
        .connect_timeout(Duration::from_millis(LATEST_CONNECT_TIMEOUT_MS))
        .timeout(Duration::from_millis(LATEST_TIMEOUT_MS))
        .user_agent("skillpack")
        .build()
    {
        Ok(client) => client,
        Err(error) => {
            return CLI_SPECS
                .iter()
                .map(|spec| AgentLatestVersion {
                    id: spec.id.to_string(),
                    latest_version: None,
                    source: "none".to_string(),
                    error: Some(error.to_string()),
                })
                .collect();
        }
    };
    let values = join_all(
        CLI_SPECS
            .iter()
            .map(|spec| fetch_latest(&client, spec)),
    )
    .await;
    if let Ok(mut cache) = LATEST_CACHE.lock() {
        *cache = Some((Instant::now(), values.clone()));
    }
    values
}

#[cfg(test)]
mod tests {
    use super::*;

    fn installation(path: &str, version: Option<&str>, runnable: bool) -> AgentInstallation {
        AgentInstallation {
            path: path.to_string(),
            real_path: None,
            version: version.map(str::to_string),
            runnable,
            source: "path".to_string(),
            is_path_default: true,
            error: if runnable {
                None
            } else {
                Some("failed".to_string())
            },
            probed: true,
            error_kind: if runnable {
                None
            } else {
                Some(AgentErrorKind::Other)
            },
            checked_at: None,
        }
    }

    #[test]
    fn parses_common_version_formats() {
        assert_eq!(
            parse_version_output("2.1.156 (Claude Code)"),
            Some("2.1.156".to_string())
        );
        assert_eq!(
            parse_version_output("codex-cli 0.50.0"),
            Some("0.50.0".to_string())
        );
        assert_eq!(
            parse_version_output("v1.2.3-beta.1"),
            Some("1.2.3-beta.1".to_string())
        );
        assert_eq!(parse_version_output("no version here"), None);
    }

    #[test]
    fn detects_conflicts_using_cc_switch_style_thresholds() {
        assert!(conflict_reasons(&[installation("C:/bin/claude.exe", Some("1.0.0"), true)], true, true, true).is_empty());
        assert!(conflict_reasons(
            &[
                installation("C:/bin/claude.exe", Some("1.0.0"), true),
                installation("C:/npm/claude.exe", Some("1.0.0"), true),
            ],
            true,
            true,
            true
        )
        .is_empty());
        assert!(conflict_reasons(
            &[
                installation("C:/bin/claude.exe", Some("1.0.0"), true),
                installation("C:/npm/claude.exe", Some("2.0.0"), true),
            ],
            true,
            true,
            true
        )
        .contains(&"version-mismatch".to_string()));
        assert!(conflict_reasons(
            &[
                installation("C:/bin/claude.exe", Some("1.0.0"), true),
                installation("C:/npm/claude.exe", Some("1.0.0"), false),
            ],
            true,
            true,
            true
        )
        .contains(&"runnable-mixed".to_string()));
        assert!(conflict_reasons(&[], true, true, true)
            .contains(&"cli-not-found".to_string()));
        assert!(conflict_reasons(&[], true, false, false).is_empty());
        assert!(conflict_reasons(
            &[installation("C:/bin/claude.exe", Some("1.0.0"), true)],
            true,
            false,
            false
        )
        .contains(&"skills-dir-missing".to_string()));
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn probe_executable_classifies_versions_errors_and_timeouts() {
        use std::fs;
        let dir = std::env::temp_dir().join(format!(
            "skillpack-agent-test-{}",
            crate::util::random_suffix()
        ));
        fs::create_dir_all(&dir).unwrap();

        let ok_script = dir.join("ok.cmd");
        fs::write(&ok_script, "@echo off\r\necho 1.2.3\r\n").unwrap();
        let ok = probe_executable(ok_script, None, true, "path".into(), 5000).await;
        assert!(ok.runnable);
        assert_eq!(ok.version.as_deref(), Some("1.2.3"));
        assert_eq!(ok.error_kind, None);
        assert!(ok.probed);

        let fail_script = dir.join("fail.cmd");
        fs::write(&fail_script, "@echo off\r\necho boom 1>&2\r\nexit /b 3\r\n").unwrap();
        let failed = probe_executable(fail_script, None, true, "path".into(), 5000).await;
        assert!(!failed.runnable);
        assert_eq!(failed.error_kind, Some(AgentErrorKind::ExitNonzero));
        assert_eq!(failed.error.as_deref(), Some("boom"));

        let slow_script = dir.join("slow.cmd");
        fs::write(
            &slow_script,
            "@echo off\r\nping -n 6 127.0.0.1 >nul\r\necho 1.2.3\r\n",
        )
        .unwrap();
        let timed = probe_executable(slow_script, None, true, "path".into(), 200).await;
        assert!(!timed.runnable);
        assert_eq!(timed.error_kind, Some(AgentErrorKind::Timeout));

        let unparsed_script = dir.join("unparsed.cmd");
        fs::write(&unparsed_script, "@echo off\r\necho no-version-here\r\n").unwrap();
        let unparsed = probe_executable(unparsed_script, None, true, "path".into(), 5000).await;
        assert!(unparsed.runnable);
        assert_eq!(unparsed.version, None);
        assert_eq!(unparsed.error_kind, Some(AgentErrorKind::VersionUnparsed));

        let spaced_dir = dir.join("dir with space");
        fs::create_dir_all(&spaced_dir).unwrap();
        let spaced_script = spaced_dir.join("spaced.cmd");
        fs::write(&spaced_script, "@echo off\r\necho 2.0.0\r\n").unwrap();
        let spaced = probe_executable(spaced_script, None, true, "path".into(), 5000).await;
        assert!(spaced.runnable);
        assert_eq!(spaced.version.as_deref(), Some("2.0.0"));

        let _ = fs::remove_dir_all(&dir);
    }
}
