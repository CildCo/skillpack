import type {
  InstalledOverview,
  InstalledPackage,
  InstalledSkill,
} from '../core/types.js';
import {
  filterInstalledSkills,
  type SkillFilters,
  type SkillSort,
  sortInstalledSkills,
} from './skills.js';

export type InstalledSort = SkillSort;

export interface InstalledFilters extends SkillFilters {
  translations?: {
    entries?: Record<string, string>;
    skills?: Record<string, string>;
  };
}

const STATUS_ORDER: Record<InstalledPackage['status'], number> = {
  ok: 0,
  drift: 1,
};

function matchesPackage(
  pkg: InstalledPackage,
  filters: InstalledFilters,
): boolean {
  if (filters.target && !pkg.targets.includes(filters.target)) return false;
  if (filters.status && pkg.status !== filters.status) return false;
  const query = filters.query?.trim().toLowerCase() ?? '';
  if (!query) return true;
  const haystack = [
    pkg.name,
    pkg.description ?? '',
    filters.translations?.entries?.[pkg.id] ?? '',
    pkg.source.repo ?? '',
    pkg.source.path ?? '',
    ...pkg.skills.flatMap((skill) => [
      skill.name,
      skill.description ?? '',
      skill.registrySkillId
        ? (filters.translations?.skills?.[skill.registrySkillId] ?? '')
        : '',
    ]),
  ]
    .join(' ')
    .toLowerCase();
  return haystack.includes(query);
}

export function filterInstalledOverview(
  overview: InstalledOverview,
  filters: InstalledFilters,
): InstalledOverview {
  return {
    packages: overview.packages.filter((pkg) => matchesPackage(pkg, filters)),
    localSkills: filterInstalledSkills(overview.localSkills, filters),
  };
}

function sortPackages(
  packages: InstalledPackage[],
  sort: InstalledSort,
): InstalledPackage[] {
  const copy = [...packages];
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

export function sortInstalledOverview(
  overview: InstalledOverview,
  sort: InstalledSort,
): InstalledOverview {
  return {
    packages: sortPackages(overview.packages, sort),
    localSkills: sortInstalledSkills(
      overview.localSkills,
      sort,
    ) as InstalledSkill[],
  };
}
