import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { loadConfig } from './config.js';
import { SkillpackError } from './errors.js';
import { addSkill, inspectSkill } from './install.js';
import { readLock, writeLock } from './lockfile.js';
import { hashSkillDir } from './manifest.js';
import { withProcessLock } from './process-lock.js';
import { allTargets, resolveSkillsDir } from './targets.js';
import type { InstalledSkill } from './types.js';

export async function listInstalled(options: {
  home: string;
}): Promise<InstalledSkill[]> {
  const config = await loadConfig(options.home);
  const lock = await readLock(options.home);
  const targets = allTargets(config);
  const results: InstalledSkill[] = [];

  for (const [name, entry] of Object.entries(lock.skills)) {
    let status: InstalledSkill['status'] = 'ok';
    const installedTargets: string[] = [];
    for (const targetId of entry.targets) {
      const target = targets.find((item) => item.id === targetId);
      if (!target) continue;
      const skillsDir = await resolveSkillsDir(target, options.home, config);
      const dir = join(skillsDir, entry.installedAs?.[targetId] ?? name);
      try {
        await readdir(dir);
        const hash = await hashSkillDir(dir);
        if (hash !== entry.hash) status = 'drift';
      } catch {
        status = 'drift';
      }
      installedTargets.push(targetId);
    }
    if (installedTargets.length === 0) continue;
    results.push({
      name,
      sourcePath: entry.sourcePath,
      source: entry.source,
      hash: entry.hash,
      targets: installedTargets,
      installedAt: entry.installedAt,
      status,
      content: entry.content,
      audit: entry.audit,
    });
  }

  return results.sort((a, b) => a.name.localeCompare(b.name));
}

interface RemoveSkillOptions {
  home: string;
  name: string;
  targetIds: string[];
  yes?: boolean;
}

export async function removeSkill(options: RemoveSkillOptions): Promise<void> {
  return withProcessLock(options.home, () => removeSkillUnlocked(options));
}

async function removeSkillUnlocked(options: RemoveSkillOptions): Promise<void> {
  if (!options.yes) {
    throw new SkillpackError(
      'remove requires --yes or an explicit confirmation',
      'CONFLICT',
    );
  }
  const config = await loadConfig(options.home);
  const lock = await readLock(options.home);
  const entry = lock.skills[options.name];
  if (!entry) {
    throw new SkillpackError(
      `skill not installed: ${options.name}`,
      'INVALID_SKILL',
    );
  }
  const targets = allTargets(config);
  for (const targetId of options.targetIds) {
    const target = targets.find((item) => item.id === targetId);
    if (!target) continue;
    const installName = entry.installedAs?.[targetId] ?? options.name;
    if (target.protectedNames?.includes(installName)) continue;
    const skillsDir = await resolveSkillsDir(target, options.home, config);
    await rm(join(skillsDir, installName), {
      recursive: true,
      force: true,
    });
    if (entry.installedAs) delete entry.installedAs[targetId];
    entry.targets = entry.targets.filter((id) => id !== targetId);
  }
  if (entry.targets.length === 0) delete lock.skills[options.name];
  await writeLock(options.home, lock);
}

export interface SyncResult {
  name: string;
  targetId: string;
  ok: boolean;
  message: string;
  drift: boolean;
}

export async function syncSkills(options: {
  home: string;
  targetIds?: string[];
  skills?: Array<{ name: string; targetIds: string[] }>;
  check?: boolean;
}): Promise<SyncResult[]> {
  const config = await loadConfig(options.home);
  const lock = await readLock(options.home);
  const targets = allTargets(config);
  const results: SyncResult[] = [];
  const requested = options.skills
    ? new Map(options.skills.map((item) => [item.name, item.targetIds]))
    : null;
  const legacyTargets = options.targetIds ?? [];

  for (const [name, entry] of Object.entries(lock.skills)) {
    if (requested && !requested.has(name)) continue;
    const requestedTargets = requested
      ? (requested.get(name) ?? [])
      : legacyTargets;
    if (!options.check) {
      let sourceChanged = false;
      try {
        const source = await inspectSkill(entry.sourcePath);
        sourceChanged = source.hash !== entry.hash;
      } catch {
        sourceChanged = false;
      }
      if (sourceChanged) {
        const drifted = new Map<string, boolean>();
        for (const targetId of entry.targets) {
          const target = targets.find((item) => item.id === targetId);
          if (!target) {
            drifted.set(targetId, false);
            continue;
          }
          const skillsDir = await resolveSkillsDir(
            target,
            options.home,
            config,
          );
          const dir = join(skillsDir, entry.installedAs?.[targetId] ?? name);
          let upToDate = false;
          try {
            upToDate = (await hashSkillDir(dir)) === entry.hash;
          } catch {
            upToDate = false;
          }
          drifted.set(targetId, !upToDate);
        }
        try {
          const installResults = await addSkill({
            home: options.home,
            sourcePath: entry.sourcePath,
            source: entry.source,
            targetIds: entry.targets,
            force: true,
          });
          for (const result of installResults) {
            results.push({
              name,
              targetId: result.targetId,
              ok: result.ok,
              message: result.message,
              drift: drifted.get(result.targetId) ?? false,
            });
          }
        } catch (error) {
          for (const targetId of entry.targets) {
            results.push({
              name,
              targetId,
              ok: false,
              message: (error as Error).message,
              drift: drifted.get(targetId) ?? false,
            });
          }
        }
        continue;
      }
    }
    for (const targetId of requestedTargets) {
      if (!entry.targets.includes(targetId)) continue;
      const target = targets.find((item) => item.id === targetId);
      if (!target) continue;
      const skillsDir = await resolveSkillsDir(target, options.home, config);
      const dir = join(skillsDir, entry.installedAs?.[targetId] ?? name);
      let upToDate = false;
      try {
        upToDate = (await hashSkillDir(dir)) === entry.hash;
      } catch {
        upToDate = false;
      }
      if (options.check) {
        results.push({
          name,
          targetId,
          ok: upToDate,
          message: upToDate ? 'up to date' : 'needs sync',
          drift: !upToDate,
        });
        continue;
      }
      try {
        const installResults = await addSkill({
          home: options.home,
          sourcePath: entry.sourcePath,
          source: entry.source,
          targetIds: [targetId],
          force: true,
        });
        for (const result of installResults) {
          results.push({
            name,
            targetId: result.targetId,
            ok: result.ok,
            message: result.message,
            drift: !upToDate,
          });
        }
      } catch (error) {
        const remote = entry.source.kind === 'github';
        results.push({
          name,
          targetId,
          ok: false,
          message: remote
            ? `source cache missing or unreadable; refresh the registry and retry (${(error as Error).message})`
            : (error as Error).message,
          drift: !upToDate,
        });
      }
    }
  }

  if (requested) {
    for (const [name, targetIds] of requested) {
      if (lock.skills[name]) continue;
      for (const targetId of targetIds) {
        results.push({
          name,
          targetId,
          ok: false,
          message: 'skill not installed',
          drift: false,
        });
      }
    }
  }

  return results;
}
