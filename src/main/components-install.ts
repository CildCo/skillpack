import { rm } from 'node:fs/promises';
import {
  componentSupport,
  copyComponentFiles,
  copyPackageRuntime,
  installHooks,
  planComponentFiles,
  readHooksManifest,
  removeComponentFiles,
  uninstallHooks,
} from '../core/components.js';
import { readLock, writeLock } from '../core/lockfile.js';
import { withProcessLock } from '../core/process-lock.js';
import { registrySourceCacheDir } from '../core/registry.js';
import { acquireSkill } from '../core/sources/acquire.js';
import type { Transport } from '../core/sources/types.js';
import type { LockedComponentFile, RegistryEntry } from '../core/types.js';

export interface ComponentPreview {
  commands: number;
  agents: number;
  hooks: Array<{ event: string; commands: string[] }>;
  hosts: Record<string, { commands: boolean; agents: boolean; hooks: boolean }>;
}

function mergeFiles(
  previous: LockedComponentFile[] | undefined,
  next: LockedComponentFile[],
): LockedComponentFile[] {
  const map = new Map<string, LockedComponentFile>();
  for (const file of [...(previous ?? []), ...next]) {
    map.set(`${file.targetId}:${file.path}`, file);
  }
  return [...map.values()];
}

async function acquirePackage(
  home: string,
  entry: RegistryEntry,
  transports?: Transport[],
  fetchImpl?: typeof fetch,
): Promise<string> {
  const acquired = await acquireSkill(
    {
      entry,
      cacheDir: registrySourceCacheDir(home, entry.hash),
      fetchImpl,
    },
    transports,
  );
  return acquired.dir;
}

export async function previewPackageComponents(options: {
  home: string;
  entry: RegistryEntry;
  transports?: Transport[];
  fetchImpl?: typeof fetch;
}): Promise<ComponentPreview> {
  const hosts: ComponentPreview['hosts'] = {};
  for (const targetId of [
    'claude',
    'codex',
    'opencode',
    'gemini',
    'grok',
    'pi',
  ]) {
    hosts[targetId] = componentSupport(targetId);
  }
  return {
    commands: options.entry.components?.commands ?? 0,
    agents: options.entry.components?.agents ?? 0,
    hooks: options.entry.hookPreview ?? [],
    hosts,
  };
}

export interface InstallComponentsResult {
  files: LockedComponentFile[];
  unsupported: Array<{ targetId: string; kinds: string[] }>;
  hooks: {
    events: string[];
    settingsPath: string;
    backupPath: string;
    runtimePath: string;
  } | null;
  warnings: string[];
}

interface InstallComponentsOptions {
  home: string;
  entry: RegistryEntry;
  targetIds: string[];
  includeHooks: boolean;
  transports?: Transport[];
  fetchImpl?: typeof fetch;
}

export async function installPackageComponents(
  options: InstallComponentsOptions,
): Promise<InstallComponentsResult> {
  const packageDir = await acquirePackage(
    options.home,
    options.entry,
    options.transports,
    options.fetchImpl,
  );
  return withProcessLock(options.home, () =>
    applyPackageComponents(options, packageDir),
  );
}

