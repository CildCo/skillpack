use std::process::Command;

fn normalize_repo(value: &str) -> Option<String> {
    let trimmed = value.trim().trim_end_matches(".git").trim_end_matches('/');
    let candidate = if let Some(rest) = trimmed.strip_prefix("https://github.com/") {
        rest
    } else if let Some(rest) = trimmed.strip_prefix("http://github.com/") {
        rest
    } else if let Some(rest) = trimmed.strip_prefix("git@github.com:") {
        rest
    } else {
        trimmed
    };
    let parts: Vec<&str> = candidate.split('/').filter(|part| !part.is_empty()).collect();
    if parts.len() != 2 {
        return None;
    }
    let valid = |part: &str| {
        !part.is_empty()
            && part
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-'))
    };
    if valid(parts[0]) && valid(parts[1]) {
        Some(format!("{}/{}", parts[0], parts[1]))
    } else {
        None
    }
}

fn git_value(args: &[&str]) -> Option<String> {
    let output = Command::new("git").args(args).output().ok()?;
    if !output.status.success() {
        return None;
    }
    let value = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if value.is_empty() {
        None
    } else {
        Some(value)
    }
}

fn track_git_metadata() {
    let Ok(manifest_dir) = std::env::var("CARGO_MANIFEST_DIR") else {
        return;
    };
    let git_dir = std::path::PathBuf::from(manifest_dir).join("..").join(".git");
    for name in ["config", "HEAD", "packed-refs"] {
        let path = git_dir.join(name);
        if path.exists() {
            println!("cargo:rerun-if-changed={}", path.display());
        }
    }
    if let Some(branch) = git_value(&["symbolic-ref", "--short", "HEAD"]) {
        let path = git_dir.join("refs").join("heads").join(branch.trim());
        if path.exists() {
            println!("cargo:rerun-if-changed={}", path.display());
        }
    }
}

fn main() {
    println!("cargo:rerun-if-env-changed=SKILLPACK_OFFICIAL_REPO");
    println!("cargo:rerun-if-env-changed=SKILLPACK_OFFICIAL_BRANCH");
    println!("cargo:rerun-if-env-changed=GITHUB_REPOSITORY");
    track_git_metadata();

    let repo = std::env::var("SKILLPACK_OFFICIAL_REPO")
        .ok()
        .and_then(|value| normalize_repo(&value))
        .or_else(|| {
            std::env::var("GITHUB_REPOSITORY")
                .ok()
                .and_then(|value| normalize_repo(&value))
        })
        .or_else(|| {
            git_value(&["config", "--get", "remote.origin.url"]).and_then(|value| normalize_repo(&value))
        });
    if let Some(repo) = repo {
        println!("cargo:rustc-env=SKILLPACK_OFFICIAL_REPO={repo}");
    }
    let branch = std::env::var("SKILLPACK_OFFICIAL_BRANCH")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .or_else(|| git_value(&["symbolic-ref", "--short", "HEAD"]));
    if let Some(branch) = branch {
        println!("cargo:rustc-env=SKILLPACK_OFFICIAL_BRANCH={}", branch.trim());
    }
    tauri_build::build()
}
