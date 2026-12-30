use crate::archive::{download_archive, github_archive_url, DownloadOptions};
use crate::content::{check_content, requires_content_confirmation, ScanOptions};
use crate::error::{AppError, AppResult};
use crate::fs_utils::hash_skill_dir;
use crate::install::{add_skill, InstallOptions};
use crate::progress::InstallProgress;
use crate::registry::registry_source_cache_dir;
use crate::registry_manifest::verify_file_manifest;
use crate::sources::{acquire_skill, materialize_package};
use crate::types::{
    ContentProfile, InstallResult, LockSource, RegistryEntry, RegistryInstallResult,
    RegistryInstalledSkillContent, RegistrySkill,
};
use std::path::Path;
use tokio::fs;

async fn path_exists(path: &Path) -> bool {
    fs::metadata(path).await.is_ok()
}

pub(crate) async fn env_archive_path(entry: &RegistryEntry) -> Option<String> {
    let dir = std::env::var("SKILLPACK_REGISTRY_ARCHIVE_DIR").ok()?;
    if dir.is_empty() {
        return None;
    }
    let name = format!(
        "{}-{}.tar.gz",
        entry.source.repo.replace('/', "-"),
        entry.source.commit
    );
    let path = Path::new(&dir).join(name);
    if path_exists(&path).await {
        Some(path.to_string_lossy().to_string())
    } else {
        None
    }
}

pub(crate) async fn prepare_source(
    home: &str,
    entry: &RegistryEntry,
    archive_path: Option<String>,
    progress: &InstallProgress,
) -> AppResult<String> {
    progress.ensure_active()?;
    let cache_dir = registry_source_cache_dir(home, &entry.hash);
    let cache_path = Path::new(&cache_dir);
    let cache_valid = if entry.files.is_empty() {
        path_exists(&cache_path.join("SKILL.md")).await
            && hash_skill_dir(&cache_dir).await.ok().as_deref() == Some(entry.hash.as_str())
    } else {
        verify_file_manifest(&cache_dir, &entry.files).await.is_ok()
    };
    if cache_valid {
        return Ok(cache_dir);
    }
    if path_exists(cache_path).await {
        let _ = fs::remove_dir_all(cache_path).await;
    }
    let cache_root = Path::new(home).join(".skillpack").join("cache");
    fs::create_dir_all(cache_root.join("sources")).await?;
    let temp = cache_root.join(format!("extract-{}", &crate::util::random_suffix()[..10]));
    fs::create_dir_all(&temp).await?;
    let result: AppResult<String> = async {
        let mut resolved_archive = archive_path;
        if resolved_archive.is_none() {
            resolved_archive = env_archive_path(entry).await;
        }
        let archive = match resolved_archive {
            Some(path) => path,
            None => {
                let target = temp.join("source.tar.gz");
                let target_string = target.to_string_lossy().to_string();
                download_archive(
                    &github_archive_url(&entry.source.repo, &entry.source.commit)?,
                    &target_string,
                    DownloadOptions {
                        allow_insecure_localhost: false,
                        max_bytes: Some(500 * 1024 * 1024),
                        timeout_ms: Some(300_000),
                    },
                )
                .await?;
                target_string
            }
        };
        progress.ensure_active()?;
        let materialized = materialize_package(&archive, &temp, entry, progress).await?;
        progress.ensure_active()?;
        let _ = fs::remove_dir_all(cache_path).await;
        if let Some(parent) = cache_path.parent() {
            fs::create_dir_all(parent).await?;
        }
        fs::rename(&materialized, cache_path).await?;
        Ok(cache_dir.clone())
    }
    .await;
    let _ = fs::remove_dir_all(&temp).await;
    result
}

pub(crate) fn missing_skill_message(entry: &RegistryEntry, skill: &RegistrySkill) -> String {
    let relative = relative_to_package(&skill.path, &entry.source.path);
    format!(
        "skill \"{}\" is missing from package \"{}\" (expected \"{}\"); refresh the registry index and try again",
        skill.name, entry.name, relative
    )
}

pub(crate) async fn ensure_skill_dir(
    entry: &RegistryEntry,
    skill: &RegistrySkill,
    skill_dir: &str,
) -> AppResult<()> {
    if path_exists(Path::new(skill_dir)).await {
        Ok(())
    } else {
        Err(AppError::invalid_skill(missing_skill_message(entry, skill)))
    }
}

fn selected_skills(
    entry: &RegistryEntry,
    skill_ids: Option<&[String]>,
) -> AppResult<Vec<RegistrySkill>> {
    if entry.skills.is_empty() {
        if entry.kind == "skill" {
            return Ok(vec![RegistrySkill {
                id: entry.id.clone(),
                name: entry.name.clone(),
                description: entry.description.clone(),
                path: entry.source.path.clone(),
                hash: entry.hash.clone(),
                files: entry.files.clone(),
                content: entry
                    .content
                    .as_ref()
                    .map(|profile| crate::types::ContentSummary {
                        level: profile.level.clone(),
                        capabilities: profile.capabilities.clone(),
                        summary: profile.summary.clone(),
                    }),
                audit: entry.audit.clone(),
            }]);
        }
        return Err(AppError::config(
            "package has no installable skills; install its components instead",
        ));
    }
    let wanted: Option<std::collections::HashSet<&str>> = skill_ids
        .filter(|ids| !ids.is_empty())
        .map(|ids| ids.iter().map(String::as_str).collect());
    let selected: Vec<RegistrySkill> = entry
        .skills
        .iter()
        .filter(|skill| {
            wanted
                .as_ref()
                .map(|set| set.contains(skill.id.as_str()))
                .unwrap_or(true)
        })
        .cloned()
        .collect();
    if selected.is_empty() {
        return Err(AppError::config("no skills selected"));
    }
    Ok(selected)
}

