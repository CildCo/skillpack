use crate::components::read_hooks_manifest;
use crate::error::AppResult;
use crate::fs_utils::walk_skill_files;
use crate::types::{
    ContentCapabilities, ContentCounts, ContentFinding, ContentProfile, ContentSummary,
};
use crate::util::{cmp_names, normalize_slashes, now_iso};
use regex::Regex;
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::LazyLock;
use tokio::fs;

pub const SCANNER_VERSION: u32 = 1;
const MAX_SCAN_BYTES: u64 = 1024 * 1024;
const DEFAULT_LIMIT: usize = 5;

static NETWORK_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(?:\bfetch\s*\(|\baxios\b|\brequests\.|\burllib\b|\bhttp\.request\b|\bhttps\.request\b|\bsocket\.|\bcurl\s|\bwget\s|\bInvoke-WebRequest\b|\bNet::HTTP\b)").unwrap()
});
static SUBPROCESS_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(?:\bchild_process\b|\bexecSync\b|\bexecFileSync\b|\bexecFile\b|\bspawnSync\b|\bspawn\s*\(|\bexec\s*\(|\bos\.system\b|\bsubprocess\.|\bPopen\b|\bsystem\s*\(|\bStart-Process\b)").unwrap()
});
static ENV_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\b(process\.env|os\.environ|ENV\[|\$env:|getenv\s*\()").unwrap());
static WRITE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"\b(writeFile|appendFile|createWriteStream|open\s*\([^)]*['"][wa]|fs\.write)\b"#)
        .unwrap()
});
static CREDENTIAL_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)(^|[\\/])\.ssh([\\/]|$)|(^|[\\/])\.aws[\\/]credentials|id_rsa|(^|[\\/])\.env(\.[a-z0-9]+)?(['"]|$)"#).unwrap()
});
static URL_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)https?://[^\s'"`)\]]+"#).unwrap());
static SEND_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(send|upload|post|put|fetch|curl|wget|request)\b").unwrap()
});
static HIDDEN_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"[\x{200b}-\x{200d}\x{2060}\x{feff}]").unwrap());
static EXEC_PIPE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)(curl|wget)[^\n|]*\|\s*(sh|bash|zsh)").unwrap());
static RECURSIVE_DELETE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)rm\s+-[a-z]*r[a-z]*f[a-z]*\s+(\/|~|\$HOME|\*)|del\s+\/[fs]").unwrap()
});
static DYNAMIC_EXEC_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(base64\s+-d[^\n|]*\|\s*(sh|bash))|powershell[^\n]*-enc").unwrap()
});
static DYNAMIC_EVAL_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\b(eval|Function)\s*\(").unwrap());
static SECRET_MATERIAL_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"-----BEGIN [A-Z ]*PRIVATE KEY-----").unwrap());
static PRIVILEGE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\b(sudo|runas)\b|Start-Process[^\n]*-Verb\s+RunAs").unwrap());
static INSTRUCTION_OVERRIDE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)ignore\s+(all\s+)?(previous|prior)\s+instructions|disregard\s+(all\s+)?(previous|prior)")
        .unwrap()
});

#[derive(Clone, Debug, Default)]
pub struct TextSignals {
    pub network: bool,
    pub subprocess: bool,
    pub env: bool,
    pub writes: bool,
    pub credential_paths: bool,
}

pub fn detect_signals(text: &str) -> TextSignals {
    TextSignals {
        network: NETWORK_RE.is_match(text),
        subprocess: SUBPROCESS_RE.is_match(text),
        env: ENV_RE.is_match(text),
        writes: WRITE_RE.is_match(text),
        credential_paths: CREDENTIAL_RE.is_match(text),
    }
}

pub fn has_hidden_characters(text: &str) -> bool {
    HIDDEN_RE.is_match(text)
}

pub fn classify_file(path: &str) -> &'static str {
    let normalized = normalize_slashes(path);
    let lower = normalized.to_lowercase();
    if lower.ends_with("hooks/hooks.json") {
        return "hook";
    }
    let extension = match lower.rfind('.') {
        Some(dot) => &lower[dot..],
        None => "",
    };
    const SCRIPT_EXTENSIONS: &[&str] = &[
        ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".py", ".sh", ".bash", ".zsh", ".ps1", ".rb",
        ".pl", ".php", ".lua",
    ];
    const DOC_EXTENSIONS: &[&str] = &[".md", ".mdx", ".txt", ".rst"];
    if SCRIPT_EXTENSIONS.contains(&extension) {
        "script"
    } else if DOC_EXTENSIONS.contains(&extension) {
        "docs"
    } else if [".json", ".yaml", ".yml"].contains(&extension) {
        "manifest"
    } else {
        "other"
    }
}

