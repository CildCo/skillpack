import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  readHooksManifest,
  hookPreview as summarizeHooks,
} from './components.js';
import { mergeContentProfiles, summarizeContent } from './content/aggregate.js';
import { scanPaths } from './content/scan.js';
import {
  countComponents,
  findManifestDirs,
  nearestPackageDir,
  packageFilePaths,
  relativeToPackage,
} from './packages.js';
import {
  buildFileManifestFromPaths,
  hashFileSet,
} from './registry-manifest.js';
import type {
  ContentProfile,
  RegistryEntry,
  RegistrySkill,
  RegistryTier,
} from './types.js';

const TIER_RANK: Record<RegistryTier, number> = {
  verified: 0,
  official: 1,
  community: 2,
  blocked: 3,
};

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 200);
}

interface ManifestInfo {
  dir: string;
  name?: string;
  description?: string;
  version?: string;
  license?: string;
}

async function readManifest(root: string, dir: string): Promise<ManifestInfo> {
  const info: ManifestInfo = { dir };
  for (const kind of ['.claude-plugin', '.codex-plugin', '.cursor-plugin']) {
    try {
      const raw = await readFile(join(root, dir, kind, 'plugin.json'), 'utf8');
      const json = JSON.parse(raw) as Record<string, unknown>;
      if (typeof json.name === 'string') info.name = json.name;
      if (typeof json.description === 'string') {
        info.description = json.description;
      }
      if (typeof json.version === 'string') info.version = json.version;
      if (typeof json.license === 'string') info.license = json.license;
      break;
    } catch {
      // try the other manifest flavour
    }
  }
  return info;
}

export interface RepoMeta {
  stars: number;
  lastCommit: string;
  license: string;
  sourceId?: string;
  submittedBy?: string;
  tier: RegistryTier;
  compatibility: RegistryEntry['compatibility'];
  categories?: string[];
}

export interface RepoSkillInput {
  id: string;
  name: string;
  description: string;
  path: string;
  hash: string;
  files: RegistrySkill['files'];
  content: ContentProfile;
  tier: RegistryTier;
  categories: string[];
  compatibility: RegistryEntry['compatibility'];
  readmeExcerpt: string;
}

