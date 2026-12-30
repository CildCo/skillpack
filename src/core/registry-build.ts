import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { extractRepoArchive } from './archive.js';
import { checkContent } from './content/scan.js';
import { hashSkillDir, walkSkillFiles } from './fs-utils.js';
import { validateSkillDir } from './manifest.js';
import { buildPackageEntries, type RepoSkillInput } from './package-build.js';
import { missingPackageSkillFiles } from './packages.js';
import type { RegistryFetcher } from './registry-fetcher.js';
import { buildFileManifest } from './registry-manifest.js';
import { expandSources, type SourceConfig } from './registry-source.js';
import type {
  IndexMeta,
  RegistryEntry,
  RegistryIndex,
  RegistryTier,
  SkillManifest,
} from './types.js';

interface SubmissionConfig {
  id: string;
  source: { repo: string; path: string; ref: string };
  license?: string;
  categories?: string[];
  submittedBy?: string;
  compatibility?: Record<string, 'native' | 'adapter' | 'unknown'>;
}

export interface BuildReport {
  generatedAt: string;
  entryCount: number;
  skipped: string[];
  dropped: Array<{ id: string; name: string; path: string }>;
  failures: Array<{ repo: string; message: string }>;
}

export interface BuildResult {
  index: RegistryIndex;
  meta: IndexMeta;
  report: BuildReport;
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 200);
}

function stripHtml(value: string): string {
  return value.replace(/<[^>]*>/g, '').trim();
}

