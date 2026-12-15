import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { SkillpackError } from './errors.js';

const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const ID_RE = /^[a-z0-9-]+$/;

const CompatibilitySchema = z.record(
  z.string(),
  z.enum(['native', 'adapter', 'unknown']),
);

const SourceSchema = z
  .object({
    id: z.string().regex(ID_RE).max(128),
    type: z.enum(['github-repo', 'github-monorepo', 'directory']),
    enabled: z.boolean().default(true),
    repo: z.string().regex(REPO_RE).optional(),
    ref: z.string().min(1).default('main'),
    tier: z.enum(['official', 'verified', 'community']).default('community'),
    include: z.array(z.string()).default(['**/SKILL.md']),
    exclude: z.array(z.string()).default([]),
    minStars: z.number().int().nonnegative().default(500),
    categories: z.array(z.string()).default([]),
    compatibility: CompatibilitySchema.default({}),
    submittedBy: z.string().max(128).optional(),
    url: z.string().url().optional(),
    links: z.string().optional(),
    fetch: z.enum(['archive', 'sparse']).default('archive'),
    maxArchiveBytes: z.number().int().positive().optional(),
  })
  .superRefine((source, ctx) => {
    if (source.type !== 'directory' && !source.repo) {
      ctx.addIssue({
        code: 'custom',
        path: ['repo'],
        message: 'repo is required for repo sources',
      });
    }
    if (source.type === 'directory' && !source.links) {
      ctx.addIssue({
        code: 'custom',
        path: ['links'],
        message: 'links is required for directory sources',
      });
    }
  });

const LinkSchema = z.object({
  repo: z.string().regex(REPO_RE),
  ref: z.string().min(1).default('main'),
  include: z.array(z.string()).default(['**/SKILL.md']),
  tier: z.enum(['official', 'verified', 'community']).default('community'),
  compatibility: CompatibilitySchema.default({}),
});

const SourcesFileSchema = z.object({ sources: z.array(SourceSchema) });
const DirectoryFileSchema = z.object({ links: z.array(LinkSchema) });
const MarketplacesFileSchema = z.object({
  marketplaces: z.array(
    z.object({
      id: z.string().regex(ID_RE).max(64),
      name: z.string().min(1).max(128),
      url: z.string().url(),
      note: z.string().max(512).optional(),
    }),
  ),
});

export type SourceConfig = z.infer<typeof SourceSchema>;
export type DirectoryLink = z.infer<typeof LinkSchema>;
export type MarketplaceConfig = z.infer<
  typeof MarketplacesFileSchema
>['marketplaces'][number];

async function readYaml<T>(path: string): Promise<T> {
  return parseYaml(await readFile(path, 'utf8')) as T;
}

export async function loadRegistrySources(
  registryDir: string,
): Promise<SourceConfig[]> {
  const parsed = SourcesFileSchema.safeParse(
    await readYaml<unknown>(join(registryDir, 'sources.yaml')),
  );
  if (!parsed.success) {
    throw new SkillpackError(
      `Invalid sources.yaml: ${parsed.error.issues[0]?.message ?? 'unknown'}`,
      'CONFIG',
    );
  }
  return parsed.data.sources;
}

export async function loadMarketplaces(
  registryDir: string,
): Promise<MarketplaceConfig[]> {
  const parsed = MarketplacesFileSchema.safeParse(
    await readYaml<unknown>(join(registryDir, 'marketplaces.yaml')).catch(
      () => ({ marketplaces: [] }),
    ),
  );
  if (!parsed.success) {
    throw new SkillpackError(
      `Invalid marketplaces.yaml: ${parsed.error.issues[0]?.message ?? 'unknown'}`,
      'CONFIG',
    );
  }
  return parsed.data.marketplaces;
}

function linkToSource(
  directory: SourceConfig,
  link: DirectoryLink,
): SourceConfig {
  return {
    id: `${directory.id}-${link.repo
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')}`,
    type: 'github-repo',
    enabled: true,
    repo: link.repo,
    ref: link.ref,
    tier: link.tier,
    include: link.include,
    exclude: [],
    minStars: 500,
    categories: [],
    compatibility: link.compatibility,
    submittedBy: directory.submittedBy,
    fetch: 'archive',
  };
}

export async function expandSources(registryDir: string): Promise<{
  sources: SourceConfig[];
  marketplaces: MarketplaceConfig[];
}> {
  const declared = (await loadRegistrySources(registryDir)).filter(
    (source) => source.enabled !== false,
  );
  const expanded: SourceConfig[] = [];
  for (const source of declared) {
    if (source.type !== 'directory') {
      expanded.push(source);
      continue;
    }
    const file = join(registryDir, source.links as string);
    const parsed = DirectoryFileSchema.safeParse(await readYaml<unknown>(file));
    if (!parsed.success) {
      throw new SkillpackError(
        `Invalid directory links: ${parsed.error.issues[0]?.message ?? 'unknown'}`,
        'CONFIG',
      );
    }
    for (const link of parsed.data.links) {
      expanded.push(linkToSource(source, link));
    }
  }
  return {
    sources: expanded,
    marketplaces: await loadMarketplaces(registryDir),
  };
}