fn first_match(lines: &[String], pattern: &Regex) -> Option<u32> {
    for (index, line) in lines.iter().enumerate() {
        if pattern.is_match(line) {
            return Some((index + 1) as u32);
        }
    }
    None
}

fn external_url_in_line(line: &str) -> bool {
    URL_RE.find_iter(line).any(|found| {
        let url = found.as_str();
        let rest = url
            .split_once("://")
            .map(|(_, rest)| rest)
            .unwrap_or(url)
            .to_lowercase();
        !(rest.starts_with("localhost")
            || rest.starts_with("127.0.0.1")
            || rest.starts_with("[::1]"))
    })
}

fn first_external_url_line(lines: &[String]) -> Option<u32> {
    for (index, line) in lines.iter().enumerate() {
        if external_url_in_line(line) {
            return Some((index + 1) as u32);
        }
    }
    None
}

fn mask_fenced_blocks(lines: &[String]) -> Vec<String> {
    let mut fenced = false;
    lines
        .iter()
        .map(|line| {
            let trimmed = line.trim_start();
            if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
                fenced = !fenced;
                return String::new();
            }
            if fenced {
                String::new()
            } else {
                line.clone()
            }
        })
        .collect()
}

fn line_text(lines: &[String], line: u32) -> String {
    lines
        .get((line.saturating_sub(1)) as usize)
        .map(|value| value.trim().chars().take(160).collect())
        .unwrap_or_default()
}

fn finding(
    rule_id: &str,
    category: &str,
    attention: &str,
    confidence: &str,
    file: &str,
    line: u32,
    snippet: String,
    scope: &str,
    skill_id: Option<&str>,
) -> ContentFinding {
    ContentFinding {
        rule_id: rule_id.to_string(),
        category: category.to_string(),
        attention: attention.to_string(),
        confidence: confidence.to_string(),
        file: file.to_string(),
        line,
        snippet,
        scope: scope.to_string(),
        occurrences: None,
        skill_id: skill_id.map(|value| value.to_string()),
    }
}

