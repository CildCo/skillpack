use crate::config::load_config;
use crate::error::AppResult;
use crate::types::{SkillpackConfig, TargetStatus};
use std::collections::HashSet;
use std::path::Path;
use tokio::fs;

struct KnownTarget {
    id: &'static str,
    name: &'static str,
    protected_names: &'static [&'static str],
}

const KNOWN_TARGETS: &[KnownTarget] = &[
    KnownTarget {
        id: "claude",
        name: "Claude Code",
        protected_names: &[],
    },
    KnownTarget {
        id: "codex",
        name: "Codex",
        protected_names: &[".system"],
    },
    KnownTarget {
        id: "opencode",
        name: "OpenCode",
        protected_names: &[],
    },
    KnownTarget {
        id: "gemini",
        name: "Gemini CLI",
        protected_names: &[],
    },
    KnownTarget {
        id: "grok",
        name: "Grok Build",
        protected_names: &[],
    },
    KnownTarget {
        id: "openclaw",
        name: "OpenClaw",
        protected_names: &[],
    },
    KnownTarget {
        id: "hermes",
        name: "Hermes",
        protected_names: &[],
    },
    KnownTarget {
        id: "pi",
        name: "Pi",
        protected_names: &[],
    },
    KnownTarget {
        id: "agents",
        name: "Shared agent skills",
        protected_names: &[],
    },
];

fn join(base: &str, parts: &[&str]) -> String {
    let mut path = std::path::PathBuf::from(base);
    for part in parts {
        path.push(part);
    }
    path.to_string_lossy().to_string()
}

fn known_default_dir(id: &str, home: &str) -> String {
    match id {
        "claude" => join(home, &[".claude", "skills"]),
        "codex" => join(home, &[".codex", "skills"]),
        "opencode" => join(home, &[".config", "opencode", "skills"]),
        "gemini" => join(home, &[".gemini", "skills"]),
        "grok" => join(home, &[".grok", "skills"]),
        "openclaw" => join(home, &[".openclaw", "skills"]),
        "hermes" => {
            #[cfg(windows)]
            {
                if std::env::var("SKILLPACK_HOME").is_err() {
                    if let Ok(local) = std::env::var("LOCALAPPDATA") {
                        if !local.is_empty() {
                            return join(&local, &["hermes", "skills"]);
                        }
                    }
                }
            }
            join(home, &[".hermes", "skills"])
        }
        "pi" => join(home, &[".pi", "agent", "skills"]),
        "agents" => join(home, &[".agents", "skills"]),
        _ => join(home, &[".claude", "skills"]),
    }
}

#[derive(Clone, Debug)]
pub struct TargetDefinition {
    pub id: String,
    pub name: String,
    pub known_id: Option<String>,
    pub default_dir: Option<String>,
    pub protected_names: Vec<String>,
}

impl TargetDefinition {
    pub fn default_skills_dir(&self, home: &str) -> String {
        if let Some(dir) = &self.default_dir {
            return dir.clone();
        }
        known_default_dir(self.known_id.as_deref().unwrap_or(&self.id), home)
    }
}

pub fn all_targets(config: &SkillpackConfig) -> Vec<TargetDefinition> {
    let known_ids: HashSet<&str> = KNOWN_TARGETS.iter().map(|target| target.id).collect();
    let mut result: Vec<TargetDefinition> = KNOWN_TARGETS
        .iter()
        .filter(|target| {
            config
                .targets
                .get(target.id)
                .map(|value| value.enabled)
                .unwrap_or(true)
        })
        .map(|target| TargetDefinition {
            id: target.id.to_string(),
            name: target.name.to_string(),
            known_id: Some(target.id.to_string()),
            default_dir: None,
            protected_names: target
                .protected_names
                .iter()
                .map(|name| name.to_string())
                .collect(),
        })
        .collect();
    for (id, value) in &config.targets {
        if known_ids.contains(id.as_str()) || value.enabled == false {
            continue;
        }
        let Some(skills_dir) = &value.skills_dir else {
            continue;
        };
        let name = value
            .name
            .as_deref()
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .unwrap_or(id)
            .to_string();
        result.push(TargetDefinition {
            id: id.clone(),
            name,
            known_id: None,
            default_dir: Some(skills_dir.clone()),
            protected_names: Vec::new(),
        });
    }
    result
}

fn env_rule(id: &str) -> Option<(&'static str, fn(&str) -> String)> {
    match id {
        "claude" => Some(("CLAUDE_CONFIG_DIR", |dir| join(dir, &["skills"]))),
        "codex" => Some(("CODEX_HOME", |dir| join(dir, &["skills"]))),
        "opencode" => Some(("XDG_CONFIG_HOME", |dir| join(dir, &["opencode", "skills"]))),
        "gemini" => Some(("GEMINI_CLI_HOME", |dir| join(dir, &["skills"]))),
        "grok" => Some(("GROK_HOME", |dir| join(dir, &["skills"]))),
        "hermes" => Some(("HERMES_HOME", |dir| join(dir, &["skills"]))),
        "pi" => Some(("PI_CODING_AGENT_DIR", |dir| join(dir, &["skills"]))),
        _ => None,
    }
}

