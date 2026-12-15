import { mergeContentProfiles } from './content/aggregate.js';
import { readLock } from './lockfile.js';
import { readManifest } from './manifest.js';
import { listInstalled } from './operations.js';
import type {
  ContentProfile,
  InstalledOverview,
  InstalledPackage,
  InstalledPackageComponents,
  InstalledPackageSource,
  InstalledSkill,
  LockedPackage,
  RegistryEntry,
} from './types.js';

interface PackageGroup {
  id: string;
  entry?: RegistryEntry;
  record?: LockedPackage;
  skills: InstalledSkill[];
}

function packageSource(
  entry: RegistryEntry | undefined,
  skills: InstalledSkill[],
): InstalledPackageSource {
  const github = skills.find((skill) => skill.source.kind === 'github');
  if (github && github.source.kind === 'github') {
    return {
      repo: github.source.repo,
      path: entry?.source.path ?? '',
      commit: github.source.commit,
      url: github.source.url,
    };
  }
  if (entry) {
    return {
      repo: entry.source.repo,
      path: entry.source.path,
      commit: entry.source.commit,
      url: entry.source.url,
    };
  }
  return {};
}

function packageContent(
  skills: InstalledSkill[],
  entry: RegistryEntry | undefined,
): ContentProfile | undefined {
  const profiles: ContentProfile[] = [];
  for (const skill of skills) {
    if (!skill.content) continue;
    const content = skill.content;
    profiles.push({
      ...content,
      findings: content.findings.map((finding) =>
        finding.skillId ? finding : { ...finding, skillId: skill.name },
      ),
    });
  }
  if (profiles.length === 0) return entry?.content;
  return mergeContentProfiles(profiles, undefined, Number.MAX_SAFE_INTEGER);
}

function componentInfo(
  record: LockedPackage | undefined,
): InstalledPackageComponents | undefined {
  if (!record) return undefined;
  const files = record.files ?? [];
  const hooks = Object.keys(record.hooks?.added ?? {});
  const targets = new Set(files.map((file) => file.targetId));
  if (hooks.length > 0) targets.add('claude');
  return {
    commands: files.filter((file) => file.kind === 'command').length,
    agents: files.filter((file) => file.kind === 'agent').length,
    hooks,
    targets: [...targets],
    installedAt: record.installedAt,
  };
}

function enrichSkill(
  skill: InstalledSkill,
  entry: RegistryEntry | undefined,
  localDescription?: string,
): InstalledSkill {
  if (skill.source.kind === 'local') {
    return localDescription
      ? { ...skill, description: localDescription }
      : skill;
  }
  const registrySkill =
    entry?.skills?.find((item) => item.path === skill.source.path) ??
    entry?.skills?.find((item) => item.name === skill.name);
  if (!registrySkill) return skill;
  return {
    ...skill,
    description: registrySkill.description,
    registrySkillId: registrySkill.id,
  };
}

async function localSkillDescription(
  skill: InstalledSkill,
): Promise<string | undefined> {
  try {
    return (await readManifest(skill.sourcePath)).description;
  } catch {
    return undefined;
  }
}

function buildPackage(group: PackageGroup): InstalledPackage {
  const skills = [...group.skills].sort((a, b) => a.name.localeCompare(b.name));
  const components = componentInfo(group.record);
  const targets = new Set<string>();
  for (const skill of skills) {
    for (const targetId of skill.targets) targets.add(targetId);
  }
  for (const targetId of components?.targets ?? []) targets.add(targetId);
  const installedAt = [
    ...skills.map((skill) => skill.installedAt),
    group.record?.installedAt,
  ]
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1);
  const totalSkills = group.entry
    ? group.entry.skills
      ? group.entry.skills.length
      : group.entry.kind === 'skill'
        ? 1
        : undefined
    : undefined;
  return {
    id: group.id,
    name: group.entry?.name ?? group.record?.name ?? group.id,
    version: group.entry?.version,
    description: group.entry?.description,
    source: packageSource(group.entry, skills),
    skills,
    totalSkills,
    targets: [...targets],
    status: skills.some((skill) => skill.status === 'drift') ? 'drift' : 'ok',
    installedAt: installedAt ?? '',
    content: packageContent(skills, group.entry),
    components,
    indexed: Boolean(group.entry),
  };
}

export async function listInstalledPackages(options: {
  home: string;
  entries?: RegistryEntry[];
}): Promise<InstalledOverview> {
  const skills = await listInstalled({ home: options.home });
  const lock = await readLock(options.home);
  const entries = options.entries ?? [];
  const entryById = new Map<string, RegistryEntry>();
  const entryBySkillId = new Map<string, RegistryEntry>();
  const entryByRepoPath = new Map<string, RegistryEntry>();
  for (const entry of entries) {
    entryById.set(entry.id, entry);
    for (const skill of entry.skills ?? []) {
      entryBySkillId.set(skill.id, entry);
      entryByRepoPath.set(`${entry.source.repo}:${skill.path}`, entry);
    }
  }

  const groups = new Map<string, PackageGroup>();
  const groupFor = (
    id: string,
    entry?: RegistryEntry,
    record?: LockedPackage,
  ): PackageGroup => {
    let group = groups.get(id);
    if (!group) {
      group = { id, skills: [] };
      groups.set(id, group);
    }
    if (entry) group.entry = entry;
    if (record) group.record = record;
    return group;
  };

  const localSkills: InstalledSkill[] = [];
  for (const skill of skills) {
    if (skill.source.kind === 'local') {
      localSkills.push(skill);
      continue;
    }
    const rawId = skill.source.registryId || skill.source.repo || skill.name;
    const entry =
      entryById.get(rawId) ??
      entryBySkillId.get(rawId) ??
      entryByRepoPath.get(`${skill.source.repo}:${skill.source.path}`);
    const id = entry?.id ?? rawId;
    groupFor(id, entry).skills.push(skill);
  }

  for (const [key, record] of Object.entries(lock.packages ?? {})) {
    const id = record.entryId || record.id || key;
    groupFor(id, entryById.get(id), record);
  }

  for (const group of groups.values()) {
    group.skills = group.skills.map((skill) => enrichSkill(skill, group.entry));
  }
  for (let index = 0; index < localSkills.length; index += 1) {
    const skill = localSkills[index];
    localSkills[index] = enrichSkill(
      skill,
      undefined,
      await localSkillDescription(skill),
    );
  }

  const packages = [...groups.values()]
    .map(buildPackage)
    .sort((a, b) => a.name.localeCompare(b.name));
  localSkills.sort((a, b) => a.name.localeCompare(b.name));
  return { packages, localSkills };
}