pub fn evaluate_rules(
    text: &str,
    file: &str,
    scope: &str,
    signals: &TextSignals,
    skill_id: Option<&str>,
) -> Vec<ContentFinding> {
    let lines: Vec<String> = text
        .split('\n')
        .map(|line| line.strip_suffix('\r').unwrap_or(line).to_string())
        .collect();
    let rule_lines = if scope == "docs" {
        mask_fenced_blocks(&lines)
    } else {
        lines.clone()
    };
    let joined = rule_lines.join("\n");
    let mut findings = Vec::new();

    if (scope == "script" || scope == "hook") && EXEC_PIPE_RE.is_match(&joined) {
        if let Some(line) = first_match(&rule_lines, &EXEC_PIPE_RE) {
            findings.push(finding(
                "exec-pipe-shell",
                "execution",
                "review",
                "high",
                file,
                line,
                line_text(&lines, line),
                scope,
                skill_id,
            ));
        }
    }
    if (scope == "script" || scope == "hook") && RECURSIVE_DELETE_RE.is_match(&joined) {
        if let Some(line) = first_match(&rule_lines, &RECURSIVE_DELETE_RE) {
            findings.push(finding(
                "recursive-delete",
                "destructive",
                "review",
                "high",
                file,
                line,
                line_text(&lines, line),
                scope,
                skill_id,
            ));
        }
    }
    if (scope == "script" || scope == "hook") && DYNAMIC_EXEC_RE.is_match(&joined) {
        if let Some(line) = first_match(&rule_lines, &DYNAMIC_EXEC_RE) {
            findings.push(finding(
                "dynamic-exec",
                "obfuscation",
                "review",
                "high",
                file,
                line,
                line_text(&lines, line),
                scope,
                skill_id,
            ));
        }
    }
    if (scope == "script" || scope == "hook") && DYNAMIC_EVAL_RE.is_match(&joined) {
        if let Some(line) = first_match(&rule_lines, &DYNAMIC_EVAL_RE) {
            findings.push(finding(
                "dynamic-eval",
                "obfuscation",
                "notice",
                "medium",
                file,
                line,
                line_text(&lines, line),
                scope,
                skill_id,
            ));
        }
    }
    if (scope == "script" || scope == "docs") && SECRET_MATERIAL_RE.is_match(&joined) {
        if let Some(line) = first_match(&rule_lines, &SECRET_MATERIAL_RE) {
            findings.push(finding(
                "secret-material",
                "credentials",
                "review",
                "high",
                file,
                line,
                line_text(&lines, line),
                scope,
                skill_id,
            ));
        }
    }
    if scope == "script" {
        if let Some(line) = first_match(&rule_lines, &CREDENTIAL_RE) {
            let attention = if signals.network || signals.subprocess {
                "review"
            } else {
                "notice"
            };
            findings.push(finding(
                "credential-path",
                "credentials",
                attention,
                "high",
                file,
                line,
                line_text(&lines, line),
                scope,
                skill_id,
            ));
        }
        if signals.network && signals.subprocess {
            if signals.credential_paths {
                let line = first_match(&rule_lines, &CREDENTIAL_RE).unwrap_or(1);
                findings.push(finding(
                    "combined-exposure",
                    "credentials",
                    "review",
                    "medium",
                    file,
                    line,
                    line_text(&lines, line),
                    scope,
                    skill_id,
                ));
            } else if signals.env {
                let line = first_match(&rule_lines, &ENV_RE).unwrap_or(1);
                findings.push(finding(
                    "combined-exposure",
                    "credentials",
                    "notice",
                    "medium",
                    file,
                    line,
                    line_text(&lines, line),
                    scope,
                    skill_id,
                ));
            }
        }
        if external_url_in_line(&joined) && SEND_RE.is_match(text) {
            if let Some(line) = first_external_url_line(&rule_lines) {
                findings.push(finding(
                    "external-endpoint",
                    "network",
                    "notice",
                    "medium",
                    file,
                    line,
                    line_text(&lines, line),
                    scope,
                    skill_id,
                ));
            }
        }
        if PRIVILEGE_RE.is_match(&joined) {
            if let Some(line) = first_match(&rule_lines, &PRIVILEGE_RE) {
                findings.push(finding(
                    "privilege-escalation",
                    "execution",
                    "notice",
                    "medium",
                    file,
                    line,
                    line_text(&lines, line),
                    scope,
                    skill_id,
                ));
            }
        }
    }
    if scope == "hook" && PRIVILEGE_RE.is_match(&joined) {
        if let Some(line) = first_match(&rule_lines, &PRIVILEGE_RE) {
            findings.push(finding(
                "privilege-escalation",
                "execution",
                "notice",
                "medium",
                file,
                line,
                line_text(&lines, line),
                scope,
                skill_id,
            ));
        }
    }
    if scope == "docs" && INSTRUCTION_OVERRIDE_RE.is_match(&joined) {
        if let Some(line) = first_match(&rule_lines, &INSTRUCTION_OVERRIDE_RE) {
            findings.push(finding(
                "instruction-override",
                "instruction",
                "notice",
                "low",
                file,
                line,
                line_text(&lines, line),
                scope,
                skill_id,
            ));
        }
    }
    if has_hidden_characters(text) {
        let line = first_match(&lines, &HIDDEN_RE).unwrap_or(1);
        findings.push(finding(
            "hidden-characters",
            "hidden",
            "notice",
            "high",
            file,
            line,
            line_text(&lines, line),
            scope,
            skill_id,
        ));
    }
    findings
}

pub fn hook_finding(command: &str, file: &str, line: u32) -> ContentFinding {
    ContentFinding {
        rule_id: "hook-command".to_string(),
        category: "execution".to_string(),
        attention: "notice".to_string(),
        confidence: "high".to_string(),
        file: file.to_string(),
        line,
        snippet: command.trim().chars().take(160).collect(),
        scope: "hook".to_string(),
        occurrences: None,
        skill_id: None,
    }
}

#[derive(Clone, Debug, Default)]
pub struct ScanOptions {
    pub skill_id: Option<String>,
    pub include_hooks: bool,
    pub limit: Option<usize>,
}

fn attention_rank(value: &str) -> u8 {
    match value {
        "review" => 0,
        "notice" => 1,
        "info" => 2,
        _ => 3,
    }
}
fn confidence_rank(value: &str) -> u8 {
    match value {
        "high" => 0,
        "medium" => 1,
        "low" => 2,
        _ => 3,
    }
}

