import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { SkillpackError } from './errors.js';
import type { SkillpackConfig } from './types.js';

const ConfigSchema = z.object({
  version: z.literal(1).default(1),
  language: z.enum(['en', 'zh-CN']).default('en'),
  theme: z.enum(['system', 'light', 'dark']).default('system'),
  content: z
    .object({
      failOn: z.enum(['none', 'review']).default('none'),
      trusted: z.record(z.string(), z.string()).optional(),
    })
    .default({ failOn: 'none' }),
  audit: z
    .object({
      failOn: z.enum(['none', 'high', 'medium', 'low']).default('none'),
    })
    .optional(),
  targets: z
    .record(
      z.string(),
      z.object({
        name: z.string().optional(),
        skillsDir: z.string().optional(),
        enabled: z.boolean().default(true),
      }),
    )
    .default({}),
  registry: z
    .object({
      url: z.string().url().nullable().optional(),
      repoUrl: z.string().url().nullable().optional(),
      metaUrl: z.string().url().nullable().optional(),
      updateCheck: z.enum(['daily', 'weekly', 'off']).default('daily'),
    })
    .default({ updateCheck: 'daily' }),
});

function normalizeConfig(config: SkillpackConfig): SkillpackConfig {
  if (
    config.audit &&
    config.audit.failOn !== 'none' &&
    config.content.failOn === 'none'
  ) {
    config.content = { ...config.content, failOn: 'review' };
  }
  return config;
}

export function configPath(home: string): string {
  return join(home, '.skillpack', 'config.json');
}

export async function loadConfig(home: string): Promise<SkillpackConfig> {
  const path = configPath(home);
  try {
    const raw = await readFile(path, 'utf8');
    return normalizeConfig(ConfigSchema.parse(JSON.parse(raw)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return ConfigSchema.parse({});
    }
    throw new SkillpackError(
      `Invalid config.json: ${(error as Error).message}`,
      'CONFIG',
    );
  }
}

export async function saveConfig(
  home: string,
  input: Partial<SkillpackConfig>,
): Promise<void> {
  const existing = await loadConfig(home);
  const merged = normalizeConfig(
    ConfigSchema.parse({
      ...existing,
      ...input,
      content: { ...existing.content, ...(input.content ?? {}) },
      targets: { ...existing.targets, ...(input.targets ?? {}) },
      registry: { ...existing.registry, ...(input.registry ?? {}) },
    }),
  );
  const { audit: _legacy, ...output } = merged;
  await mkdir(join(home, '.skillpack'), { recursive: true });
  await writeFile(configPath(home), `${JSON.stringify(output, null, 2)}\n`);
}

export async function resetConfig(home: string): Promise<SkillpackConfig> {
  const config = ConfigSchema.parse({});
  await mkdir(join(home, '.skillpack'), { recursive: true });
  await writeFile(configPath(home), `${JSON.stringify(config, null, 2)}\n`);
  return config;
}

export function parseConfig(raw: unknown): SkillpackConfig {
  return normalizeConfig(ConfigSchema.parse(raw));
}

export async function writeConfig(
  home: string,
  input: SkillpackConfig,
): Promise<SkillpackConfig> {
  const validated = ConfigSchema.parse(input);
  await mkdir(join(home, '.skillpack'), { recursive: true });
  const path = configPath(home);
  const temp = `${path}.tmp-${process.pid}`;
  try {
    await writeFile(temp, `${JSON.stringify(validated, null, 2)}\n`);
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
  return validated;
}

export interface TargetPathDiff {
  added: string[];
  changed: string[];
  removed: string[];
}

function targetPath(value: { skillsDir?: string }): string {
  return value.skillsDir ?? '(default)';
}

export function diffTargetPaths(
  current: SkillpackConfig,
  next: SkillpackConfig,
): TargetPathDiff {
  const ids = new Set([
    ...Object.keys(current.targets),
    ...Object.keys(next.targets),
  ]);
  const diff: TargetPathDiff = { added: [], changed: [], removed: [] };
  for (const id of ids) {
    const before = current.targets[id];
    const after = next.targets[id];
    if (!before && after) {
      diff.added.push(`${id}: ${targetPath(after)}`);
    } else if (before && !after) {
      diff.removed.push(`${id}: ${targetPath(before)}`);
    } else if (
      before &&
      after &&
      (before.skillsDir ?? null) !== (after.skillsDir ?? null)
    ) {
      diff.changed.push(`${id}: ${targetPath(before)} → ${targetPath(after)}`);
    }
  }
  return {
    added: diff.added.sort(),
    changed: diff.changed.sort(),
    removed: diff.removed.sort(),
  };
}
