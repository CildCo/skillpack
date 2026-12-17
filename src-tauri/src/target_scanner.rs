use crate::error::{AppError, AppResult};
use crate::targets::{known_target_definitions, resolve_skills_dir, TargetDefinition};
use crate::types::{DiscoveryResult, SkillpackConfig, TargetCandidate};
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::Path;
use std::time::{Duration, Instant};
use tokio::fs;

const SKIP: &[&str] = &[
    "node_modules",
    ".git",
    ".svn",
    ".hg",
    "dist",
    "out",
    "build",
    "target",
    "coverage",
    ".cache",
    ".npm",
    ".pnpm-store",
    "appdata",
    ".skillpack",
];

const SUFFIXES: &[(&str, &[&str])] = &[
    ("claude", &[".claude", "skills"]),
    ("codex", &[".codex", "skills"]),
    ("opencode", &[".config", "opencode", "skills"]),
];

fn path_key(value: &str) -> String {
    let normalized = value.replace('\\', "/");
    if cfg!(windows) {
        normalized.to_lowercase()
    } else {
        normalized
    }
}

fn known_agent(path: &str) -> Option<&'static str> {
    let normalized = path_key(path);
    for (agent_id, segments) in SUFFIXES {
        let tail = segments.join("/").to_lowercase();
        if normalized == tail || normalized.ends_with(&format!("/{tail}")) {
            return Some(agent_id);
        }
    }
    None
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

async fn count_skills(dir: &str, protected_names: &[String], deadline: Instant) -> (u64, bool) {
    let Ok(mut entries) = fs::read_dir(dir).await else {
        return (0, false);
    };
    let mut count = 0u64;
    loop {
        if Instant::now() > deadline {
            return (count, true);
        }
        let Ok(Some(entry)) = entries.next_entry().await else {
            break;
        };
        let Ok(file_type) = entry.file_type().await else {
            continue;
        };
        if file_type.is_dir() && !file_type.is_symlink() {
            let name = entry.file_name().to_string_lossy().to_string();
            if !protected_names.contains(&name)
                && exists(&entry.path().join("SKILL.md").to_string_lossy()).await
            {
                count += 1;
            }
        }
    }
    (count, false)
}

pub struct DiscoverOptions {
    pub home: String,
    pub roots: Vec<String>,
    pub config: SkillpackConfig,
    pub max_depth: Option<usize>,
    pub max_dirs: Option<usize>,
    pub timeout_ms: Option<u64>,
}

pub async fn discover_skill_dirs(options: DiscoverOptions) -> AppResult<DiscoveryResult> {
    if options
        .roots
        .iter()
        .any(|root| !Path::new(root).is_absolute())
    {
        return Err(AppError::config("scan roots must be absolute"));
    }
    let mut roots: Vec<String> = Vec::new();
    for root in &options.roots {
        let resolved = std::path::absolute(root)
            .map(|path| path.to_string_lossy().to_string())
            .unwrap_or_else(|_| root.clone());
        if !roots.contains(&resolved) {
            roots.push(resolved);
        }
    }

    let known_defs = known_target_definitions();
    let known_ids: HashSet<&str> = known_defs.iter().map(|target| target.id.as_str()).collect();
    let mut configured: HashSet<String> = HashSet::new();
    for target in &known_defs {
        configured.insert(path_key(&resolve_skills_dir(
            target,
            &options.home,
            &options.config,
        )));
    }
    for (id, target) in &options.config.targets {
        if let Some(skills_dir) = &target.skills_dir {
            if !known_ids.contains(id.as_str()) {
                configured.insert(path_key(skills_dir));
            }
        }
    }
    let known_names: HashMap<String, TargetDefinition> = known_defs
        .into_iter()
        .map(|target| (target.id.clone(), target))
        .collect();

    let max_depth = options.max_depth.unwrap_or(4);
    let max_dirs = options.max_dirs.unwrap_or(8000);
    let timeout_ms = options.timeout_ms.unwrap_or(5000);
    let started = Instant::now();
    let deadline = started + Duration::from_millis(timeout_ms);
    let mut visited: HashSet<String> = HashSet::new();
    let mut candidates: HashMap<String, TargetCandidate> = HashMap::new();
    let mut queue: VecDeque<(String, usize)> =
        roots.iter().map(|root| (root.clone(), 0usize)).collect();
    let mut scanned = 0usize;
    let mut truncated = false;

    while let Some((dir, depth)) = queue.pop_front() {
        if scanned >= max_dirs || Instant::now() - started > Duration::from_millis(timeout_ms) {
            truncated = true;
            break;
        }
        let key = path_key(&dir);
        if visited.contains(&key) {
            continue;
        }
        visited.insert(key.clone());
        scanned += 1;

        let mut child_dirs: Vec<String> = Vec::new();
        match fs::read_dir(&dir).await {
            Ok(mut entries) => {
                while let Ok(Some(entry)) = entries.next_entry().await {
                    if let Ok(file_type) = entry.file_type().await {
                        if file_type.is_dir() && !file_type.is_symlink() {
                            child_dirs.push(entry.path().to_string_lossy().to_string());
                        }
                    }
                }
            }
            Err(_) => continue,
        }
        let agent_id = known_agent(&dir);
        let definition = agent_id.and_then(|id| known_names.get(id).map(|def| (id, def)));
        let protected: Vec<String> = definition
            .map(|(_, def)| def.protected_names.clone())
            .unwrap_or_default();
        let (count, aborted) = count_skills(&dir, &protected, deadline).await;
        if aborted {
            truncated = true;
            break;
        }
        let is_known_default = match definition {
            Some((_, definition)) => {
                path_key(&dir) == path_key(&definition.default_skills_dir(&options.home))
            }
            None => false,
        };
        let name = Path::new(&dir)
            .file_name()
            .map(|value| value.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        let source = if agent_id.is_some() {
            Some("known-path")
        } else if name == "skills" && count > 0 {
            Some("skills-dir")
        } else if count > 0 {
            Some("skill-md-parent")
        } else {
            None
        };
        if let Some(source) = source {
            let suggested_label = definition
                .map(|(_, definition)| definition.name.clone())
                .unwrap_or_else(|| {
                    Path::new(&dir)
                        .file_name()
                        .map(|value| value.to_string_lossy().to_string())
                        .unwrap_or_else(|| dir.clone())
                });
            candidates.insert(
                key.clone(),
                TargetCandidate {
                    path: dir.clone(),
                    suggested_agent_id: agent_id.map(|id| id.to_string()),
                    suggested_label,
                    skill_count: count,
                    writable: is_writable(&dir).await,
                    configured: configured.contains(&key),
                    is_known_default,
                    source: source.to_string(),
                },
            );
        }
        if matches!(source, Some("known-path") | Some("skills-dir")) {
            continue;
        }
        if depth >= max_depth {
            continue;
        }
        for child in child_dirs {
            let child_name = Path::new(&child)
                .file_name()
                .map(|value| value.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            if SKIP.contains(&child_name.as_str()) {
                continue;
            }
            queue.push_back((child, depth + 1));
        }
    }

    let mut list: Vec<TargetCandidate> = candidates.into_values().collect();
    list.sort_by(|a, b| {
        b.is_known_default
            .cmp(&a.is_known_default)
            .then_with(|| b.skill_count.cmp(&a.skill_count))
            .then_with(|| a.path.cmp(&b.path))
    });
    Ok(DiscoveryResult {
        candidates: list,
        scanned_roots: roots,
        truncated,
    })
}
