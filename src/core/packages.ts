import type { RegistryComponentCount, RegistryEntry } from './types.js';

const MANIFEST_RE =
  /(^|\/)(\.claude-plugin|\.codex-plugin|\.cursor-plugin)\/plugin\.json$/;
const COMPONENT_PREFIXES = ['skills/', 'commands/', 'agents/', 'hooks/'];

export function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\/+/, '');
}

export function manifestDirOf(filePath: string): string | null {
  const path = normalizePath(filePath);
  if (!MANIFEST_RE.test(path)) return null;
  return path.replace(MANIFEST_RE, '');
}

export function findManifestDirs(paths: string[]): string[] {
  const dirs = new Set<string>();
  for (const path of paths) {
    const dir = manifestDirOf(path);
    if (dir !== null) dirs.add(dir);
  }
  return [...dirs].sort((a, b) => a.length - b.length);
}

export function nearestPackageDir(
  skillDir: string,
  manifestDirs: string[],
): string | null {
  const path = normalizePath(skillDir);
  let best: string | null = null;
  for (const dir of manifestDirs) {
    if (dir === '' || path === dir || path.startsWith(`${dir}/`)) {
      if (best === null || dir.length > best.length) best = dir;
    }
  }
  return best;
}

export function countComponents(
  packageDir: string,
  paths: string[],
  manifestDirs: string[],
): RegistryComponentCount {
  const prefix = packageDir ? `${packageDir}/` : '';
  const counts: RegistryComponentCount = {
    commands: 0,
    agents: 0,
    hooks: 0,
  };
  for (const path of paths) {
    const normalized = normalizePath(path);
    if (!normalized.startsWith(prefix)) continue;
    if (nearestPackageDir(normalized, manifestDirs) !== packageDir) continue;
    const relativePath = normalized.slice(prefix.length);
    if (relativePath.startsWith('commands/')) counts.commands += 1;
    else if (relativePath.startsWith('agents/')) counts.agents += 1;
    else if (relativePath.startsWith('hooks/')) counts.hooks += 1;
  }
  return counts;
}

export function packageFilePaths(
  packageDir: string,
  paths: string[],
  manifestDirs: string[],
  skillDirs: string[] = [],
): string[] {
  const prefix = packageDir ? `${packageDir}/` : '';
  const normalizedSkillDirs = skillDirs.map(normalizePath);
  return paths.map(normalizePath).filter((path) => {
    if (!path.startsWith(prefix)) return false;
    if (nearestPackageDir(path, manifestDirs) !== packageDir) return false;
    const relativePath = path.slice(prefix.length);
    if (MANIFEST_RE.test(relativePath)) return true;
    if (/^readme(\.md)?$/i.test(relativePath)) return true;
    if (
      normalizedSkillDirs.some(
        (skillDir) =>
          skillDir === packageDir ||
          path === skillDir ||
          path.startsWith(`${skillDir}/`),
      )
    ) {
      return true;
    }
    return COMPONENT_PREFIXES.some((part) => relativePath.startsWith(part));
  });
}

export function missingPackageSkillFiles(
  entry: Pick<RegistryEntry, 'source' | 'files' | 'skills'>,
): string[] {
  const present = new Set(entry.files.map((file) => normalizePath(file.path)));
  const missing = new Set<string>();
  for (const skill of entry.skills ?? []) {
    const relative = normalizePath(
      relativeToPackage(skill.path, entry.source.path),
    );
    const files = skill.files.length > 0 ? skill.files : [{ path: 'SKILL.md' }];
    for (const file of files) {
      const filePath = normalizePath(file.path);
      const required = relative ? `${relative}/${filePath}` : filePath;
      if (!present.has(required)) missing.add(required);
    }
  }
  return [...missing];
}

export function relativeToPackage(
  filePath: string,
  packageDir: string,
): string {
  const path = normalizePath(filePath);
  if (!packageDir) return path;
  if (path === packageDir) return '';
  return path.startsWith(`${packageDir}/`)
    ? path.slice(packageDir.length + 1)
    : path;
}
