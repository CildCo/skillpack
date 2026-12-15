use crate::config::load_config;
use crate::lockfile::read_lock;
use crate::targets::detect_targets;
use crate::types::{CheckResult, SkillpackConfig};

pub async fn run_doctor(home: &str) -> Vec<CheckResult> {
    let mut checks = Vec::new();
    let mut config: Option<SkillpackConfig> = None;
    match load_config(home).await {
        Ok(loaded) => {
            config = Some(loaded);
            checks.push(CheckResult {
                id: "config".to_string(),
                ok: true,
                message: "config is valid".to_string(),
                next: None,
            });
        }
        Err(error) => {
            checks.push(CheckResult {
                id: "config".to_string(),
                ok: false,
                message: error.message,
                next: Some("Fix or remove config.json.".to_string()),
            });
        }
    }
    match read_lock(home).await {
        Ok(_) => checks.push(CheckResult {
            id: "lock".to_string(),
            ok: true,
            message: "lockfile is valid".to_string(),
            next: None,
        }),
        Err(error) => checks.push(CheckResult {
            id: "lock".to_string(),
            ok: false,
            message: error.message,
            next: Some("Remove or repair lock.json.".to_string()),
        }),
    }
    let fallback = SkillpackConfig::default();
    let active_config = config.as_ref().unwrap_or(&fallback);
    let targets = detect_targets(home, Some(active_config))
        .await
        .unwrap_or_default();
    for target in targets {
        checks.push(CheckResult {
            id: format!("target-{}", target.id),
            ok: target.exists,
            message: if target.exists {
                format!(
                    "{}: {} ({} skills)",
                    target.name, target.skills_dir, target.skill_count
                )
            } else {
                format!("{}: not detected", target.name)
            },
            next: if target.exists {
                None
            } else {
                Some("Install the agent or add a custom skills dir in Settings.".to_string())
            },
        });
    }
    checks
}
