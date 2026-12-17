import { createHash } from 'node:crypto';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { loadConfig } from './config.js';
import { SkillpackError } from './errors.js';
import { readLock, writeLock } from './lockfile.js';
import { hashSkillDir, validateSkillDir } from './manifest.js';
import { withProcessLock } from './process-lock.js';
import { materialize, resolveInstallName } from './targets/register.js';
import { allTargets, resolveSkillsDir } from './targets.js';
import type {
  InstallOptions,
  InstallResult,
  LockSource,
  SkillSource,
} from './types.js';

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function previousInstallName(
  existing: NonNullable<Awaited<ReturnType<typeof readLock>>['skills'][string]>,
  targetId: string,
): string | undefined {
  const recorded = existing.installedAs?.[targetId];
  if (recorded) return recorded;
  const recordedPath = existing.installedPaths?.[targetId];
  if (!recordedPath) return undefined;
  const name = recordedPath
    .replace(/\\/g, '/')
    .split('/')
    .filter(Boolean)
    .pop();
  return name || undefined;
}

export async function inspectSkill(sourcePath: string): Promise<SkillSource> {
  const manifest = await validateSkillDir(sourcePath);
  return {
    path: sourcePath,
    name: manifest.name,
    description: manifest.description,
    hash: await hashSkillDir(sourcePath),
  };
}

export async function addSkill(
  options: InstallOptions,
): Promise<InstallResult[]> {
  return withProcessLock(options.home, () => addSkillUnlocked(options));
}

async function addSkillUnlocked(
  options: InstallOptions,
): Promise<InstallResult[]> {
  const config = await loadConfig(options.home);
  const skill = await inspectSkill(options.sourcePath);
  const lock = await readLock(options.home);
  const identityOf = (
    source: LockSource | undefined,
    sourcePath: string,
  ): string =>
    source?.kind === 'github' ? `${source.repo}/${source.path}` : sourcePath;
  const identity = identityOf(options.source, options.sourcePath);
  let lockKey = skill.name;
  const sameName = lock.skills[skill.name];
  if (
    sameName &&
    sameName.hash !== skill.hash &&
    identityOf(sameName.source, sameName.sourcePath) !== identity
  ) {
    const suffix = createHash('sha256')
      .update(identity)
      .digest('hex')
      .slice(0, 8);
    lockKey = `${skill.name}--${suffix}`;
  }
  const existing = lock.skills[lockKey];
  if (existing && existing.hash !== skill.hash && !options.force) {
    throw new SkillpackError(
      `skill ${skill.name} changed; use --force to replace it`,
      'CONFLICT',
    );
  }

  const results: InstallResult[] = [];
  const successfulTargets: string[] = [];
  const installedAs: Record<string, string> = {};
  const targets = allTargets(config);
  const replacing = existing !== undefined && existing.hash !== skill.hash;
  const effectiveTargets = replacing
    ? [...new Set([...(existing?.targets ?? []), ...options.targetIds])]
    : options.targetIds;

  for (const targetId of effectiveTargets) {
    const target = targets.find((item) => item.id === targetId);
    if (!target) {
      results.push({
        targetId,
        ok: false,
        action: 'failed',
        message: 'unknown target',
      });
      continue;
    }
    const skillsDir = await resolveSkillsDir(target, options.home, config);
    if (target.protectedNames?.includes(skill.name)) {
      results.push({
        targetId,
        ok: false,
        action: 'failed',
        message: 'protected target name',
      });
      continue;
    }
    let installName: string;
    let renamed: boolean;
    const previous =
      options.force && existing
        ? previousInstallName(existing, targetId)
        : undefined;
    if (previous) {
      installName = previous;
      renamed = previous !== skill.name;
    } else {
      ({ installName, renamed } = await resolveInstallName(
        skillsDir,
        skill.name,
        skill.hash,
        identity,
      ));
    }
    const destination = join(skillsDir, installName);
    const alreadyInstalled =
      existing?.hash === skill.hash && existing.targets.includes(targetId);
    if (alreadyInstalled && !options.force) {
      results.push({
        targetId,
        ok: true,
        action: 'skipped',
        message: 'already installed with the same hash',
        installName,
        renamed,
      });
      continue;
    }
    if (options.dryRun) {
      results.push({
        targetId,
        ok: true,
        action: 'skipped',
        message: `would install to ${destination}`,
        installName,
        renamed,
      });
      continue;
    }
    try {
      if (!options.force && (await pathExists(destination))) {
        results.push({
          targetId,
          ok: true,
          action: 'skipped',
          message: 'destination exists',
          installName,
          renamed,
        });
        continue;
      }
      await materialize(
        options.sourcePath,
        destination,
        options.link ? 'symlink' : 'copy',
      );
      results.push({
        targetId,
        ok: true,
        action: 'installed',
        message: destination,
        installName,
        renamed,
      });
      successfulTargets.push(targetId);
      installedAs[targetId] = installName;
    } catch (error) {
      results.push({
        targetId,
        ok: false,
        action: 'failed',
        message: (error as Error).message,
      });
    }
  }

  if (!options.dryRun && successfulTargets.length > 0) {
    lock.skills[lockKey] = {
      name: skill.name,
      sourcePath: options.sourcePath,
      source: options.source ?? {
        kind: 'local',
        path: options.sourcePath,
      },
      hash: skill.hash,
      targets: replacing
        ? successfulTargets
        : [...new Set([...(existing?.targets ?? []), ...successfulTargets])],
      installedAt: new Date().toISOString(),
      installedAs: replacing
        ? installedAs
        : {
            ...(existing?.installedAs ?? {}),
            ...installedAs,
          },
      content: options.content ?? existing?.content,
    };
    await writeLock(options.home, lock);
  }

  return results;
}
