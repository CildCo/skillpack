use crate::content::requires_content_confirmation;
use crate::error::AppResult;
use crate::lockfile::read_lock;
use crate::manifest::read_manifest;
use crate::operations::list_installed;
use crate::types::{
    ContentProfile, InstalledOverview, InstalledPackage, InstalledPackageComponents,
    InstalledPackageSource, InstalledSkill, LockSource, LockedPackage, RegistryEntry,
};
use crate::util::cmp_names;
use std::collections::{BTreeMap, HashMap, HashSet};

#[derive(Default)]
struct PackageGroup {
    id: String,
    entry: Option<RegistryEntry>,
    record: Option<LockedPackage>,
    skills: Vec<InstalledSkill>,
}

fn package_source(
    entry: Option<&RegistryEntry>,
    skills: &[InstalledSkill],
) -> InstalledPackageSource {
    if let Some(github) = skills.iter().find(|skill| skill.source.is_github()) {
        if let LockSource::Github {
            repo, commit, url, ..
        } = &github.source
        {
            return InstalledPackageSource {
                repo: Some(repo.clone()),
                path: entry
                    .map(|item| item.source.path.clone())
                    .or_else(|| Some(String::new())),
                commit: Some(commit.clone()),
                url: Some(url.clone()),
            };
        }
    }
    if let Some(entry) = entry {
        return InstalledPackageSource {
            repo: Some(entry.source.repo.clone()),
            path: Some(entry.source.path.clone()),
            commit: Some(entry.source.commit.clone()),
            url: Some(entry.source.url.clone()),
        };
    }
    InstalledPackageSource::default()
}

fn package_content(
    skills: &[InstalledSkill],
    entry: Option<&RegistryEntry>,
) -> Option<ContentProfile> {
    let mut profiles: Vec<ContentProfile> = Vec::new();
    for skill in skills {
        let Some(content) = &skill.content else {
            continue;
        };
        let mut profile = content.clone();
        for finding in &mut profile.findings {
            if finding
                .skill_id
                .as_deref()
                .map(str::is_empty)
                .unwrap_or(true)
            {
                finding.skill_id = Some(skill.name.clone());
            }
        }
        profiles.push(profile);
    }
    if profiles.is_empty() {
        return entry.and_then(|item| item.content.clone());
    }
    Some(crate::content::merge_content_profiles(
        &profiles,
        None,
        usize::MAX,
    ))
}

fn component_info(record: Option<&LockedPackage>) -> Option<InstalledPackageComponents> {
    let record = record?;
    let files = record.files.as_slice();
    let hooks: Vec<String> = record
        .hooks
        .as_ref()
        .map(|hooks| hooks.added.keys().cloned().collect())
        .unwrap_or_default();
    let mut targets: Vec<String> = Vec::new();
    for file in files {
        if !targets.contains(&file.target_id) {
            targets.push(file.target_id.clone());
        }
    }
    if !hooks.is_empty() && !targets.contains(&"claude".to_string()) {
        targets.push("claude".to_string());
    }
    Some(InstalledPackageComponents {
        commands: files.iter().filter(|file| file.kind == "command").count() as u32,
        agents: files.iter().filter(|file| file.kind == "agent").count() as u32,
        hooks,
        targets,
        installed_at: Some(record.installed_at.clone()),
    })
}

