pub fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

pub fn now_millis() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0)
}

pub fn random_suffix() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

pub fn home_dir() -> String {
    if let Ok(profile) = std::env::var("USERPROFILE") {
        if !profile.is_empty() {
            return profile;
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        if !home.is_empty() {
            return home;
        }
    }
    ".".to_string()
}

pub fn real_home_dir() -> String {
    home_dir()
}

pub fn skillpack_home() -> String {
    std::env::var("SKILLPACK_HOME")
        .ok()
        .filter(|value| !value.is_empty())
        .unwrap_or_else(home_dir)
}

pub fn join_path(base: &str, parts: &[&str]) -> String {
    let mut path = std::path::PathBuf::from(base);
    for part in parts {
        path.push(part);
    }
    path.to_string_lossy().to_string()
}

pub fn normalize_slashes(value: &str) -> String {
    value.replace('\\', "/")
}

pub fn relative_path(root: &std::path::Path, path: &std::path::Path) -> String {
    match path.strip_prefix(root) {
        Ok(rel) => normalize_slashes(&rel.to_string_lossy()),
        Err(_) => normalize_slashes(&path.to_string_lossy()),
    }
}

pub fn cmp_names(a: &str, b: &str) -> std::cmp::Ordering {
    a.to_lowercase()
        .cmp(&b.to_lowercase())
        .then_with(|| a.cmp(b))
}
