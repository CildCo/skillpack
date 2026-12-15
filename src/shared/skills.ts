import type { InstalledSkill } from '../core/types.js';

export type SkillSort = 'name' | 'installed' | 'status';

export interface SkillFilters {
  query?: string;
  target?: string;
  status?: 'ok' | 'drift';
}

const STATUS_ORDER: Record<InstalledSkill['status'], number> = {
  ok: 0,
  drift: 1,
  unmanaged: 2,
};

export function filterInstalledSkills(
  skills: InstalledSkill[],
  filters: SkillFilters,
): InstalledSkill[] {
  const query = filters.query?.trim().toLowerCase() ?? '';
  return skills.filter((skill) => {
    if (filters.target && !skill.targets.includes(filters.target)) return false;
    if (filters.status && skill.status !== filters.status) return false;
    if (!query) return true;
    const source =
      skill.source.kind === 'github'
        ? `${skill.source.repo} ${skill.source.path}`
        : skill.sourcePath;
    return `${skill.name} ${skill.description ?? ''} ${source} ${skill.targets.join(' ')}`
      .toLowerCase()
      .includes(query);
  });
}

export function sortInstalledSkills(
  skills: InstalledSkill[],
  sort: SkillSort,
): InstalledSkill[] {
  const copy = [...skills];
  if (sort === 'installed') {
    return copy.sort((a, b) => b.installedAt.localeCompare(a.installedAt));
  }
  if (sort === 'status') {
    return copy.sort(
      (a, b) =>
        STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
        a.name.localeCompare(b.name),
    );
  }
  return copy.sort((a, b) => a.name.localeCompare(b.name));
}