fn enrich_skill(
    skill: &InstalledSkill,
    entry: Option<&RegistryEntry>,
    local_description: Option<String>,
) -> InstalledSkill {
    if matches!(skill.source, LockSource::Local { .. }) {
        if let Some(description) = local_description {
            let mut next = skill.clone();
            next.description = Some(description);
            return next;
        }
        return skill.clone();
    }
    let Some(entry) = entry else {
        return skill.clone();
    };
    let source_path = match &skill.source {
        LockSource::Github { path, .. } => Some(path.as_str()),
        _ => None,
    };
    let registry_skill = entry
        .skills
        .iter()
        .find(|item| Some(item.path.as_str()) == source_path)
        .or_else(|| entry.skills.iter().find(|item| item.name == skill.name));
    let mut next = skill.clone();
    next.latest_commit = Some(entry.source.commit.clone());
    match registry_skill {
        Some(registry_skill) => {
            next.description = Some(registry_skill.description.clone());
            next.registry_skill_id = Some(registry_skill.id.clone());
            next.update_available = registry_skill.hash != skill.hash;
            next.latest_hash = Some(registry_skill.hash.clone());
            next.upstream_missing = false;
        }
        None if entry.skills.is_empty() && entry.kind == "skill" => {
            next.update_available = entry.hash != skill.hash;
            next.latest_hash = Some(entry.hash.clone());
            next.upstream_missing = false;
        }
        None => {
            next.upstream_missing = true;
        }
    }
    next
}

async fn local_skill_description(skill: &InstalledSkill) -> Option<String> {
    read_manifest(&skill.source_path)
        .await
        .ok()
        .map(|manifest| manifest.description)
}

fn build_package(group: &PackageGroup) -> InstalledPackage {
    let mut skills = group.skills.clone();
    skills.sort_by(|a, b| cmp_names(&a.name, &b.name));
    let components = component_info(group.record.as_ref());
    let mut targets: Vec<String> = Vec::new();
    for skill in &skills {
        for target_id in &skill.targets {
            if !targets.contains(target_id) {
                targets.push(target_id.clone());
            }
        }
    }
    if let Some(components) = &components {
        for target_id in &components.targets {
            if !targets.contains(target_id) {
                targets.push(target_id.clone());
            }
        }
    }
    let mut installed_dates: Vec<String> = skills
        .iter()
        .map(|skill| skill.installed_at.clone())
        .collect();
    if let Some(record) = &group.record {
        installed_dates.push(record.installed_at.clone());
    }
    installed_dates.sort();
    let installed_at = installed_dates.last().cloned().unwrap_or_default();
    let total_skills = group.entry.as_ref().and_then(|entry| {
        if !entry.skills.is_empty() {
            Some(entry.skills.len() as u32)
        } else if entry.kind == "skill" {
            Some(1)
        } else {
            None
        }
    });
    let components_update_available = group
        .record
        .as_ref()
        .zip(group.entry.as_ref())
        .map(|(record, entry)| {
            record
                .source_commit
                .as_deref()
                .map(|commit| commit != entry.source.commit)
                .unwrap_or(false)
                || record
                    .source_hash
                    .as_deref()
                    .map(|hash| hash != entry.hash)
                    .unwrap_or(false)
        })
        .unwrap_or(false);
    let update_available = components_update_available
        || skills.iter().any(|skill| skill.update_available);
    let update_risky = group
        .entry
        .as_ref()
        .map(|entry| entry.tier == "community" || entry.license == "unknown")
        .unwrap_or(false);
    let update_requires_content_confirmation = group
        .entry
        .as_ref()
        .map(|entry| requires_content_confirmation(entry.content.as_ref()))
        .unwrap_or(false);
    InstalledPackage {
        id: group.id.clone(),
        name: group
            .entry
            .as_ref()
            .map(|entry| entry.name.clone())
            .or_else(|| group.record.as_ref().map(|record| record.name.clone()))
            .unwrap_or_else(|| group.id.clone()),
        version: group.entry.as_ref().and_then(|entry| entry.version.clone()),
        description: group.entry.as_ref().map(|entry| entry.description.clone()),
        source: package_source(group.entry.as_ref(), &skills),
        skills: skills.clone(),
        total_skills,
        targets,
        status: if skills.iter().any(|skill| skill.status == "drift") {
            "drift".to_string()
        } else {
            "ok".to_string()
        },
        installed_at,
        content: package_content(&skills, group.entry.as_ref()),
        components,
        indexed: group.entry.is_some(),
        update_available,
        components_update_available,
        update_risky,
        update_requires_content_confirmation,
        latest_version: group.entry.as_ref().and_then(|entry| entry.version.clone()),
        latest_commit: group
            .entry
            .as_ref()
            .map(|entry| entry.source.commit.clone()),
    }
}

