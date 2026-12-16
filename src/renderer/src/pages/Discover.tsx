import type {
  IndexMeta,
  RegistryEntry,
  RegistryIndex,
  RegistryStatus,
  RegistryTranslations,
  RegistryUpdateStatus,
  SkillpackConfig,
} from '@shared/ipc';
import {
  filterRegistryEntries,
  type RegistrySort,
  sortRegistryEntries,
} from '@shared/registry';
import {
  Database,
  Inbox,
  RefreshCw,
  SearchX,
  Send,
  SlidersHorizontal,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { api } from '../api';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { RegistrySources } from '../components/RegistrySources';
import { SearchField } from '../components/SearchField';
import { Skeleton } from '../components/Skeleton';
import { VirtualSkillGrid } from '../components/VirtualSkillGrid';
import {
  categoryLabel,
  categoryLabels,
  countKey,
  formatDateTime,
  type MessageKey,
  useI18n,
} from '../i18n';
import { invalidateInstalledData } from '../installed-store';
import {
  clearRegistryStatus,
  getCachedRegistryStatus,
  loadRegistryIndex,
  loadRegistryStatus,
  setRegistryIndex,
  setRegistryStatus,
} from '../registry-store';
import {
  clearRegistryTranslations,
  loadRegistryTranslations,
} from '../translation-store';

type TierFilter = 'all' | 'official' | 'community';

const TIERS: Array<{ value: TierFilter; labelKey: MessageKey }> = [
  { value: 'official', labelKey: 'tier.official' },
  { value: 'community', labelKey: 'tier.community' },
  { value: 'all', labelKey: 'tier.all' },
];

const AGENT_LABELS: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
};

function shouldCheck(
  lastCheckedAt: string | null,
  mode: 'daily' | 'weekly' | 'off',
): boolean {
  if (mode === 'off') return false;
  if (!lastCheckedAt) return true;
  const age = Date.now() - Date.parse(lastCheckedAt);
  return age > (mode === 'daily' ? 24 : 7 * 24) * 3_600_000;
}

