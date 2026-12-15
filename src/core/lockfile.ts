import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { SkillpackError } from './errors.js';
import type { LockEntry, LockFile, LockSource } from './types.js';

const LocalSourceSchema = z.object({
  kind: z.literal('local'),
  path: z.string(),
});

const GithubSourceSchema = z.object({
  kind: z.literal('github'),
  repo: z.string(),
  path: z.string(),
  commit: z.string(),
  registryId: z.string(),
  url: z.string(),
});

const SourceSchema = z.union([LocalSourceSchema, GithubSourceSchema]);

const EntrySchema = z.object({
  name: z.string(),
  sourcePath: z.string(),
  source: SourceSchema.optional(),
  hash: z.string(),
  targets: z.array(z.string()),
  installedAt: z.string(),
  installedAs: z.record(z.string(), z.string()).optional(),
  content: z.any().optional(),
  audit: z.any().optional(),
});

const ComponentFileSchema = z.object({
  targetId: z.string(),
  path: z.string(),
  kind: z.enum(['command', 'agent']),
  sourceRelative: z.string().optional(),
});

const PackageSchema = z.object({
  id: z.string(),
  entryId: z.string(),
  name: z.string(),
  runtimePath: z.string(),
  files: z.array(ComponentFileSchema),
  hooks: z
    .object({
      settingsPath: z.string(),
      backupPath: z.string(),
      added: z.record(z.string(), z.array(z.unknown())),
    })
    .optional(),
  installedAt: z.string(),
});

const LockSchema = z.object({
  version: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  skills: z.record(z.string(), EntrySchema),
  packages: z.record(z.string(), PackageSchema).optional(),
});

export function lockPath(home: string): string {
  return join(home, '.skillpack', 'lock.json');
}

function withSource(entry: z.infer<typeof EntrySchema>): LockEntry {
  const source: LockSource =
    entry.source ??
    ({ kind: 'local', path: entry.sourcePath } satisfies LockSource);
  return { ...entry, source } as LockEntry;
}

export async function readLock(home: string): Promise<LockFile> {
  try {
    const raw = await readFile(lockPath(home), 'utf8');
    const parsed = LockSchema.parse(JSON.parse(raw));
    const skills: Record<string, LockEntry> = {};
    for (const [name, entry] of Object.entries(parsed.skills)) {
      skills[name] = withSource(entry);
    }
    return {
      version: 3,
      skills,
      packages: (parsed.packages ?? {}) as LockFile['packages'],
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { version: 3, skills: {}, packages: {} };
    }
    throw new SkillpackError(
      `Invalid lock.json: ${(error as Error).message}`,
      'CONFIG',
    );
  }
}

export async function writeLock(home: string, lock: LockFile): Promise<void> {
  await mkdir(join(home, '.skillpack'), { recursive: true });
  const path = lockPath(home);
  const temp = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(
    temp,
    `${JSON.stringify({ ...lock, version: 3 }, null, 2)}\n`,
  );
  await rename(temp, path);
}
