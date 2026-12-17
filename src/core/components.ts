import {
  copyFile,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { copyDirAtomic } from './fs-utils.js';
import type { LockedComponentFile, RegistryEntry } from './types.js';

type Layout = 'namespace' | 'flat';

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  const temp = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`);
  try {
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

interface TargetComponents {
  base: string;
  commands?: { dir: string; layout: Layout };
  agents?: { dir: string; layout: Layout };
}

export const TARGET_COMPONENTS: Record<string, TargetComponents> = {
  claude: {
    base: '.claude',
    commands: { dir: 'commands', layout: 'namespace' },
    agents: { dir: 'agents', layout: 'flat' },
  },
  codex: {
    base: '.codex',
    commands: { dir: 'prompts', layout: 'flat' },
  },
  opencode: {
    base: '.config/opencode',
    commands: { dir: 'command', layout: 'flat' },
    agents: { dir: 'agent', layout: 'flat' },
  },
};

export function componentSupport(targetId: string): {
  commands: boolean;
  agents: boolean;
  hooks: boolean;
} {
  const support = TARGET_COMPONENTS[targetId];
  return {
    commands: Boolean(support?.commands),
    agents: Boolean(support?.agents),
    hooks: targetId === 'claude',
  };
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

async function listFiles(root: string, sub: string): Promise<string[]> {
  const result: string[] = [];
  async function walk(dir: string, prefix: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(
      () => null,
    );
    if (!entries) return;
    for (const entry of entries) {
      const full = join(dir, entry.name);
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(full, relativePath);
      else if (entry.isFile()) result.push(relativePath);
    }
  }
  await walk(join(root, sub), '');
  return result.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function destinationName(
  layout: Layout,
  packageSlug: string,
  relativePath: string,
): string {
  if (layout === 'namespace') {
    return `${packageSlug}/${relativePath}`;
  }
  const flat = relativePath.split('/').join('__');
  return `${packageSlug}__${flat}`;
}

export async function planComponentFiles(options: {
  home: string;
  packageId: string;
  packageDir: string;
  entry: RegistryEntry;
  targetId: string;
}): Promise<{ files: LockedComponentFile[]; unsupported: string[] }> {
  const support = TARGET_COMPONENTS[options.targetId];
  const files: LockedComponentFile[] = [];
  const unsupported: string[] = [];
  if (!support) {
    return { files, unsupported: ['commands', 'agents'] };
  }
  const packageSlug = slug(options.packageId);
  const plans: Array<{
    kind: 'command' | 'agent';
    sourceDir: string;
    config?: { dir: string; layout: Layout };
  }> = [
    { kind: 'command', sourceDir: 'commands', config: support.commands },
    { kind: 'agent', sourceDir: 'agents', config: support.agents },
  ];
  for (const plan of plans) {
    if (!plan.config) {
      unsupported.push(plan.kind === 'command' ? 'commands' : 'agents');
      continue;
    }
    const entries = await listFiles(options.packageDir, plan.sourceDir);
    for (const relativePath of entries) {
      files.push({
        targetId: options.targetId,
        kind: plan.kind,
        sourceRelative: relativePath,
        path: join(
          options.home,
          support.base,
          plan.config.dir,
          destinationName(plan.config.layout, packageSlug, relativePath),
        ),
      });
    }
  }
  return { files, unsupported };
}

export async function copyComponentFiles(options: {
  packageDir: string;
  targetId: string;
  files: LockedComponentFile[];
}): Promise<void> {
  const support = TARGET_COMPONENTS[options.targetId];
  if (!support) return;
  for (const file of options.files) {
    const sourceDir = file.kind === 'command' ? 'commands' : 'agents';
    if (!file.sourceRelative) continue;
    const source = join(options.packageDir, sourceDir, file.sourceRelative);
    await mkdir(dirname(file.path), { recursive: true });
    await copyFile(source, file.path);
  }
}

export async function removeComponentFiles(
  files: LockedComponentFile[],
): Promise<void> {
  for (const file of files) {
    await rm(file.path, { force: true });
  }
}

export async function copyPackageRuntime(options: {
  home: string;
  packageId: string;
  packageDir: string;
}): Promise<string> {
  const destination = join(
    options.home,
    '.skillpack',
    'packages',
    slug(options.packageId),
  );
  await rm(destination, { recursive: true, force: true });
  await copyDirAtomic(options.packageDir, destination);
  return destination;
}

interface HookMatcher {
  matcher?: string;
  hooks?: Array<Record<string, unknown>>;
}

export interface HooksManifest {
  hooks: Record<string, HookMatcher[]>;
}

export function hookPreview(
  manifest: HooksManifest | null,
): Array<{ event: string; commands: string[] }> {
  if (!manifest) return [];
  return Object.entries(manifest.hooks).map(([event, matchers]) => ({
    event,
    commands: matchers.flatMap((matcher) =>
      (matcher.hooks ?? [])
        .map((hook) => hook.command)
        .filter((command): command is string => typeof command === 'string'),
    ),
  }));
}

export async function readHooksManifest(
  packageDir: string,
): Promise<HooksManifest | null> {
  try {
    const raw = await readFile(join(packageDir, 'hooks', 'hooks.json'), 'utf8');
    const parsed = JSON.parse(raw) as HooksManifest;
    if (!parsed || typeof parsed !== 'object' || !parsed.hooks) return null;
    return parsed;
  } catch {
    return null;
  }
}

function rewriteRoot(value: unknown, runtimePath: string): unknown {
  if (typeof value === 'string') {
    // The manifest uses this literal placeholder; it is not an interpolation.
    const placeholder = ['$', '{CLAUDE_PLUGIN_ROOT}'].join('');
    return value.split(placeholder).join(runtimePath.replace(/\\/g, '/'));
  }
  if (Array.isArray(value))
    return value.map((item) => rewriteRoot(item, runtimePath));
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(
      value as Record<string, unknown>,
    )) {
      result[key] = rewriteRoot(item, runtimePath);
    }
    return result;
  }
  return value;
}

export async function installHooks(options: {
  home: string;
  packageDir: string;
  runtimePath: string;
  manifest: HooksManifest;
}): Promise<{
  settingsPath: string;
  backupPath: string;
  added: Record<string, unknown[]>;
}> {
  const settingsPath = join(options.home, '.claude', 'settings.json');
  let settings: Record<string, unknown> = {};
  try {
    settings = JSON.parse(await readFile(settingsPath, 'utf8')) as Record<
      string,
      unknown
    >;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new Error(
        `cannot read Claude settings.json: ${(error as Error).message}`,
      );
    }
  }
  const hooks = (settings.hooks as Record<string, unknown[]> | undefined) ?? {};
  const added: Record<string, unknown[]> = {};
  for (const [event, matchers] of Object.entries(options.manifest.hooks)) {
    const list = (hooks[event] as unknown[]) ?? [];
    const appended = matchers.map(
      (matcher) => rewriteRoot(matcher, options.runtimePath) as unknown,
    );
    hooks[event] = [...list, ...appended];
    added[event] = appended;
  }
  settings.hooks = hooks;
  await mkdir(dirname(settingsPath), { recursive: true });
  const backupPath = `${settingsPath}.skillpack-${Date.now()}.bak`;
  try {
    await copyFile(settingsPath, backupPath);
  } catch {
    await writeFile(backupPath, '{}\n');
  }
  await writeJsonAtomic(settingsPath, settings);
  return { settingsPath, backupPath, added };
}

function deepEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export async function uninstallHooks(options: {
  settingsPath: string;
  added: Record<string, unknown[]>;
}): Promise<void> {
  let settings: Record<string, unknown>;
  try {
    settings = JSON.parse(
      await readFile(options.settingsPath, 'utf8'),
    ) as Record<string, unknown>;
  } catch {
    return;
  }
  const hooks = settings.hooks as Record<string, unknown[]> | undefined;
  if (!hooks) return;
  for (const [event, added] of Object.entries(options.added)) {
    const current = hooks[event] ?? [];
    const remaining = current.filter(
      (item) => !added.some((candidate) => deepEqual(candidate, item)),
    );
    if (remaining.length === 0) delete hooks[event];
    else hooks[event] = remaining;
  }
  settings.hooks = hooks;
  await writeJsonAtomic(options.settingsPath, settings);
}

export async function runtimeExists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}