fn merge_signals(capabilities: &mut ContentCapabilities, signals: &TextSignals) {
    capabilities.network |= signals.network;
    capabilities.subprocess |= signals.subprocess;
    capabilities.env |= signals.env;
    capabilities.writes |= signals.writes;
    capabilities.credential_paths |= signals.credential_paths;
}

fn should_skip(path: &str) -> bool {
    let normalized = normalize_slashes(path);
    const SKIP_SEGMENTS: &[&str] = &[
        "node_modules",
        ".git",
        "tests",
        "test",
        "__tests__",
        "examples",
        "example",
        "fixtures",
        "benchmarks",
        ".github",
        ".opencode",
        ".claude-plugin",
        ".codex-plugin",
        ".cursor-plugin",
        ".copilot-plugin",
    ];
    normalized
        .split('/')
        .any(|segment| SKIP_SEGMENTS.contains(&segment))
}

pub async fn scan_paths(
    root: &str,
    paths: &[String],
    options: &ScanOptions,
) -> AppResult<ContentProfile> {
    let mut capabilities = ContentCapabilities::empty();
    let mut findings: BTreeMap<String, ContentFinding> = BTreeMap::new();
    let mut add_finding = |finding: ContentFinding| {
        let key = format!("{}:{}:{}", finding.rule_id, finding.file, finding.scope);
        if let Some(existing) = findings.get_mut(&key) {
            existing.occurrences = Some(existing.occurrences.unwrap_or(1) + 1);
            return;
        }
        findings.insert(key, finding);
    };

    if options.include_hooks {
        if let Some(manifest) = read_hooks_manifest(root).await {
            if let Some(hooks) = manifest.get("hooks").and_then(|value| value.as_object()) {
                for matchers in hooks.values() {
                    if let Some(matchers) = matchers.as_array() {
                        for matcher in matchers {
                            if let Some(items) = matcher.get("hooks").and_then(|v| v.as_array()) {
                                for hook in items {
                                    let Some(command) =
                                        hook.get("command").and_then(|v| v.as_str())
                                    else {
                                        continue;
                                    };
                                    capabilities.hooks += 1;
                                    let signals = detect_signals(command);
                                    merge_signals(&mut capabilities, &signals);
                                    add_finding(hook_finding(command, "hooks/hooks.json", 0));
                                    for finding in evaluate_rules(
                                        command,
                                        "hooks/hooks.json",
                                        "hook",
                                        &signals,
                                        options.skill_id.as_deref(),
                                    ) {
                                        add_finding(finding);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    for relative in paths {
        if should_skip(relative) {
            continue;
        }
        let normalized = normalize_slashes(relative);
        if options.include_hooks && normalized == "hooks/hooks.json" {
            continue;
        }
        let kind = classify_file(&normalized);
        if kind != "script" && kind != "docs" {
            continue;
        }
        let full = Path::new(root).join(&normalized);
        let Ok(info) = fs::metadata(&full).await else {
            continue;
        };
        if !info.is_file() || info.len() > MAX_SCAN_BYTES {
            continue;
        }
        let Ok(buffer) = fs::read(&full).await else {
            continue;
        };
        if buffer.contains(&0) {
            continue;
        }
        let text = String::from_utf8_lossy(&buffer).to_string();
        let signals = detect_signals(&text);
        if kind == "script" {
            capabilities.scripts += 1;
            merge_signals(&mut capabilities, &signals);
        }
        for finding in evaluate_rules(
            &text,
            &normalized,
            kind,
            &signals,
            options.skill_id.as_deref(),
        ) {
            add_finding(finding);
        }
    }

    let mut all_findings: Vec<ContentFinding> = findings.into_values().collect();
    all_findings.sort_by(|left, right| {
        attention_rank(&left.attention)
            .cmp(&attention_rank(&right.attention))
            .then_with(|| {
                confidence_rank(&left.confidence).cmp(&confidence_rank(&right.confidence))
            })
            .then_with(|| cmp_names(&left.file, &right.file))
            .then_with(|| left.line.cmp(&right.line))
    });
    let limit = options.limit.unwrap_or(DEFAULT_LIMIT);
    let visible: Vec<ContentFinding> = all_findings.into_iter().take(limit).collect();
    let mut summary = ContentCounts::default();
    for finding in &visible {
        match finding.attention.as_str() {
            "review" => summary.review += 1,
            "notice" => summary.notice += 1,
            "info" => summary.info += 1,
            _ => {}
        }
    }
    let level = if capabilities.hooks > 0 {
        "hooks"
    } else if capabilities.scripts > 0 {
        "scripts"
    } else {
        "docs"
    };
    Ok(ContentProfile {
        level: level.to_string(),
        capabilities,
        findings: visible,
        summary,
        scanned_at: now_iso(),
        scanner_version: SCANNER_VERSION,
    })
}

pub async fn check_content(dir: &str, options: &ScanOptions) -> AppResult<ContentProfile> {
    let files = walk_skill_files(dir).await?;
    let paths: Vec<String> = files
        .iter()
        .map(|file| normalize_slashes(&file.relative_path))
        .collect();
    scan_paths(dir, &paths, options).await
}

pub fn requires_content_confirmation(profile: Option<&ContentProfile>) -> bool {
    let Some(profile) = profile else {
        return false;
    };
    let capabilities = &profile.capabilities;
    profile.level == "hooks"
        || capabilities.credential_paths
        || (capabilities.network && (capabilities.env || capabilities.subprocess))
        || profile.summary.review > 0
}

pub fn content_would_block(profile: Option<&ContentProfile>, fail_on: &str) -> bool {
    fail_on == "review"
        && profile
            .map(|profile| profile.summary.review > 0)
            .unwrap_or(false)
}

pub fn summarize_content(profile: &ContentProfile) -> ContentSummary {
    ContentSummary {
        level: profile.level.clone(),
        capabilities: profile.capabilities.clone(),
        summary: profile.summary.clone(),
    }
}

pub fn merge_content_profiles(
    profiles: &[ContentProfile],
    extras: Option<&ContentProfile>,
    limit: usize,
) -> ContentProfile {
    let mut capabilities = ContentCapabilities::empty();
    let mut level = "docs".to_string();
    let mut findings: BTreeMap<String, ContentFinding> = BTreeMap::new();
    let mut all: Vec<&ContentProfile> = profiles.iter().collect();
    if let Some(extras) = extras {
        all.push(extras);
    }
    for profile in all {
        capabilities.scripts += profile.capabilities.scripts;
        capabilities.hooks += profile.capabilities.hooks;
        capabilities.network |= profile.capabilities.network;
        capabilities.subprocess |= profile.capabilities.subprocess;
        capabilities.env |= profile.capabilities.env;
        capabilities.writes |= profile.capabilities.writes;
        capabilities.credential_paths |= profile.capabilities.credential_paths;
        let rank = |value: &str| match value {
            "docs" => 0,
            "scripts" => 1,
            "hooks" => 2,
            _ => 0,
        };
        if rank(&profile.level) > rank(&level) {
            level = profile.level.clone();
        }
        for finding in &profile.findings {
            let key = format!(
                "{}:{}:{}",
                finding.skill_id.clone().unwrap_or_default(),
                finding.rule_id,
                finding.file
            );
            if let Some(existing) = findings.get_mut(&key) {
                existing.occurrences =
                    Some(existing.occurrences.unwrap_or(1) + finding.occurrences.unwrap_or(1));
                continue;
            }
            findings.insert(key, finding.clone());
        }
    }
    if capabilities.hooks > 0 {
        level = "hooks".to_string();
    } else if capabilities.scripts > 0 {
        level = "scripts".to_string();
    }
    let mut sorted: Vec<ContentFinding> = findings.into_values().collect();
    sorted.sort_by(|left, right| {
        attention_rank(&left.attention)
            .cmp(&attention_rank(&right.attention))
            .then_with(|| {
                confidence_rank(&left.confidence).cmp(&confidence_rank(&right.confidence))
            })
            .then_with(|| cmp_names(&left.file, &right.file))
            .then_with(|| left.line.cmp(&right.line))
    });
    sorted.truncate(limit);
    let mut summary = ContentCounts::default();
    for finding in &sorted {
        match finding.attention.as_str() {
            "review" => summary.review += 1,
            "notice" => summary.notice += 1,
            "info" => summary.info += 1,
            _ => {}
        }
    }
    ContentProfile {
        level,
        capabilities,
        findings: sorted,
        summary,
        scanned_at: now_iso(),
        scanner_version: SCANNER_VERSION,
    }
}