function inferCategories(
  name: string,
  description: string,
  path: string,
): string[] {
  const text = `${name} ${description} ${path}`.toLowerCase();
  const categories: string[] = [];
  if (/(design|frontend|ui|css|react|canvas|art)/.test(text)) {
    categories.push('design');
  }
  if (/(test|debug|review|plan|workflow|git|skill)/.test(text)) {
    categories.push('workflow');
  }
  if (/(pdf|docx|pptx|xlsx|document|office)/.test(text)) {
    categories.push('documents');
  }
  if (/(mcp|api|server|sdk)/.test(text)) {
    categories.push('mcp');
  }
  if (/(security|audit|inject|threat)/.test(text)) {
    categories.push('security');
  }
  return categories;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

function matchesPattern(path: string, pattern: string): boolean {
  const normalized = path.replace(/\\/g, '/');
  const normalizedPattern = pattern.replace(/\\/g, '/').replace(/^\.\//, '');
  const source = normalizedPattern
    .split(/(\*\*\/|\/\*\*|\*\*|\*)/)
    .map((part) => {
      if (part === '**/') return '(?:.*/)?';
      if (part === '/**') return '(?:/.*)?';
      if (part === '**') return '.*';
      if (part === '*') return '[^/]*';
      return escapeRegExp(part);
    })
    .join('');
  return new RegExp(`^${source}$`).test(normalized);
}

function matchesInclude(path: string, include: string[]): boolean {
  if (include.length === 0) return true;
  return include.some((pattern) => matchesPattern(path, pattern));
}

function matchesExclude(path: string, exclude: string[]): boolean {
  return exclude.some((pattern) => matchesPattern(path, pattern));
}

function sourceTier(sourceTier: SourceConfig['tier']): RegistryTier {
  return sourceTier === 'official' ? 'official' : 'community';
}

async function readYaml<T>(path: string): Promise<T> {
  return parseYaml(await readFile(path, 'utf8')) as T;
}

function submissionToSource(submission: SubmissionConfig): SourceConfig {
  return {
    id: submission.id,
    type: 'github-repo',
    enabled: true,
    repo: submission.source.repo,
    ref: submission.source.ref,
    tier: 'community',
    include: [`${submission.source.path}/SKILL.md`],
    exclude: [],
    minStars: 500,
    categories: submission.categories ?? [],
    submittedBy: submission.submittedBy,
    compatibility: submission.compatibility ?? {},
    fetch: 'archive',
  };
}

export async function buildRegistry(options: {
  registryDir: string;
  fetcher: RegistryFetcher;
  now?: () => Date;
  indexUrl?: string;
}): Promise<BuildResult> {
  const now = options.now ?? (() => new Date());
  const { sources: declaredSources, marketplaces } = await expandSources(
    options.registryDir,
  );
  const blockedYaml = await readYaml<{
    blocked?: Array<{ id: string; reason?: string }>;
  }>(join(options.registryDir, 'blocked.yaml'));
  const blocked = new Set((blockedYaml.blocked ?? []).map((item) => item.id));
  const verifiedYaml = await readYaml<{
    verified?: Array<string | { id: string; agents?: string[] }>;
  }>(join(options.registryDir, 'verified.yaml')).catch(() => ({
    verified: [],
  }));
  const verified = new Map<string, string[]>();
  for (const item of verifiedYaml.verified ?? []) {
    if (typeof item === 'string') verified.set(item, []);
    else verified.set(item.id, item.agents ?? []);
  }
  const submissionsDir = join(options.registryDir, 'submissions');
  const submissionFiles = await readdir(submissionsDir).catch(
    () => [] as string[],
  );
  const submissions: SubmissionConfig[] = [];
  for (const file of submissionFiles.filter((name) => /\.ya?ml$/.test(name))) {
    submissions.push(
      await readYaml<SubmissionConfig>(join(submissionsDir, file)),
    );
  }
  const sources = [...declaredSources, ...submissions.map(submissionToSource)];
  const entries = new Map<string, RegistryEntry>();
  const failures: BuildReport['failures'] = [];
  const skipped: string[] = [];
  const dropped: BuildReport['dropped'] = [];
  const tempRoot = join(process.cwd(), 'tmp');
  await mkdir(tempRoot, { recursive: true });

  for (const source of sources) {
    const repo = source.repo;
    if (!repo) continue;
    let commit = '';
    let archive = '';
    try {
      commit = await options.fetcher.resolveCommit(repo, source.ref);
      const meta = await options.fetcher.repoMeta(repo);
      if (meta.stars < source.minStars) {
        skipped.push(`${repo} (${meta.stars} stars < ${source.minStars})`);
        continue;
      }
      archive =
        source.fetch === 'sparse' && options.fetcher.fetchSparseArchive
          ? await options.fetcher.fetchSparseArchive(repo, source.ref, commit)
          : await options.fetcher.fetchArchive(repo, commit);
      const extractDir = await mkdtemp(join(tempRoot, 'registry-extract-'));
      try {
        await extractRepoArchive(archive, extractDir);
        const files = await walkSkillFiles(extractDir);
        const manifests = files.filter((file) =>
          file.relativePath.replace(/\\/g, '/').endsWith('/SKILL.md'),
        );
        const repoSkills: RepoSkillInput[] = [];
        for (const manifestFile of manifests) {
          const skillDir = join(extractDir, manifestFile.relativePath, '..');
          const repoPath = relative(extractDir, skillDir).replace(/\\/g, '/');
          const skillPath = repoPath.split('/').slice(1).join('/');
          const manifestPath = `${skillPath}/SKILL.md`;
          if (!matchesInclude(manifestPath, source.include)) continue;
          if (
            matchesExclude(skillPath, source.exclude) ||
            matchesExclude(manifestPath, source.exclude)
          ) {
            continue;
          }
          let manifest: SkillManifest;
          try {
            manifest = await validateSkillDir(skillDir);
          } catch (error) {
            failures.push({
              repo: `${source.repo}/${skillPath}`,
              message: (error as Error).message,
            });
            continue;
          }
          const id = slug(`${source.repo}-${skillPath}`);
          const content = await checkContent(skillDir, {
            skillId: id,
            limit: 5,
          });
          if (blocked.has(id) || blocked.has(`${source.repo}/${skillPath}`)) {
            skipped.push(`${source.repo}/${skillPath}`);
            continue;
          }
          const evidence = verified.get(id);
          const tier: RegistryTier = sourceTier(source.tier);
          const compatibility: RegistryEntry['compatibility'] = {};
          for (const [agent, support] of Object.entries(
            source.compatibility ?? {},
          )) {
            compatibility[agent] = {
              support,
              tested: evidence?.includes(agent) ?? false,
            };
          }
          const readme = await readFile(join(skillDir, 'SKILL.md'), 'utf8');
          repoSkills.push({
            id,
            name: manifest.name,
            description: manifest.description,
            path: skillPath,
            hash: await hashSkillDir(skillDir),
            files: await buildFileManifest(skillDir),
            content,
            tier,
            categories: [
              ...new Set([
                ...(source.categories ?? []),
                ...inferCategories(
                  manifest.name,
                  manifest.description,
                  skillPath,
                ),
              ]),
            ],
            compatibility,
            readmeExcerpt: stripHtml(readme).slice(0, 2048),
          });
        }
        const firstRelative = files[0]?.relativePath.replace(/\\/g, '/') ?? '';
        const rootName = firstRelative.split('/')[0] ?? '';
        const repoFiles = files
          .map((file) => file.relativePath.replace(/\\/g, '/'))
          .filter((path) => path.includes('/'))
          .map((path) => path.split('/').slice(1).join('/'));
        const packageEntries = await buildPackageEntries({
          root: join(extractDir, rootName),
          repo,
          commit,
          ref: source.ref,
          files: repoFiles,
          meta: {
            stars: meta.stars,
            lastCommit: meta.pushedAt,
            license: meta.license || 'unknown',
            sourceId: source.id,
            submittedBy: source.submittedBy,
            tier: sourceTier(source.tier),
            compatibility: {},
            categories: source.categories,
          },
          skills: repoSkills,
          onDrop: (item) => dropped.push(item),
        });
        for (const entry of packageEntries) {
          if (matchesExclude(entry.source.path, source.exclude)) continue;
          const missing = missingPackageSkillFiles(entry);
          if (missing.length > 0) {
            const preview = missing.slice(0, 5).join(', ');
            const remainder =
              missing.length > 5 ? ` (+${missing.length - 5} more)` : '';
            failures.push({
              repo: `${repo}/${entry.source.path || entry.id}`,
              message: `package file manifest is missing skill files: ${preview}${remainder}`,
            });
            continue;
          }
          entries.set(entry.id, entry);
        }
      } finally {
        await rm(extractDir, { recursive: true, force: true });
      }
    } catch (error) {
      failures.push({ repo, message: (error as Error).message });
    }
  }

  const finalEntries = [...entries.values()].sort((a, b) =>
    a.id.localeCompare(b.id),
  );
  const index: RegistryIndex = {
    schemaVersion: 4,
    generatedAt: now().toISOString(),
    registryUrl: options.indexUrl ?? '',
    entries: finalEntries,
  };
  const tierCounts: Record<RegistryTier, number> = {
    official: 0,
    verified: 0,
    community: 0,
    blocked: 0,
  };
  const sourceCounts = new Map<
    string,
    { id: string; type: string; count: number; url?: string }
  >();
  for (const market of marketplaces) {
    sourceCounts.set(market.id, {
      id: market.id,
      type: 'marketplace',
      count: 0,
      url: market.url,
    });
  }
  for (const entry of finalEntries) {
    tierCounts[entry.tier] += 1;
    const id = entry.sourceId ?? 'unknown';
    const current = sourceCounts.get(id) ?? { id, type: 'repo', count: 0 };
    current.count += 1;
    sourceCounts.set(id, current);
  }
  const indexHash = createHash('sha256')
    .update(JSON.stringify(index))
    .digest('hex');
  const meta: IndexMeta = {
    schemaVersion: 1,
    generatedAt: index.generatedAt,
    entryCount: index.entries.length,
    tierCounts,
    sources: [...sourceCounts.values()].sort((a, b) =>
      a.id.localeCompare(b.id),
    ),
    indexHash,
    indexUrl: index.registryUrl,
  };
  return {
    index,
    meta,
    report: {
      generatedAt: index.generatedAt,
      entryCount: index.entries.length,
      skipped,
      dropped,
      failures,
    },
  };
}
