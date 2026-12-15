import { createHash } from 'node:crypto';
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
} from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

const EXCLUDED = new Set(['.git', 'node_modules', '__pycache__', '.DS_Store']);

export interface WalkEntry {
  path: string;
  relativePath: string;
  isFile: boolean;
}

export async function walkSkillFiles(skillDir: string): Promise<WalkEntry[]> {
  const entries: WalkEntry[] = [];

  async function walk(dir: string): Promise<void> {
    const children = await readdir(dir, { withFileTypes: true });
    for (const child of children) {
      if (EXCLUDED.has(child.name)) continue;
      const full = join(dir, child.name);
      const stat = await lstat(full);
      if (stat.isSymbolicLink()) {
        throw new Error(
          `symbolic link not allowed: ${relative(skillDir, full)}`,
        );
      }
      if (stat.isDirectory()) await walk(full);
      else if (stat.isFile()) {
        entries.push({
          path: full,
          relativePath: relative(skillDir, full),
          isFile: true,
        });
      }
    }
  }

  await walk(skillDir);
  return entries.sort((a, b) =>
    a.relativePath < b.relativePath
      ? -1
      : a.relativePath > b.relativePath
        ? 1
        : 0,
  );
}

export async function hashSkillDir(skillDir: string): Promise<string> {
  const hash = createHash('sha256');
  const files = await walkSkillFiles(skillDir);
  for (const file of files) {
    hash.update(file.relativePath.split(sep).join('/'));
    hash.update('\0');
    hash.update(await readFile(file.path));
    hash.update('\0');
  }
  return hash.digest('hex');
}

export async function copyDirAtomic(
  source: string,
  destination: string,
): Promise<void> {
  const parent = join(destination, '..');
  await mkdir(parent, { recursive: true });
  const temp = `${destination}.tmp-${process.pid}-${Date.now()}`;
  const backup = `${destination}.old-${process.pid}-${Date.now()}`;
  await mkdir(temp, { recursive: true });
  const files = await walkSkillFiles(source);
  for (const file of files) {
    const target = join(temp, file.relativePath);
    await mkdir(join(target, '..'), { recursive: true });
    await copyFile(file.path, target);
  }
  try {
    await rename(destination, backup);
  } catch {
    // destination did not exist
  }
  try {
    await rename(temp, destination);
    await rm(backup, { recursive: true, force: true });
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    try {
      await rename(backup, destination);
    } catch {
      // nothing to restore
    }
    throw error;
  }
}