async function applyPackageComponents(
  options: InstallComponentsOptions,
  packageDir: string,
): Promise<InstallComponentsResult> {
  const runtimePath = await copyPackageRuntime({
    home: options.home,
    packageId: options.entry.id,
    packageDir,
  });

  const files: LockedComponentFile[] = [];
  const unsupported: Array<{ targetId: string; kinds: string[] }> = [];
  for (const targetId of options.targetIds) {
    const support = componentSupport(targetId);
    if (!support.commands && !support.agents) {
      unsupported.push({ targetId, kinds: ['commands', 'agents'] });
      continue;
    }
    const plan = await planComponentFiles({
      home: options.home,
      packageId: options.entry.id,
      packageDir,
      entry: options.entry,
      targetId,
    });
    await copyComponentFiles({
      packageDir,
      targetId,
      files: plan.files,
    });
    files.push(...plan.files);
    if (plan.unsupported.length > 0) {
      unsupported.push({ targetId, kinds: plan.unsupported });
    }
  }

  const warnings: string[] = [];
  let hookRecord: InstallComponentsResult['hooks'] = null;
  if (options.includeHooks) {
    if (!options.targetIds.includes('claude')) {
      warnings.push('hooks can only be installed for Claude Code');
    } else {
      const manifest = await readHooksManifest(packageDir);
      if (!manifest) {
        warnings.push('this package has no hooks/hooks.json');
      } else {
        const installed = await installHooks({
          home: options.home,
          packageDir,
          runtimePath,
          manifest,
        });
        hookRecord = {
          events: Object.keys(installed.added),
          settingsPath: installed.settingsPath,
          backupPath: installed.backupPath,
          runtimePath,
        };
        const lock = await readLock(options.home);
        lock.packages = lock.packages ?? {};
        const previous = lock.packages[options.entry.id];
        if (previous?.hooks) {
          await uninstallHooks({
            settingsPath: previous.hooks.settingsPath,
            added: previous.hooks.added,
          });
        }
        lock.packages[options.entry.id] = {
          id: options.entry.id,
          entryId: options.entry.id,
          name: options.entry.name,
          runtimePath,
          files: mergeFiles(previous?.files, files),
          hooks: {
            settingsPath: installed.settingsPath,
            backupPath: installed.backupPath,
            added: installed.added,
          },
          installedAt: new Date().toISOString(),
        };
        await writeLock(options.home, lock);
        return {
          files,
          unsupported,
          hooks: hookRecord,
          warnings,
        };
      }
    }
  }

  const lock = await readLock(options.home);
  lock.packages = lock.packages ?? {};
  const previous = lock.packages[options.entry.id];
  lock.packages[options.entry.id] = {
    id: options.entry.id,
    entryId: options.entry.id,
    name: options.entry.name,
    runtimePath,
    files: mergeFiles(previous?.files, files),
    hooks: previous?.hooks,
    installedAt: new Date().toISOString(),
  };
  await writeLock(options.home, lock);

  return { files, unsupported, hooks: hookRecord, warnings };
}

export async function removePackageComponents(options: {
  home: string;
  packageId: string;
}): Promise<{ removed: number }> {
  return withProcessLock(options.home, () =>
    removePackageComponentsUnlocked(options),
  );
}

async function removePackageComponentsUnlocked(options: {
  home: string;
  packageId: string;
}): Promise<{ removed: number }> {
  const lock = await readLock(options.home);
  const record = lock.packages?.[options.packageId];
  if (!record) return { removed: 0 };
  await removeComponentFiles(record.files);
  if (record.hooks) {
    await uninstallHooks({
      settingsPath: record.hooks.settingsPath,
      added: record.hooks.added as Record<string, unknown[]>,
    });
  }
  await rm(record.runtimePath, { recursive: true, force: true });
  delete lock.packages?.[options.packageId];
  await writeLock(options.home, lock);
  return { removed: record.files.length };
}

export async function componentStatus(options: {
  home: string;
  packageId: string;
}): Promise<{
  installed: boolean;
  commands: number;
  agents: number;
  hooks: string[];
  runtimePath: string | null;
}> {
  const lock = await readLock(options.home);
  const record = lock.packages?.[options.packageId];
  if (!record) {
    return {
      installed: false,
      commands: 0,
      agents: 0,
      hooks: [],
      runtimePath: null,
    };
  }
  return {
    installed: true,
    commands: record.files.filter((file) => file.kind === 'command').length,
    agents: record.files.filter((file) => file.kind === 'agent').length,
    hooks: Object.keys(record.hooks?.added ?? {}),
    runtimePath: record.runtimePath,
  };
}