export function Discover() {
  const { locale, t } = useI18n();
  const navigate = useNavigate();
  const [status, setStatus] = useState<RegistryStatus | null>(() =>
    getCachedRegistryStatus(),
  );
  const [index, setIndex] = useState<RegistryIndex | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<RegistrySort>('curated');
  const [tier, setTier] = useState<TierFilter>('all');
  const [agent, setAgent] = useState('');
  const [category, setCategory] = useState('');
  const [license, setLicense] = useState<'' | 'known' | 'unknown'>('');
  const [audit, setAudit] = useState<'' | 'clean' | 'findings'>('');
  const [updatedDays, setUpdatedDays] = useState<0 | 30 | 90>(0);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [update, setUpdate] = useState<RegistryUpdateStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [updateError, setUpdateError] = useState(false);
  const [meta, setMeta] = useState<IndexMeta | null>(null);
  const [translations, setTranslations] = useState<RegistryTranslations>({
    entries: {},
    skills: {},
  });
  const [sourcesOpen, setSourcesOpen] = useState(false);

  useEffect(() => {
    Promise.all([
      api.getConfig(),
      loadRegistryStatus(),
      loadRegistryIndex(),
      typeof api.registryMeta === 'function'
        ? api.registryMeta()
        : Promise.resolve(null),
    ])
      .then(([configResult, nextStatus, nextIndex, nextMeta]) => {
        const config = configResult as SkillpackConfig;
        const statusResult = nextStatus as RegistryStatus;
        setStatus(statusResult);
        setIndex(nextIndex as RegistryIndex | null);
        setMeta(nextMeta as IndexMeta | null);
        const mode = config.registry?.updateCheck ?? 'daily';
        if (
          statusResult.configured &&
          typeof api.registryCheckUpdate === 'function'
        ) {
          if (shouldCheck(statusResult.lastCheckedAt, mode)) {
            setChecking(true);
            void api
              .registryCheckUpdate()
              .then((next) => {
                clearRegistryStatus();
                setUpdate(next as RegistryUpdateStatus);
              })
              .catch(() => setUpdateError(true))
              .finally(() => setChecking(false));
          } else if (statusResult.updateAvailable) {
            setUpdate({
              available: true,
              checkedAt: statusResult.lastCheckedAt ?? new Date().toISOString(),
              local: {
                generatedAt: null,
                entryCount: statusResult.entryCount,
                indexHash: null,
              },
              remote: {
                generatedAt: '',
                entryCount: statusResult.remoteEntryCount ?? 0,
                indexHash: '',
              },
            });
          }
        }
      })
      .catch((error: Error) => toast.error(error.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (locale !== 'zh-CN') return;
    void loadRegistryTranslations().then(setTranslations);
  }, [locale]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      const next = (await api.registryRefresh()) as RegistryIndex;
      setIndex(next);
      setRegistryIndex(next);
      invalidateInstalledData();
      if (locale === 'zh-CN') {
        clearRegistryTranslations();
        void loadRegistryTranslations().then(setTranslations);
      }
      setUpdate(null);
      if (typeof api.registryMeta === 'function') {
        setMeta((await api.registryMeta()) as IndexMeta | null);
      }
      if (status) {
        const nextStatus: RegistryStatus = {
          ...status,
          fetchedAt: next.generatedAt,
          entryCount: next.entries.length,
          fromCache: true,
        };
        setRegistryStatus(nextStatus);
        setStatus(nextStatus);
      }
      toast.success(
        t(countKey('discover.updatedCount', locale, next.entries.length), {
          count: next.entries.length,
        }),
      );
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setRefreshing(false);
    }
  };

  const tierCounts = useMemo<Record<TierFilter, number>>(() => {
    const counts: Record<TierFilter, number> = {
      all: index?.entries.length ?? 0,
      official: 0,
      community: 0,
    };
    for (const item of index?.entries ?? []) {
      if (item.tier === 'official' || item.tier === 'community') {
        counts[item.tier] += 1;
      }
    }
    return counts;
  }, [index]);

  const filtered = useMemo(
    () =>
      index
        ? sortRegistryEntries(
            filterRegistryEntries(index.entries, {
              query,
              tier: tier === 'all' ? undefined : tier,
              agent: agent || undefined,
              category: category || undefined,
              license: license || undefined,
              audit: audit || undefined,
              updatedDays: updatedDays || undefined,
              categoryLabels: categoryLabels(locale),
              translations,
            }),
            sort,
          )
        : [],
    [
      index,
      query,
      sort,
      tier,
      agent,
      category,
      license,
      audit,
      updatedDays,
      locale,
      translations,
    ],
  );

  const displayEntries = useMemo(
    () =>
      locale === 'zh-CN'
        ? filtered.map((entry) => ({
            ...entry,
            description: translations.entries[entry.id] ?? entry.description,
          }))
        : filtered,
    [filtered, locale, translations],
  );

  const categories = useMemo(
    () =>
      [
        ...new Set((index?.entries ?? []).flatMap((entry) => entry.categories)),
      ].sort(),
    [index],
  );

  const activeFilterCount =
    (agent ? 1 : 0) +
    (category ? 1 : 0) +
    (license ? 1 : 0) +
    (audit ? 1 : 0) +
    (updatedDays ? 1 : 0);

  const chips: Array<{ key: string; label: string; clear: () => void }> = [];
  if (agent) {
    chips.push({
      key: 'agent',
      label: t('discover.chip.agent', {
        name: AGENT_LABELS[agent] ?? agent,
      }),
      clear: () => setAgent(''),
    });
  }
  if (category) {
    chips.push({
      key: 'category',
      label: t('discover.chip.category', {
        name: categoryLabel(locale, category),
      }),
      clear: () => setCategory(''),
    });
  }
  if (license) {
    chips.push({
      key: 'license',
      label: t('discover.chip.license', {
        name: t(
          license === 'known'
            ? 'discover.license.known'
            : 'discover.license.unknown',
        ),
      }),
      clear: () => setLicense(''),
    });
  }
  if (audit) {
    chips.push({
      key: 'audit',
      label: t('discover.chip.audit', {
        name: t(
          audit === 'clean'
            ? 'discover.audit.clean'
            : 'discover.audit.findings',
        ),
      }),
      clear: () => setAudit(''),
    });
  }
  if (updatedDays) {
    chips.push({
      key: 'updated',
      label: t('discover.chip.updated', { days: updatedDays }),
      clear: () => setUpdatedDays(0),
    });
  }

  const clearAll = () => {
    setQuery('');
    setTier('all');
    setAgent('');
    setCategory('');
    setLicense('');
    setAudit('');
    setUpdatedDays(0);
  };

  const total = index?.entries.length ?? 0;
  const resetKey = JSON.stringify([
    query,
    tier,
    sort,
    agent,
    category,
    license,
    audit,
    updatedDays,
  ]);

  if (loading) return <Skeleton className="h-40 w-full" />;

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{t('discover.title')}</h1>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              void api.getConfig().then((config) => {
                const repoUrl =
                  (config as { registry?: { repoUrl?: string } }).registry
                    ?.repoUrl ??
                  status?.officialRepoUrl ??
                  undefined;
                if (!repoUrl) {
                  toast.error(t('discover.submitMissing'));
                  return;
                }
                void api.openExternal(
                  `${repoUrl}/issues/new?template=skill-submission.yml`,
                );
              });
            }}
          >
            <Send size={16} aria-hidden="true" />
            {t('discover.submit')}
          </Button>
          <Button onClick={() => void refresh()} disabled={refreshing}>
            <RefreshCw
              size={16}
              aria-hidden="true"
              className={refreshing ? 'animate-spin' : undefined}
            />
            {refreshing ? t('discover.refreshing') : t('discover.refresh')}
          </Button>
        </div>
      </div>
      <p className="text-sm text-[var(--color-muted)]">
        {status?.fromCache
          ? t(countKey('discover.cacheStatus', locale, status.entryCount), {
              count: status.entryCount,
              time:
                (status.fetchedAt ?? status.indexGeneratedAt)
                  ? formatDateTime(
                      (status.fetchedAt ?? status.indexGeneratedAt) as string,
                      locale,
                    )
                  : t('common.unknown'),
            })
          : t('discover.networkHint')}
      </p>
      {(checking || updateError || update?.available || update?.error) && (
        <div
          role="status"
          className="flex items-center justify-between rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-3 py-2 text-sm"
        >
          <span>
            {update?.error
              ? t('discover.checkFailed')
              : update?.available
                ? t('discover.updateAvailable', {
                    from: update.local.entryCount,
                    to: update.remote?.entryCount ?? 0,
                  })
                : checking
                  ? t('discover.checking')
                  : t('discover.checkFailed')}
          </span>
          {update?.available && (
            <Button
              variant="soft"
              onClick={() => void refresh()}
              disabled={refreshing}
            >
              <RefreshCw size={14} aria-hidden="true" />
              {t('discover.update')}
            </Button>
          )}
        </div>
      )}
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder={t('discover.searchPlaceholder')}
          />
        </div>
        <span className="shrink-0 text-sm text-[var(--color-muted)]">
          {filtered.length === total
            ? t(countKey('discover.totalCount', locale, total), {
                count: total,
              })
            : t(countKey('discover.filteredCount', locale, filtered.length), {
                count: filtered.length,
              })}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <fieldset
          aria-label={t('discover.tierGroup')}
          className="inline-flex rounded-lg border border-[var(--color-border)] p-0.5"
        >
          <legend className="sr-only">{t('discover.tierGroup')}</legend>
          {TIERS.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={tier === option.value}
              title={
                option.value === 'all'
                  ? undefined
                  : t(`tier.${option.value}.note` as MessageKey)
              }
              onClick={() => setTier(option.value)}
              className={`h-8 rounded-md px-3 text-sm transition ${
                tier === option.value
                  ? 'bg-[var(--color-accent-soft)] font-medium text-[var(--color-accent-soft-ink)]'
                  : 'text-[var(--color-muted)] hover:bg-[var(--color-overlay)] hover:text-[var(--color-ink)]'
              }`}
            >
              {t(option.labelKey)}
              <span className="ml-1 text-xs text-[var(--color-muted)]">
                {tierCounts[option.value]}
              </span>
            </button>
          ))}
        </fieldset>
        <select
          aria-label={t('discover.sort')}
          value={sort}
          onChange={(event) => setSort(event.target.value as RegistrySort)}
          className="h-9 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-3 text-sm"
        >
          <option value="curated">{t('discover.sort.curated')}</option>
          <option value="updated">{t('discover.sort.updated')}</option>
          <option value="stars">{t('discover.sort.stars')}</option>
          <option value="name">{t('discover.sort.name')}</option>
        </select>
        <Button
          variant="secondary"
          aria-label={t('discover.filter')}
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen((open) => !open)}
        >
          <SlidersHorizontal size={16} aria-hidden="true" />
          {t('discover.filter')}
          {activeFilterCount > 0 && (
            <span
              aria-hidden
              className="rounded-full bg-[var(--color-accent-solid)] px-1.5 text-xs text-[var(--color-on-accent)]"
            >
              {activeFilterCount}
            </span>
          )}
        </Button>
      </div>
      {filtersOpen && (
        <fieldset
          aria-label={t('discover.filters')}
          className="grid gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] p-3 sm:grid-cols-2 lg:grid-cols-5"
        >
          <legend className="sr-only">{t('discover.filters')}</legend>
          <select
            aria-label={t('discover.filterAgent')}
            value={agent}
            onChange={(event) => setAgent(event.target.value)}
            className="h-9 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-3 text-sm"
          >
            <option value="">{t('discover.agentAll')}</option>
            <option value="claude">Claude Code</option>
            <option value="codex">Codex</option>
          </select>
          <select
            aria-label={t('discover.filterCategory')}
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            className="h-9 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-3 text-sm"
          >
            <option value="">{t('discover.categoryAll')}</option>
            {categories.map((item) => (
              <option key={item} value={item}>
                {categoryLabel(locale, item)}
              </option>
            ))}
          </select>
          <select
            aria-label={t('discover.filterLicense')}
            value={license}
            onChange={(event) =>
              setLicense(event.target.value as typeof license)
            }
            className="h-9 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-3 text-sm"
          >
            <option value="">{t('discover.licenseAll')}</option>
            <option value="known">{t('discover.license.known')}</option>
            <option value="unknown">{t('discover.license.unknown')}</option>
          </select>
          <select
            aria-label={t('discover.filterAudit')}
            value={audit}
            onChange={(event) => setAudit(event.target.value as typeof audit)}
            className="h-9 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-3 text-sm"
          >
            <option value="">{t('discover.auditAll')}</option>
            <option value="clean">{t('discover.audit.clean')}</option>
            <option value="findings">{t('discover.audit.findings')}</option>
          </select>
          <select
            aria-label={t('discover.filterUpdated')}
            value={updatedDays}
            onChange={(event) =>
              setUpdatedDays(Number(event.target.value) as 0 | 30 | 90)
            }
            className="h-9 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-3 text-sm"
          >
            <option value={0}>{t('discover.updatedAll')}</option>
            <option value={30}>{t('discover.updated.30')}</option>
            <option value={90}>{t('discover.updated.90')}</option>
          </select>
        </fieldset>
      )}
      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {chips.map((chip) => (
            <span
              key={chip.key}
              className="inline-flex items-center gap-1 rounded-full bg-[var(--color-overlay)] px-2 py-1"
            >
              {chip.label}
              <button
                type="button"
                aria-label={t('discover.removeChip', { label: chip.label })}
                onClick={chip.clear}
                className="text-[var(--color-muted)] hover:text-[var(--color-ink)]"
              >
                ×
              </button>
            </span>
          ))}
          <button
            type="button"
            onClick={clearAll}
            className="text-[var(--color-muted)] underline hover:text-[var(--color-ink)]"
          >
            {t('discover.clearAll')}
          </button>
        </div>
      )}
      {status && !status.configured && !index ? (
        <div className="min-h-0 flex-1">
          <EmptyState
            icon={Database}
            title={t('discover.unconfiguredTitle')}
            description={t('discover.unconfiguredBody')}
          />
        </div>
      ) : !index ? (
        <div className="min-h-0 flex-1">
          <EmptyState
            icon={Inbox}
            title={t('discover.noIndexTitle')}
            description={t('discover.noIndexBody')}
          />
        </div>
      ) : filtered.length === 0 ? (
        <div className="min-h-0 flex-1">
          <EmptyState
            icon={SearchX}
            title={t('discover.noMatchTitle')}
            description={t('discover.noMatchBody')}
          />
        </div>
      ) : (
        <VirtualSkillGrid
          key={resetKey}
          entries={displayEntries}
          onOpen={(next: RegistryEntry) => navigate(`/packages/${next.id}`)}
          onOpenSkills={(next: RegistryEntry) =>
            navigate(`/packages/${next.id}?focus=skills`)
          }
        />
      )}
      <div className="flex justify-end">
        <Button variant="secondary" onClick={() => setSourcesOpen(true)}>
          <Database size={16} aria-hidden="true" />
          {t('discover.sources', {
            sources: meta?.sources.length ?? 0,
            entries: t(
              countKey(
                'common.entryCount',
                locale,
                meta?.entryCount ?? status?.entryCount ?? 0,
              ),
              { count: meta?.entryCount ?? status?.entryCount ?? 0 },
            ),
          })}
        </Button>
      </div>
      {sourcesOpen && <RegistrySources onClose={() => setSourcesOpen(false)} />}
    </div>
  );
}