#[derive(Clone, Debug)]
pub struct TargetPathInfo {
    pub skills_dir: String,
    pub source: String,
    pub env_var: Option<String>,
}

fn same_path(left: &str, right: &str) -> bool {
    let a = std::path::Path::new(left);
    let b = std::path::Path::new(right);
    #[cfg(windows)]
    {
        a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
    }
    #[cfg(not(windows))]
    {
        a == b
    }
}

pub fn should_use_agent_env(home: &str) -> bool {
    if std::env::var("SKILLPACK_HOME").is_ok() {
        return false;
    }
    same_path(home, &crate::util::real_home_dir())
}

pub fn resolve_target_path_info(
    target: &TargetDefinition,
    home: &str,
    config: &SkillpackConfig,
    use_agent_env: Option<bool>,
) -> TargetPathInfo {
    if let Some(custom) = config
        .targets
        .get(&target.id)
        .and_then(|value| value.skills_dir.as_deref())
    {
        if !custom.is_empty() {
            return TargetPathInfo {
                skills_dir: custom.to_string(),
                source: "custom".to_string(),
                env_var: None,
            };
        }
    }
    let fallback = target.default_skills_dir(home);
    if std::env::var("SKILLPACK_HOME").is_ok() {
        return TargetPathInfo {
            skills_dir: fallback,
            source: "sandbox".to_string(),
            env_var: None,
        };
    }
    let use_env = use_agent_env.unwrap_or_else(|| should_use_agent_env(home));
    if use_env {
        if let Some((env_name, to_skills)) = env_rule(&target.id) {
            if let Ok(value) = std::env::var(env_name) {
                if !value.is_empty() && Path::new(&value).is_absolute() {
                    return TargetPathInfo {
                        skills_dir: to_skills(&value),
                        source: "env".to_string(),
                        env_var: Some(env_name.to_string()),
                    };
                }
            }
        }
    }
    TargetPathInfo {
        skills_dir: fallback,
        source: "default".to_string(),
        env_var: None,
    }
}

pub fn resolve_skills_dir(
    target: &TargetDefinition,
    home: &str,
    config: &SkillpackConfig,
) -> String {
    resolve_target_path_info(target, home, config, None).skills_dir
}

async fn exists(path: &str) -> bool {
    fs::metadata(path).await.is_ok()
}

async fn is_writable(path: &str) -> bool {
    match fs::metadata(path).await {
        Ok(metadata) => !metadata.permissions().readonly(),
        Err(_) => false,
    }
}

async fn count_skills(dir: &str, protected_names: &[String]) -> u64 {
    let Ok(mut entries) = fs::read_dir(dir).await else {
        return 0;
    };
    let mut count = 0;
    while let Ok(Some(entry)) = entries.next_entry().await {
        let Ok(file_type) = entry.file_type().await else {
            continue;
        };
        if file_type.is_dir() && !file_type.is_symlink() {
            let name = entry.file_name().to_string_lossy().to_string();
            if !protected_names.contains(&name) {
                count += 1;
            }
        }
    }
    count
}

pub async fn detect_targets(
    home: &str,
    config: Option<&SkillpackConfig>,
) -> AppResult<Vec<TargetStatus>> {
    let owned;
    let config = match config {
        Some(config) => config,
        None => {
            owned = load_config(home).await?;
            &owned
        }
    };
    let known_ids: HashSet<&str> = KNOWN_TARGETS.iter().map(|target| target.id).collect();
    let mut statuses = Vec::new();
    for target in all_targets(config) {
        let info = resolve_target_path_info(&target, home, config, None);
        let present = exists(&info.skills_dir).await;
        let writable = if present {
            is_writable(&info.skills_dir).await
        } else {
            false
        };
        let skill_count = if present {
            count_skills(&info.skills_dir, &target.protected_names).await
        } else {
            0
        };
        statuses.push(TargetStatus {
            id: target.id.clone(),
            name: target.name.clone(),
            skills_dir: info.skills_dir,
            path_source: info.source,
            env_var: info.env_var,
            known: known_ids.contains(target.id.as_str()),
            exists: present,
            writable,
            skill_count,
        });
    }
    Ok(statuses)
}

pub fn is_known_skills_dir(path: &str, statuses: &[TargetStatus]) -> bool {
    statuses.iter().any(|status| status.skills_dir == path)
}

pub fn known_target_definitions() -> Vec<TargetDefinition> {
    KNOWN_TARGETS
        .iter()
        .map(|target| TargetDefinition {
            id: target.id.to_string(),
            name: target.name.to_string(),
            known_id: Some(target.id.to_string()),
            default_dir: None,
            protected_names: target
                .protected_names
                .iter()
                .map(|name| name.to_string())
                .collect(),
        })
        .collect()
}

pub fn known_target_ids() -> Vec<&'static str> {
    KNOWN_TARGETS.iter().map(|target| target.id).collect()
}
