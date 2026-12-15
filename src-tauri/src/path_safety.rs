use std::path::{Component, Path, PathBuf};

pub fn safe_child_path(root: &str, relative_path: &str) -> Option<String> {
    if relative_path.is_empty() || relative_path.contains('\0') {
        return None;
    }
    if relative_path.starts_with('/')
        || relative_path.starts_with('\\')
        || relative_path.as_bytes().get(1) == Some(&b':')
        || (relative_path.len() >= 2
            && relative_path.as_bytes()[0].is_ascii_alphabetic()
            && relative_path.as_bytes()[1] == b':')
        || relative_path.starts_with("//")
        || relative_path.starts_with("\\\\")
    {
        return None;
    }
    let path = Path::new(relative_path);
    if path.is_absolute() {
        return None;
    }
    for segment in relative_path.split(['/', '\\']) {
        if segment == ".." {
            return None;
        }
    }
    let root_path = Path::new(root);
    let target = root_path.join(path);
    if !target.starts_with(root_path) {
        return None;
    }
    Some(target.to_string_lossy().to_string())
}

pub fn is_safe_relative_path(path: &str) -> bool {
    if path.is_empty() || path.starts_with('/') || path.starts_with('\\') {
        return false;
    }
    if path.len() >= 2 && path.as_bytes()[1] == b':' {
        return false;
    }
    path.split(['/', '\\'])
        .all(|part| !part.is_empty() && part != "." && part != "..")
}

pub fn lexical_resolve(base: &Path, relative: &str) -> Option<PathBuf> {
    let mut result = base.to_path_buf();
    for component in Path::new(relative).components() {
        match component {
            Component::Normal(part) => result.push(part),
            Component::CurDir => {}
            Component::ParentDir => {
                if !result.pop() {
                    return None;
                }
            }
            Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    Some(result)
}