export async function buildPackageEntries(options: {
  root: string;
  repo: string;
  commit: string;
  ref: string;
  files: string[];
  meta: RepoMeta;
  skills: RepoSkillInput[];
  onDrop?: (dropped: { id: string; name: string; path: string }) => void;
}): Promise<RegistryEntry[]> {
  const { root, repo, commit, ref, files, meta } = options;
  const manifestDirs = findManifestDirs(files);
  const manifests = new Map<string, ManifestInfo>();
  for (const dir of manifestDirs) {
    manifests.set(dir, await readManifest(root, dir));
  }

  const grouped = new Map<string, RepoSkillInput[]>();
  const loose: RepoSkillInput[] = [];
  for (const skill of options.skills) {
    const dir = nearestPackageDir(skill.path, manifestDirs);
    if (dir === null) loose.push(skill);
    else {
      const list = grouped.get(dir) ?? [];
      list.push(skill);
      grouped.set(dir, list);
    }
  }

  const entries: RegistryEntry[] = [];
  const source = (path: string) => ({
    repo,
    path,
    ref,
    commit,
    url: `https://github.com/${repo}/tree/${commit}${path ? `/${path}` : ''}`,
    archiveUrl: `https://codeload.github.com/${repo}/tar.gz/${commit}`,
  });

  for (const dir of manifestDirs) {
    const skills = grouped.get(dir) ?? [];
    const manifest = manifests.get(dir) as ManifestInfo;
    const name =
      manifest.name ||
      (dir ? dir.split('/').pop() : repo.split('/')[1]) ||
      repo;
    const id = slug(`${repo}-package-${dir || 'root'}`);
    const components = countComponents(dir, files, manifestDirs);
    if (
      skills.length === 0 &&
      components.commands + components.agents + components.hooks === 0
    ) {
      options.onDrop?.({ id, name, path: dir });
      continue;
    }
    const selected = packageFilePaths(
      dir,
      files,
      manifestDirs,
      skills.map((skill) => skill.path),
    );
    const rootDir = dir ? join(root, dir) : root;
    const skillPaths = skills.map((skill) =>
      relativeToPackage(skill.path, dir),
    );
    const extras = selected
      .map((path) => (dir ? path.slice(dir.length + 1) : path))
      .filter(
        (path) =>
          !skillPaths.some(
            (skillPath) =>
              skillPath === '' ||
              path === skillPath ||
              path.startsWith(`${skillPath}/`),
          ),
      );
    const extrasContent = await scanPaths(rootDir, extras, {
      includeHooks: true,
      limit: 10,
    });
    const packageContent = mergeContentProfiles(
      skills.map((skill) => skill.content),
      extrasContent,
      10,
    );
    const manifestFiles = await buildFileManifestFromPaths(
      rootDir,
      selected.map((path) => (dir ? path.slice(dir.length + 1) : path)),
    );
    const hash = await hashFileSet(rootDir, manifestFiles);
    const first = skills[0];
    const hookSummary = summarizeHooks(await readHooksManifest(rootDir));
    const compatibility: RegistryEntry['compatibility'] = {};
    for (const [id, info] of Object.entries(meta.compatibility)) {
      compatibility[id] = info;
    }
    for (const skill of skills) {
      for (const [id, info] of Object.entries(skill.compatibility)) {
        compatibility[id] = info;
      }
    }
    const tier =
      skills.length === 0
        ? packageContent.summary.review > 0
          ? 'community'
          : meta.tier
        : skills.reduce<RegistryTier>(
            (best, skill) =>
              TIER_RANK[skill.tier] < TIER_RANK[best] ? skill.tier : best,
            skills[0].tier,
          );
    entries.push({
      id,
      name,
      description:
        manifest.description ||
        first?.description ||
        `${repo.split('/')[1]} package`,
      source: source(dir),
      license: manifest.license || meta.license || 'unknown',
      stars: meta.stars,
      lastCommit: meta.lastCommit,
      categories: [
        ...new Set([
          ...(meta.categories ?? []),
          ...skills.flatMap((skill) => skill.categories),
        ]),
      ],
      compatibility,
      content: packageContent,
      hash,
      readmeExcerpt: (manifest.description || first?.readmeExcerpt || '').slice(
        0,
        2048,
      ),
      tier,
      kind: 'package',
      hosts: Object.keys(compatibility),
      files: manifestFiles,
      version: manifest.version,
      components,
      hookPreview: hookSummary,
      skills: skills.map((skill) => ({
        id: skill.id,
        name: skill.name,
        description: skill.description,
        path: skill.path,
        hash: skill.hash,
        files: skill.files,
        content: summarizeContent(skill.content),
      })),
      sourceId: meta.sourceId,
      submittedBy: meta.submittedBy,
    });
  }

  for (const skill of loose) {
    entries.push({
      id: skill.id,
      name: skill.name,
      description: skill.description,
      source: source(skill.path),
      license: meta.license,
      stars: meta.stars,
      lastCommit: meta.lastCommit,
      categories: [
        ...new Set([...(meta.categories ?? []), ...skill.categories]),
      ],
      compatibility: skill.compatibility,
      content: skill.content,
      hash: skill.hash,
      readmeExcerpt: skill.readmeExcerpt,
      tier: skill.tier,
      kind: 'skill',
      hosts: Object.keys(meta.compatibility),
      files: skill.files,
      components: { commands: 0, agents: 0, hooks: 0 },
      skills: [
        {
          id: skill.id,
          name: skill.name,
          description: skill.description,
          path: skill.path,
          hash: skill.hash,
          files: skill.files,
          content: summarizeContent(skill.content),
        },
      ],
      sourceId: meta.sourceId,
      submittedBy: meta.submittedBy,
    });
  }

  return entries;
}
