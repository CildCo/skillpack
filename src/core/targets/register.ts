import { createHash } from 'node:crypto';
import { access, mkdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { copyDirAtomic, hashSkillDir } from '../fs-utils.js';

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export async function resolveInstallName(
  skillsDir: string,
  skillName: string,
  hash: string,
  sourceKey: string,
  replace = false,
): Promise<{ installName: string; renamed: boolean }> {
  if (replace) {
    return { installName: skillName, renamed: false };
  }
  const destination = join(skillsDir, skillName);
  if (!(await exists(destination))) {
    return { installName: skillName, renamed: false };
  }
  const existingHash = await hashSkillDir(destination).catch(() => null);
  if (existingHash === hash) {
    return { installName: skillName, renamed: false };
  }
  const suffix = createHash('sha256')
    .update(sourceKey)
    .digest('hex')
    .slice(0, 8);
  return { installName: `${skillName}--${suffix}`, renamed: true };
}

export async function materialize(
  sourceDir: string,
  destination: string,
  mode: 'copy' | 'symlink',
): Promise<'copy' | 'symlink'> {
  await mkdir(join(destination, '..'), { recursive: true });
  if (mode === 'symlink') {
    try {
      await symlink(sourceDir, destination, 'junction');
      return 'symlink';
    } catch {
      // fall through to copy
    }
  }
  await copyDirAtomic(sourceDir, destination);
  return 'copy';
}
