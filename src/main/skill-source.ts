import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { loadConfig } from '../core/config.js';
import { readLock } from '../core/lockfile.js';
import { safeChildPath } from '../core/path-safety.js';
import { allTargets, resolveSkillsDir } from '../core/targets.js';

async function hasSkillFile(dir: string): Promise<boolean> {
  try {
    return (await stat(join(dir, 'SKILL.md'))).isFile();
  } catch {
    return false;
  }
}

export async function resolveSkillSource(
  home: string,
  name: string,
): Promise<{ dir: string; kind: 'source' | 'installed' } | null> {
  const lock = await readLock(home);
  const entry = lock.skills[name];
  if (!entry) return null;
  if (await hasSkillFile(entry.sourcePath)) {
    return { dir: entry.sourcePath, kind: 'source' };
  }
  const config = await loadConfig(home);
  const targets = allTargets(config);
  for (const targetId of entry.targets) {
    const target = targets.find((item) => item.id === targetId);
    if (!target) continue;
    const dir = join(await resolveSkillsDir(target, home, config), name);
    if (await hasSkillFile(dir)) {
      return { dir, kind: 'installed' };
    }
  }
  return null;
}

export async function openSkillSource(
  home: string,
  name: string,
  openPath: (dir: string) => Promise<string>,
): Promise<void> {
  const resolved = await resolveSkillSource(home, name);
  if (!resolved) {
    throw new Error('source unavailable; refresh the store or reinstall');
  }
  const info = await stat(resolved.dir).catch(() => null);
  if (!info?.isDirectory()) {
    throw new Error('source is not a directory');
  }
  const error = await openPath(resolved.dir);
  if (error) throw new Error(error);
}

export async function resolveRevealTarget(
  home: string,
  name: string,
  file: string,
): Promise<string> {
  const source = await resolveSkillSource(home, name);
  if (!source) {
    throw new Error('source unavailable; refresh the store or reinstall');
  }
  const candidate = safeChildPath(source.dir, file);
  if (!candidate) {
    throw new Error('file path is outside the skill directory');
  }
  let realRoot: string;
  let realTarget: string;
  try {
    [realRoot, realTarget] = await Promise.all([
      realpath(source.dir),
      realpath(candidate),
    ]);
  } catch {
    throw new Error('file not found');
  }
  const rel = relative(realRoot, realTarget);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error('file path is outside the skill directory');
  }
  const info = await stat(realTarget).catch(() => null);
  if (!info?.isFile()) {
    throw new Error('file not found');
  }
  return realTarget;
}