pub async fn list_installed_packages(
    home: &str,
    entries: &[RegistryEntry],
) -> AppResult<InstalledOverview> {
    let skills = list_installed(home).await?;
    let lock = read_lock(home).await?;
    let mut entry_by_id: HashMap<&str, &RegistryEntry> = HashMap::new();
    let mut entry_by_skill_id: HashMap<&str, &RegistryEntry> = HashMap::new();
    let mut entry_by_repo_path: HashMap<(&str, &str), &RegistryEntry> = HashMap::new();
    for entry in entries {
        entry_by_id.insert(entry.id.as_str(), entry);
        for skill in &entry.skills {
            entry_by_skill_id.insert(skill.id.as_str(), entry);
            entry_by_repo_path.insert((entry.source.repo.as_str(), skill.path.as_str()), entry);
        }
    }

    let mut groups: BTreeMap<String, PackageGroup> = BTreeMap::new();
    let mut local_skills: Vec<InstalledSkill> = Vec::new();
    for skill in &skills {
        if matches!(skill.source, LockSource::Local { .. }) {
            local_skills.push(skill.clone());
            continue;
        }
        let (registry_id, repo, path) = match &skill.source {
            LockSource::Github {
                registry_id,
                repo,
                path,
                ..
            } => (registry_id.clone(), repo.clone(), path.clone()),
            _ => (String::new(), String::new(), String::new()),
        };
        let raw_id = if !registry_id.is_empty() {
            registry_id
        } else if !repo.is_empty() {
            repo.clone()
        } else {
            skill.name.clone()
        };
        let entry = entry_by_id
            .get(raw_id.as_str())
            .copied()
            .or_else(|| entry_by_skill_id.get(raw_id.as_str()).copied())
            .or_else(|| entry_by_repo_path.get(&(repo.as_str(), path.as_str())).copied())
            .cloned();
        let id = entry
            .as_ref()
            .map(|entry| entry.id.clone())
            .unwrap_or(raw_id);
        let group = groups.entry(id.clone()).or_insert_with(|| PackageGroup {
            id,
            ..PackageGroup::default()
        });
        if entry.is_some() {
            group.entry = entry;
        }
        group.skills.push(skill.clone());
    }

    if let Some(packages) = &lock.packages {
        for (key, record) in packages {
            let id = if !record.entry_id.is_empty() {
                record.entry_id.clone()
            } else if !record.id.is_empty() {
                record.id.clone()
            } else {
                key.clone()
            };
            let entry = entry_by_id.get(id.as_str()).copied().cloned();
            let group = groups.entry(id.clone()).or_insert_with(|| PackageGroup {
                id: id.clone(),
                ..PackageGroup::default()
            });
            if entry.is_some() {
                group.entry = entry;
            }
            group.record = Some(record.clone());
        }
    }

    for group in groups.values_mut() {
        let entry = group.entry.clone();
        group.skills = group
            .skills
            .iter()
            .map(|skill| enrich_skill(skill, entry.as_ref(), None))
            .collect();
    }
    let mut enriched_local = Vec::new();
    for skill in local_skills {
        let description = local_skill_description(&skill).await;
        enriched_local.push(enrich_skill(&skill, None, description));
    }
    enriched_local.sort_by(|a, b| cmp_names(&a.name, &b.name));

    let mut packages: Vec<InstalledPackage> = groups.values().map(build_package).collect();
    packages.sort_by(|a, b| cmp_names(&a.name, &b.name));

    let mut seen = HashSet::new();
    for package in &mut packages {
        seen.insert(package.id.clone());
    }
    Ok(InstalledOverview {
        packages,
        local_skills: enriched_local,
    })
}
