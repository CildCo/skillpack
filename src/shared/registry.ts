import type { RegistryEntry, RegistryTier } from '../core/types.js';

export type RegistrySort = 'curated' | 'updated' | 'stars' | 'name';

export interface RegistryFilters {
  query?: string;
  agent?: string;
  tier?: RegistryTier;
  category?: string;
  license?: 'known' | 'unknown';
  audit?: 'clean' | 'findings';
  updatedDays?: number;
  categoryLabels?: Record<string, string>;
  translations?: {
    entries?: Record<string, string>;
    skills?: Record<string, string>;
  };
}

const TIER_ORDER: Record<RegistryTier, number> = {
  verified: 0,
  official: 1,
  community: 2,
  blocked: 3,
};

export function filterRegistryEntries(
  entries: RegistryEntry[],
  filters: RegistryFilters,
): RegistryEntry[] {
  const query = filters.query?.trim().toLowerCase() ?? '';
  return entries.filter((entry) => {
    if (query) {
      const categoryText = entry.categories
        .map((value) => filters.categoryLabels?.[value] ?? '')
        .join(' ');
      const skillText = (entry.skills ?? [])
        .map(
          (skill) =>
            `${skill.name} ${skill.description} ${
              filters.translations?.skills?.[skill.id] ?? ''
            }`,
        )
        .join(' ');
      const haystack = `${entry.name} ${entry.description} ${
        filters.translations?.entries?.[entry.id] ?? ''
      } ${entry.source.repo} ${entry.sourceId ?? ''} ${entry.categories.join(
        ' ',
      )} ${categoryText} ${skillText}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    const summary = (entry.skills ?? []).reduce((total, skill) => {
      const counts = skill.content?.summary;
      if (!counts) return total;
      return {
        review: total.review + counts.review,
        notice: total.notice + counts.notice,
        info: total.info + counts.info,
      };
    }, entry.content?.summary ?? { review: 0, notice: 0, info: 0 });
    if (filters.tier && entry.tier !== filters.tier) return false;
    if (filters.agent && !entry.compatibility[filters.agent]) return false;
    if (filters.category && !entry.categories.includes(filters.category)) {
      return false;
    }
    if (filters.license === 'unknown' && entry.license !== 'unknown') {
      return false;
    }
    if (filters.license === 'known' && entry.license === 'unknown') {
      return false;
    }
    if (
      filters.audit === 'clean' &&
      summary.review + summary.notice + summary.info > 0
    ) {
      return false;
    }
    if (
      filters.audit === 'findings' &&
      summary.review + summary.notice + summary.info === 0
    ) {
      return false;
    }
    if (filters.updatedDays && filters.updatedDays > 0) {
      const cutoff = Date.now() - filters.updatedDays * 86_400_000;
      if (Date.parse(entry.lastCommit) < cutoff) return false;
    }
    return true;
  });
}

export function sortRegistryEntries(
  entries: RegistryEntry[],
  sort: RegistrySort,
): RegistryEntry[] {
  const copy = [...entries];
  if (sort === 'name') {
    return copy.sort((a, b) => a.name.localeCompare(b.name));
  }
  if (sort === 'stars') {
    return copy.sort(
      (a, b) => b.stars - a.stars || a.name.localeCompare(b.name),
    );
  }
  if (sort === 'updated') {
    return copy.sort(
      (a, b) => Date.parse(b.lastCommit) - Date.parse(a.lastCommit),
    );
  }
  return copy.sort(
    (a, b) =>
      TIER_ORDER[a.tier] - TIER_ORDER[b.tier] ||
      b.stars - a.stars ||
      a.name.localeCompare(b.name),
  );
}
