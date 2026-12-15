use crate::types::VerifyResult;
use regex::Regex;
use std::sync::LazyLock;
use std::time::Duration;
use tokio::process::Command;

static GEMINI_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?m)^(\S+) \[(?:Enabled|Disabled)\]").unwrap());
static CODEX_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?m)^- ([^:\n]+): .*\(file: r\d+\/[^\n]+\)$").unwrap());

pub fn parse_gemini(stdout: &str) -> Vec<String> {
    GEMINI_RE
        .captures_iter(stdout)
        .filter_map(|capture| capture.get(1).map(|m| m.as_str().to_string()))
        .collect()
}

pub fn parse_opencode(stdout: &str) -> Vec<String> {
    let Ok(parsed) = serde_json::from_str::<serde_json::Value>(stdout) else {
        return Vec::new();
    };
    parsed
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    item.get("name")
                        .and_then(|value| value.as_str())
                        .filter(|name| !name.is_empty())
                        .map(|name| name.to_string())
                })
                .collect()
        })
        .unwrap_or_default()
}

pub fn parse_codex(stdout: &str) -> Vec<String> {
    CODEX_RE
        .captures_iter(stdout)
        .filter_map(|capture| capture.get(1).map(|m| m.as_str().trim().to_string()))
        .collect()
}

pub fn parse_codex_prompt(stdout: &str) -> Vec<String> {
    if let Ok(messages) = serde_json::from_str::<Vec<serde_json::Value>>(stdout) {
        for message in messages {
            if let Some(parts) = message.get("content").and_then(|value| value.as_array()) {
                for part in parts {
                    if let Some(text) = part.get("text").and_then(|value| value.as_str()) {
                        if text.contains("### Available skills") {
                            return parse_codex(text);
                        }
                    }
                }
            }
        }
    }
    parse_codex(stdout)
}

async fn verify_with_command(
    file: &str,
    args: &[&str],
    skill_name: &str,
    parse: fn(&str) -> Vec<String>,
) -> VerifyResult {
    let mut command = if cfg!(windows) {
        let mut cmd = Command::new("cmd");
        cmd.arg("/C").arg(file).args(args);
        cmd
    } else {
        let mut cmd = Command::new(file);
        cmd.args(args);
        cmd
    };
    command.kill_on_drop(true);
    let output = tokio::time::timeout(Duration::from_millis(15_000), command.output()).await;
    match output {
        Err(_) => VerifyResult {
            status: "unverified".to_string(),
            visible_count: None,
            detail: Some("command timed out".to_string()),
        },
        Ok(Err(error)) => VerifyResult {
            status: "unverified".to_string(),
            visible_count: None,
            detail: Some(error.to_string()),
        },
        Ok(Ok(output)) => {
            let stdout = String::from_utf8_lossy(&output.stdout).to_string();
            let names = parse(&stdout);
            VerifyResult {
                status: if names.iter().any(|name| name == skill_name) {
                    "visible".to_string()
                } else {
                    "hidden".to_string()
                },
                visible_count: Some(names.len()),
                detail: None,
            }
        }
    }
}

pub async fn verify_host_skill(target_id: &str, skill_name: &str) -> VerifyResult {
    match target_id {
        "gemini" => {
            verify_with_command(
                "gemini",
                &["skills", "list", "--all"],
                skill_name,
                parse_gemini,
            )
            .await
        }
        "opencode" => {
            verify_with_command("opencode", &["debug", "skill"], skill_name, parse_opencode).await
        }
        "codex" => {
            verify_with_command(
                "codex",
                &["debug", "prompt-input", ""],
                skill_name,
                parse_codex_prompt,
            )
            .await
        }
        _ => VerifyResult {
            status: "unverified".to_string(),
            visible_count: None,
            detail: None,
        },
    }
}
