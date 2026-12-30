import { mkdir, mkdtemp, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { downloadArchive, githubArchiveUrl } from '../core/archive.js';
import { requiresContentConfirmation } from '../core/content/policy.js';
import { checkContent } from '../core/content/scan.js';
import { SkillpackError } from '../core/errors.js';
import { hashSkillDir } from '../core/fs-utils.js';
import { addSkill } from '../core/install.js';
import { relativeToPackage } from '../core/packages.js';
import { registrySourceCacheDir } from '../core/registry.js';
import { verifyFileManifest } from '../core/registry-manifest.js';
import { acquireSkill } from '../core/sources/acquire.js';
import { materializePackage } from '../core/sources/archive.js';
import type {
  AcquireAttempt,
  Transport,
  TransportId,
} from '../core/sources/types.js';
import type {
  ContentProfile,
  InstallResult,
  LockSource,
  RegistryEntry,
  RegistrySkill,
} from '../core/types.js';

export interface RegistryInstallResult {
  entry: RegistryEntry;
  results: InstallResult[];
  content: ContentProfile | null;
  acquiredBy: TransportId;
  attempts: AcquireAttempt[];
  skills: Array<{ skillId: string; name: string; content: ContentProfile }>;
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function envArchivePath(
  entry: RegistryEntry,
): Promise<string | undefined> {
  const dir = process.env.SKILLPACK_REGISTRY_ARCHIVE_DIR;
  if (!dir) return undefined;
  const path = join(
    dir,
    `${entry.source.repo.replace('/', '-')}-${entry.source.commit}.tar.gz`,
  );
  return (await pathExists(path)) ? path : undefined;
}

async function prepareSource(
  home: string,
  entry: RegistryEntry,
  archivePath?: string,
  download: typeof downloadArchive = downloadArchive,
): Promise<string> {
  const cacheDir = registrySourceCacheDir(home, entry.hash);
  if (await pathExists(cacheDir)) {
    const valid =
      entry.files.length > 0
        ? await verifyFileManifest(cacheDir, entry.files).then(
            () => true,
            () => false,
          )
        : (await pathExists(join(cacheDir, 'SKILL.md'))) &&
          (await hashSkillDir(cacheDir)) === entry.hash;
    if (valid) return cacheDir;
    await rm(cacheDir, { recursive: true, force: true });
  }
  await mkdir(join(home, '.skillpack', 'cache', 'sources'), {
    recursive: true,
  });
  const temp = await mkdtemp(join(home, '.skillpack', 'cache', 'extract-'));
  try {
    let resolvedArchive = archivePath;
    const archiveDir = process.env.SKILLPACK_REGISTRY_ARCHIVE_DIR;
    if (!resolvedArchive && archiveDir) {
      const local = join(
        archiveDir,
        `${entry.source.repo.replace('/', '-')}-${entry.source.commit}.tar.gz`,
      );
      if (await pathExists(local)) resolvedArchive = local;
    }
    const archive = resolvedArchive ?? join(temp, 'source.tar.gz');
    if (!resolvedArchive) {
      await download(
        githubArchiveUrl(entry.source.repo, entry.source.commit),
        archive,
        { maxBytes: 500 * 1024 * 1024, timeoutMs: 300_000 },
      );
    }
    const materialized = await materializePackage(archive, temp, entry);
    await rm(cacheDir, { recursive: true, force: true });
    await rename(materialized, cacheDir);
    return cacheDir;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

function missingSkillMessage(
  entry: RegistryEntry,
  skill: RegistrySkill,
): string {
  const relative = relativeToPackage(skill.path, entry.source.path);
  return `skill "${skill.name}" is missing from package "${entry.name}" (expected "${relative}"); refresh the registry index and try again`;
}

function selectedSkills(
  entry: RegistryEntry,
  skillIds?: string[],
): RegistrySkill[] {
  const skills = entry.skills;
  if (!skills) {
    // Legacy entries carry no skills array; the package path is the skill.
    return [
      {
        id: entry.id,
        name: entry.name,
        description: entry.description,
        path: entry.source.path,
        hash: entry.hash,
        files: entry.files,
        content: entry.content,
      },
    ];
  }
  if (!skillIds || skillIds.length === 0) return skills;
  const wanted = new Set(skillIds);
  return skills.filter((skill) => wanted.has(skill.id));
}

export async function installFromRegistry(options: {
  home: string;
  entry: RegistryEntry;
  targetIds: string[];
  skillIds?: string[];
  confirmRisks?: boolean;
  confirmContent?: boolean;
  force?: boolean;
  archivePath?: string;
  download?: typeof downloadArchive;
  transports?: Transport[];
}): Promise<RegistryInstallResult> {
  const { entry } = options;
  if (entry.tier === 'blocked') {
    throw new SkillpackError('blocked registry entry', 'AUDIT');
  }
  if (
    (entry.tier === 'community' || entry.license === 'unknown') &&
    options.confirmRisks !== true
  ) {
    throw new SkillpackError(
      'confirmation required for community or unknown-license entries',
      'CONFLICT',
    );
  }
  if (
    requiresContentConfirmation(entry.content) &&
    options.confirmContent !== true
  ) {
    throw new SkillpackError('content confirmation required', 'CONFLICT');
  }

  const skills = selectedSkills(entry, options.skillIds);
  if (skills.length === 0) {
    throw new SkillpackError(
      entry.skills?.length === 0
        ? 'package has no installable skills; install its components instead'
        : 'no skills selected',
      'CONFIG',
    );
  }

  let sourceDir: string;
  let acquiredBy: TransportId = 'archive';
  let attempts: AcquireAttempt[] = [];
  const localArchive = options.archivePath ?? (await envArchivePath(entry));
  if (localArchive || options.download) {
    sourceDir = await prepareSource(
      options.home,
      entry,
      localArchive,
      options.download,
    );
  } else {
    const acquired = await acquireSkill(
      {
        entry,
        cacheDir: registrySourceCacheDir(options.home, entry.hash),
      },
      options.transports,
    );
    sourceDir = acquired.dir;
    acquiredBy = acquired.transport;
    attempts = acquired.attempts;
  }

  const results: InstallResult[] = [];
  const contents: Array<{
    skillId: string;
    name: string;
    content: ContentProfile;
  }> = [];
  let firstContent: ContentProfile | null = null;

  for (const skill of skills) {
    const skillDir =
      entry.skills && entry.skills.length > 0
        ? join(sourceDir, relativeToPackage(skill.path, entry.source.path))
        : sourceDir;
    if (!(await pathExists(skillDir))) {
      throw new SkillpackError(
        missingSkillMessage(entry, skill),
        'INVALID_SKILL',
      );
    }
    const content = await checkContent(skillDir, {
      skillId: skill.id,
      limit: 5,
    });
    contents.push({ skillId: skill.id, name: skill.name, content });
    if (!firstContent) firstContent = content;
    const source: LockSource = {
      kind: 'github',
      repo: entry.source.repo,
      path: skill.path,
      commit: entry.source.commit,
      registryId: entry.id,
      url: `https://github.com/${entry.source.repo}/tree/${entry.source.commit}/${skill.path}`,
    };
    try {
      const targetResults = await addSkill({
        home: options.home,
        sourcePath: skillDir,
        source,
        targetIds: options.targetIds,
        force: options.force,
        content,
      });
      for (const result of targetResults) {
        results.push({
          ...result,
          skillId: skill.id,
          skillName: skill.name,
        });
      }
    } catch (error) {
      results.push({
        targetId: skill.id,
        ok: false,
        action: 'failed',
        message: (error as Error).message,
        installName: skill.name,
        skillId: skill.id,
        skillName: skill.name,
      });
    }
  }

  return {
    entry,
    results,
    content: entry.content ?? firstContent,
    acquiredBy,
    attempts,
    skills: contents,
  };
}
