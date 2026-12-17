import { constants, type Dirent } from 'node:fs';
import { access, readdir } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { SkillpackError } from './errors.js';
import { KNOWN_TARGETS, resolveSkillsDir } from './targets.js';
import type {
  DiscoveryResult,
  SkillpackConfig,
  TargetCandidate,
} from './types.js';

const SKIP = new Set([
  'node_modules',
  '.git',
  '.svn',
  '.hg',
  'dist',
  'out',
  'build',
  'target',
  'coverage',
  '.cache',
  '.npm',
  '.pnpm-store',
  'appdata',
  '.skillpack',
]);

const SUFFIXES: Array<{ agentId: string; segments: string[] }> = [
  { agentId: 'claude', segments: ['.claude', 'skills'] },
  { agentId: 'codex', segments: ['.codex', 'skills'] },
  { agentId: 'opencode', segments: ['.config', 'opencode', 'skills'] },
];

function pathKey(value: string): string {
  const normalized = value.replace(/\\/g, '/');
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function isWritable(path: string): Promise<boolean> {
  try {
    await access(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function knownAgent(path: string): string | null {
  const normalized = pathKey(path);
  for (const suffix of SUFFIXES) {
    const tail = suffix.segments.join('/').toLowerCase();
    if (normalized === tail || normalized.endsWith(`/${tail}`)) {
      return suffix.agentId;
    }
  }
  return null;
}

async function countSkills(
  dir: string,
  protectedNames: string[] = [],
  deadline = Number.POSITIVE_INFINITY,
  now: () => number = Date.now,
): Promise<{ count: number; aborted: boolean }> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    let count = 0;
    for (const entry of entries) {
      if (now() > deadline) return { count, aborted: true };
      if (
        entry.isDirectory() &&
        !entry.isSymbolicLink() &&
        !protectedNames.includes(entry.name) &&
        (await exists(join(dir, entry.name, 'SKILL.md')))
      ) {
        count += 1;
      }
    }
    return { count, aborted: false };
  } catch {
    return { count: 0, aborted: false };
  }
}

export async function discoverSkillDirs(options: {
  home: string;
  roots: string[];
  config: SkillpackConfig;
  maxDepth?: number;
  maxDirs?: number;
  timeoutMs?: number;
  now?: () => number;
}): Promise<DiscoveryResult> {
  if (options.roots.some((root) => !isAbsolute(root))) {
    throw new SkillpackError('scan roots must be absolute', 'CONFIG');
  }
  const roots = [...new Set(options.roots.map((root) => resolve(root)))];

  const configured = new Set<string>();
  for (const target of KNOWN_TARGETS) {
    configured.add(
      pathKey(await resolveSkillsDir(target, options.home, options.config)),
    );
  }
  for (const [id, target] of Object.entries(options.config.targets)) {
    if (target.skillsDir && !KNOWN_TARGETS.some((known) => known.id === id)) {
      configured.add(pathKey(target.skillsDir));
    }
  }
  const knownNames = new Map(
    KNOWN_TARGETS.map((target) => [target.id, target]),
  );

  const maxDepth = options.maxDepth ?? 4;
  const maxDirs = options.maxDirs ?? 8000;
  const timeoutMs = options.timeoutMs ?? 5000;
  const now = options.now ?? Date.now;
  const started = now();
  const deadline = started + timeoutMs;
  const visited = new Set<string>();
  const candidates = new Map<string, TargetCandidate>();
  const queue = roots.map((dir) => ({ dir, depth: 0 }));
  let scanned = 0;
  let truncated = false;

  while (queue.length > 0) {
    if (scanned >= maxDirs || now() - started > timeoutMs) {
      truncated = true;
      break;
    }
    const current = queue.shift();
    if (!current) break;
    const key = pathKey(current.dir);
    if (visited.has(key)) continue;
    visited.add(key);
    scanned += 1;

    let entries: Dirent[];
    try {
      entries = await readdir(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    const childDirs = entries.filter(
      (entry) => entry.isDirectory() && !entry.isSymbolicLink(),
    );
    const agentId = knownAgent(current.dir);
    const definition = agentId ? knownNames.get(agentId) : undefined;
    const counted = await countSkills(
      current.dir,
      definition?.protectedNames,
      deadline,
      now,
    );
    if (counted.aborted) {
      truncated = true;
      break;
    }
    const count = counted.count;
    const isKnownDefault = definition
      ? pathKey(current.dir) ===
        pathKey(definition.defaultSkillsDir(options.home))
      : false;
    const name = basename(current.dir).toLowerCase();
    const source: TargetCandidate['source'] | null = agentId
      ? 'known-path'
      : name === 'skills' && count > 0
        ? 'skills-dir'
        : count > 0
          ? 'skill-md-parent'
          : null;

    if (source) {
      candidates.set(key, {
        path: current.dir,
        suggestedAgentId: agentId,
        suggestedLabel: definition?.name ?? basename(current.dir),
        skillCount: count,
        writable: await isWritable(current.dir),
        configured: configured.has(key),
        isKnownDefault,
        source,
      });
    }

    if (source === 'known-path' || source === 'skills-dir') continue;
    if (current.depth >= maxDepth) continue;
    for (const entry of childDirs) {
      if (SKIP.has(entry.name.toLowerCase())) continue;
      queue.push({
        dir: join(current.dir, entry.name),
        depth: current.depth + 1,
      });
    }
  }

  return {
    candidates: [...candidates.values()].sort(
      (a, b) =>
        Number(b.isKnownDefault) - Number(a.isKnownDefault) ||
        b.skillCount - a.skillCount ||
        a.path.localeCompare(b.path),
    ),
    scannedRoots: roots,
    truncated,
  };
}
