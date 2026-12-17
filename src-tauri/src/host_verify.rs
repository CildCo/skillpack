use crate::types::VerifyResult;
use regex::Regex;
use std::collections::HashMap;
use std::future::Future;
use std::sync::{Arc, LazyLock, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tokio::process::Command;

static GEMINI_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?m)^(\S+) \[(?:Enabled|Disabled)\]").unwrap());
static CODEX_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?m)^- ([^:\n]+): .*\(file: r\d+\/[^\n]+\)$").unwrap());

const VERIFY_CACHE_TTL: Duration = Duration::from_secs(10);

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

struct CachedListing {
    fetched_at: Instant,
    names: Vec<String>,
}

fn listing_cache() -> &'static Mutex<HashMap<String, CachedListing>> {
    static CACHE: OnceLock<Mutex<HashMap<String, CachedListing>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn target_locks() -> &'static Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>> {
    static LOCKS: OnceLock<Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> = OnceLock::new();
    LOCKS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn target_lock(cache_key: &str) -> Arc<tokio::sync::Mutex<()>> {
    let mut locks = target_locks()
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    locks
        .entry(cache_key.to_string())
        .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
        .clone()
}

fn cached_names(cache_key: &str) -> Option<Vec<String>> {
    let cache = listing_cache().lock().ok()?;
    let entry = cache.get(cache_key)?;
    (entry.fetched_at.elapsed() < VERIFY_CACHE_TTL).then(|| entry.names.clone())
}

async fn listing_with_cache<F, Fut>(
    cache_key: &str,
    run: F,
) -> (Result<Vec<String>, String>, bool)
where
    F: FnOnce() -> Fut,
    Fut: Future<Output = Result<Vec<String>, String>>,
{
    if let Some(names) = cached_names(cache_key) {
        return (Ok(names), true);
    }
    let lock = target_lock(cache_key);
    let _guard = lock.lock().await;
    if let Some(names) = cached_names(cache_key) {
        return (Ok(names), true);
    }
    match run().await {
        Ok(names) => {
            if let Ok(mut cache) = listing_cache().lock() {
                cache.insert(
                    cache_key.to_string(),
                    CachedListing {
                        fetched_at: Instant::now(),
                        names: names.clone(),
                    },
                );
            }
            (Ok(names), false)
        }
        Err(detail) => (Err(detail), false),
    }
}

async fn run_listing_command(target_id: &str) -> Result<Vec<String>, String> {
    let (file, args, parse): (&str, &[&str], fn(&str) -> Vec<String>) = match target_id {
        "gemini" => ("gemini", &["skills", "list", "--all"], parse_gemini),
        "opencode" => ("opencode", &["debug", "skill"], parse_opencode),
        "codex" => (
            "codex",
            &["debug", "prompt-input", ""],
            parse_codex_prompt,
        ),
        _ => return Err("unsupported target".to_string()),
    };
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
    match tokio::time::timeout(Duration::from_millis(15_000), command.output()).await {
        Err(_) => Err("command timed out".to_string()),
        Ok(Err(error)) => Err(error.to_string()),
        Ok(Ok(output)) => Ok(parse(&String::from_utf8_lossy(&output.stdout))),
    }
}

fn result_from_names(
    skill_name: &str,
    cached: bool,
    names: Option<Vec<String>>,
) -> (VerifyResult, bool) {
    match names {
        Some(names) => {
            let visible = names.iter().any(|name| name == skill_name);
            (
                VerifyResult {
                    status: if visible { "visible" } else { "hidden" }.to_string(),
                    visible_count: Some(names.len()),
                    detail: None,
                },
                cached,
            )
        }
        None => (
            VerifyResult {
                status: "unverified".to_string(),
                visible_count: None,
                detail: None,
            },
            cached,
        ),
    }
}

pub async fn verify_host_skill_cached(target_id: &str, skill_name: &str) -> (VerifyResult, bool) {
    if !matches!(target_id, "gemini" | "opencode" | "codex") {
        return result_from_names(skill_name, false, None);
    }
    let owned_target = target_id.to_string();
    let (listing, cached) = listing_with_cache(target_id, move || async move {
        run_listing_command(&owned_target).await
    })
    .await;
    match listing {
        Ok(names) => result_from_names(skill_name, cached, Some(names)),
        Err(detail) => (
            VerifyResult {
                status: "unverified".to_string(),
                visible_count: None,
                detail: Some(detail),
            },
            false,
        ),
    }
}

pub async fn verify_host_skill(target_id: &str, skill_name: &str) -> VerifyResult {
    verify_host_skill_cached(target_id, skill_name).await.0
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    async fn fake_runner(
        calls: Arc<AtomicUsize>,
        target: &str,
    ) -> Result<Vec<String>, String> {
        calls.fetch_add(1, Ordering::SeqCst);
        tokio::time::sleep(Duration::from_millis(50)).await;
        if target == "broken" {
            return Err("boom".to_string());
        }
        Ok(vec!["alpha".to_string(), "beta".to_string()])
    }

    #[tokio::test]
    async fn caches_target_listing_and_coalesces_concurrent_calls() {
        let calls = Arc::new(AtomicUsize::new(0));
        let calls_a = calls.clone();
        let calls_b = calls.clone();
        let (first, second) = tokio::join!(
            listing_with_cache("test-coalesce", move || async move {
                fake_runner(calls_a, "gemini").await
            }),
            listing_with_cache("test-coalesce", move || async move {
                fake_runner(calls_b, "gemini").await
            }),
        );
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        let (first_names, first_cached) = first;
        let (second_names, second_cached) = second;
        assert_eq!(first_names.unwrap(), vec!["alpha", "beta"]);
        assert_eq!(second_names.unwrap(), vec!["alpha", "beta"]);
        assert!(first_cached || second_cached);
        assert!(first_cached != second_cached);

        let calls_c = calls.clone();
        let (names, cached) = listing_with_cache("test-coalesce", move || async move {
            fake_runner(calls_c, "gemini").await
        })
        .await;
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(names.unwrap(), vec!["alpha", "beta"]);
        assert!(cached);
    }

    #[tokio::test]
    async fn errors_are_not_cached() {
        let calls = Arc::new(AtomicUsize::new(0));
        let calls_a = calls.clone();
        let (first, first_cached) = listing_with_cache("test-error", move || async move {
            fake_runner(calls_a, "broken").await
        })
        .await;
        assert!(first.is_err());
        assert!(!first_cached);
        let calls_b = calls.clone();
        let (second, second_cached) = listing_with_cache("test-error", move || async move {
            fake_runner(calls_b, "broken").await
        })
        .await;
        assert!(second.is_err());
        assert!(!second_cached);
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }
}