pub(crate) fn relative_to_package(file_path: &str, package_dir: &str) -> String {
    let path = file_path.replace('\\', "/");
    if package_dir.is_empty() {
        return path;
    }
    if path == package_dir {
        return String::new();
    }
    if let Some(rest) = path.strip_prefix(&format!("{package_dir}/")) {
        return rest.to_string();
    }
    path
}

#[derive(Clone, Debug, Default)]
pub struct RegistryInstallOptions {
    pub home: String,
    pub target_ids: Vec<String>,
    pub skill_ids: Option<Vec<String>>,
    pub confirm_risks: bool,
    pub confirm_content: bool,
    pub force: bool,
    pub archive_path: Option<String>,
    pub progress: Option<InstallProgress>,
}

pub async fn install_from_registry(
    entry: &RegistryEntry,
    options: RegistryInstallOptions,
) -> AppResult<RegistryInstallResult> {
    let progress = options.progress.clone().unwrap_or_default();
    progress.ensure_active()?;
    progress.emit("resolve", serde_json::json!({}));
    if entry.tier == "blocked" {
        return Err(AppError::audit("blocked registry entry"));
    }
    if (entry.tier == "community" || entry.license == "unknown") && !options.confirm_risks {
        return Err(AppError::conflict(
            "confirmation required for community or unknown-license entries",
        ));
    }
    if requires_content_confirmation(entry.content.as_ref()) && !options.confirm_content {
        return Err(AppError::conflict("content confirmation required"));
    }
    let skills = selected_skills(entry, options.skill_ids.as_deref())?;
    let mut acquired_by = "archive".to_string();
    let mut attempts = Vec::new();
    let local_archive = match options.archive_path {
        Some(path) => Some(path),
        None => env_archive_path(entry).await,
    };
    let source_dir = if local_archive.is_some() {
        prepare_source(&options.home, entry, local_archive, &progress).await?
    } else {
        let acquired = acquire_skill(
            entry,
            &registry_source_cache_dir(&options.home, &entry.hash),
            &progress,
        )
        .await?;
        acquired_by = acquired.transport;
        attempts = acquired.attempts;
        acquired.dir
    };

    let mut results: Vec<InstallResult> = Vec::new();
    let mut contents: Vec<RegistryInstalledSkillContent> = Vec::new();
    let mut first_content: Option<ContentProfile> = None;

    let total_skills = skills.len();
    for (index, skill) in skills.iter().enumerate() {
        progress.ensure_active()?;
        progress.emit(
            "content",
            serde_json::json!({
                "skillName": skill.name,
                "skillIndex": index + 1,
                "skillTotal": total_skills,
            }),
        );
        let skill_dir = if !entry.skills.is_empty() {
            Path::new(&source_dir)
                .join(relative_to_package(&skill.path, &entry.source.path))
                .to_string_lossy()
                .to_string()
        } else {
            source_dir.clone()
        };
        ensure_skill_dir(entry, skill, &skill_dir).await?;
        let content = check_content(
            &skill_dir,
            &ScanOptions {
                skill_id: Some(skill.id.clone()),
                include_hooks: true,
                limit: Some(5),
            },
        )
        .await?;
        contents.push(RegistryInstalledSkillContent {
            skill_id: skill.id.clone(),
            name: skill.name.clone(),
            content: content.clone(),
        });
        if first_content.is_none() {
            first_content = Some(content.clone());
        }
        progress.ensure_active()?;
        progress.emit(
            "install",
            serde_json::json!({
                "skillName": skill.name,
                "skillIndex": index + 1,
                "skillTotal": total_skills,
                "targets": options.target_ids,
            }),
        );
        let source = LockSource::Github {
            repo: entry.source.repo.clone(),
            path: skill.path.clone(),
            commit: entry.source.commit.clone(),
            registry_id: entry.id.clone(),
            url: format!(
                "https://github.com/{}/tree/{}/{}",
                entry.source.repo, entry.source.commit, skill.path
            ),
        };
        match add_skill(InstallOptions {
            home: options.home.clone(),
            source_path: skill_dir,
            source: Some(source),
            target_ids: options.target_ids.clone(),
            force: options.force,
            dry_run: false,
            link: false,
            content: Some(content),
        })
        .await
        {
            Ok(target_results) => {
                for result in target_results {
                    let mut next = result;
                    next.skill_id = Some(skill.id.clone());
                    next.skill_name = Some(skill.name.clone());
                    results.push(next);
                }
            }
            Err(error) => {
                results.push(InstallResult {
                    target_id: skill.id.clone(),
                    ok: false,
                    action: "failed".to_string(),
                    message: error.message,
                    install_name: Some(skill.name.clone()),
                    renamed: None,
                    skill_id: Some(skill.id.clone()),
                    skill_name: Some(skill.name.clone()),
                });
            }
        }
    }

    Ok(RegistryInstallResult {
        entry: entry.clone(),
        results,
        content: entry.content.clone().or(first_content),
        acquired_by,
        attempts,
        skills: contents,
    })
}
