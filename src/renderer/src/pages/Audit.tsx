import type {
  AuditInstalledResult,
  ContentAttention,
  ContentConfidence,
  ContentProfile,
  ContentScope,
  InstalledOverview,
  InstalledSkill,
} from '@shared/ipc';
import {
  type AggregatedContent,
  type AggregatedFinding,
  aggregateContent,
} from '@shared/package-audit';
import {
  ChevronDown,
  ChevronRight,
  FolderOpen,
  PackageOpen,
  RefreshCw,
  SearchX,
  ShieldCheck,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../api';
import { AsyncButton } from '../components/AsyncButton';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { EmptyState } from '../components/EmptyState';
import { FilterToolbar } from '../components/FilterToolbar';
import { PageHeader } from '../components/PageHeader';
import { SearchField } from '../components/SearchField';
import { Skeleton } from '../components/Skeleton';
import { useAuditAll } from '../hooks/useAuditAll';
import { useConsumeQueryParam } from '../hooks/useConsumeQueryParam';
import { countKey, formatDateTime, type MessageKey, useI18n } from '../i18n';

type RowStatus = 'unchecked' | 'clean' | 'findings' | 'error';

interface AuditRow {
  status: RowStatus;
  content: ContentProfile | null;
  source: 'snapshot' | 'live' | null;
  error?: string;
}

interface AuditItem {
  key: string;
  kind: 'package' | 'local';
  name: string;
  version?: string;
  skills: InstalledSkill[];
}

interface FindingWithContext extends AggregatedFinding {
  itemKey: string;
  itemName: string;
}

interface ItemAuditState {
  aggregate: AggregatedContent | null;
  status: RowStatus;
  source: 'snapshot' | 'live' | null;
  checkedSkills: number;
}

const ATTENTION_KEYS: Record<ContentAttention, MessageKey> = {
  review: 'content.attention.review',
  notice: 'content.attention.notice',
  info: 'content.attention.info',
};

const CONFIDENCE_KEYS: Record<ContentConfidence, MessageKey> = {
  high: 'content.confidence.high',
  medium: 'content.confidence.medium',
  low: 'content.confidence.low',
};

const SCOPE_KEYS: Record<ContentScope, MessageKey> = {
  script: 'content.scope.script',
  hook: 'content.scope.hook',
  docs: 'content.scope.docs',
  manifest: 'content.scope.manifest',
};

const STATUS_KEYS: Record<RowStatus, MessageKey> = {
  unchecked: 'content.status.unchecked',
  clean: 'content.status.clean',
  findings: 'content.status.findings',
  error: 'content.status.error',
};

function buildItems(overview: InstalledOverview): AuditItem[] {
  return [
    ...overview.packages.map((pkg) => ({
      key: `pkg:${pkg.id}`,
      kind: 'package' as const,
      name: pkg.name,
      version: pkg.version,
      skills: pkg.skills,
    })),
    ...overview.localSkills.map((skill) => ({
      key: `local:${skill.name}`,
      kind: 'local' as const,
      name: skill.name,
      skills: [skill],
    })),
  ];
}

function seedRows(overview: InstalledOverview): Record<string, AuditRow> {
  const seeded: Record<string, AuditRow> = {};
  const allSkills = [
    ...overview.packages.flatMap((pkg) => pkg.skills),
    ...overview.localSkills,
  ];
  for (const skill of allSkills) {
    seeded[skill.name] = skill.content
      ? {
          status: skill.content.findings.length > 0 ? 'findings' : 'clean',
          content: skill.content,
          source: 'snapshot',
        }
      : { status: 'unchecked', content: null, source: null };
  }
  return seeded;
}

function deriveItemState(
  item: AuditItem,
  rows: Record<string, AuditRow>,
): ItemAuditState {
  const rowList = item.skills.map((skill) => rows[skill.name]);
  const aggregate = aggregateContent(
    item.skills.map((skill) => ({
      name: skill.name,
      content: rows[skill.name]?.content ?? null,
    })),
  );
  const checkedSkills = item.skills.filter((skill) =>
    Boolean(rows[skill.name]?.content),
  ).length;
  const source: 'snapshot' | 'live' | null = rowList.some(
    (row) => row?.source === 'live',
  )
    ? 'live'
    : rowList.some((row) => row?.source === 'snapshot')
      ? 'snapshot'
      : null;
  let status: RowStatus = 'unchecked';
  if (item.skills.length > 0) {
    const anyFindings = (aggregate?.findings.length ?? 0) > 0;
    const anyError = rowList.some((row) => row?.status === 'error');
    const allChecked = item.skills.every((skill) => {
      const row = rows[skill.name];
      return (
        Boolean(row?.content) &&
        (row?.status === 'clean' || row?.status === 'findings')
      );
    });
    if (anyFindings) status = 'findings';
    else if (anyError) status = 'error';
    else if (allChecked) status = 'clean';
    else status = 'unchecked';
  }
  return { aggregate, status, source, checkedSkills };
}

export function Audit() {
  const { locale, t } = useI18n();
  const [items, setItems] = useState<AuditItem[] | null>(null);
  const [rows, setRows] = useState<Record<string, AuditRow>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState('');
  const [attention, setAttention] = useState<'all' | ContentAttention>('all');
  const [confidence, setConfidence] = useState<'all' | ContentConfidence>(
    'all',
  );
  const [scope, setScope] = useState<'all' | ContentScope>('all');
  const [group, setGroup] = useState<'package' | 'file'>('package');
  const [sessionAt, setSessionAt] = useState<string | null>(null);
  const [busyName, setBusyName] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const autoAll = useRef(false);

  const applyResult = (name: string, result: AuditInstalledResult) => {
    setRows((current) => ({
      ...current,
      [name]: result.error
        ? {
            status: 'error',
            content: null,
            source: null,
            error: result.error,
          }
        : {
            status:
              (result.content?.findings.length ?? 0) > 0 ? 'findings' : 'clean',
            content: result.content,
            source: 'live',
          },
    }));
  };

  const { running, progress, run, cancel } = useAuditAll({
    audit: (name) =>
      api.auditInstalled({ name }) as Promise<AuditInstalledResult>,
    onResult: applyResult,
  });

  const load = useCallback(async () => {
    setError(null);
    try {
      const overview = (await api.listPackages()) as InstalledOverview;
      setRows(seedRows(overview));
      setItems(buildItems(overview));
    } catch (nextError) {
      setError((nextError as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useConsumeQueryParam(['all', 'severity', 'attention'], (value, name) => {
    if (
      name === 'severity' &&
      (value === 'high' || value === 'medium' || value === 'low')
    ) {
      setAttention(
        value === 'high' ? 'review' : value === 'medium' ? 'notice' : 'info',
      );
    }
    if (
      name === 'attention' &&
      (value === 'review' || value === 'notice' || value === 'info')
    ) {
      setAttention(value);
    }
    if (name === 'all') {
      autoAll.current = true;
    }
  });

  const itemStates = useMemo(() => {
    const map = new Map<string, ItemAuditState>();
    for (const item of items ?? []) {
      map.set(item.key, deriveItemState(item, rows));
    }
    return map;
  }, [items, rows]);

  const allSkillNames = useMemo(
    () =>
      (items ?? []).flatMap((item) => item.skills.map((skill) => skill.name)),
    [items],
  );

  const startAll = useCallback(
    async (names: string[]) => {
      if (names.length === 0) return;
      await run(names);
      setSessionAt(new Date().toISOString());
    },
    [run],
  );

  useEffect(() => {
    if (items && autoAll.current) {
      autoAll.current = false;
      void startAll(allSkillNames);
    }
  }, [items, allSkillNames, startAll]);

  const markError = (name: string, nextError: unknown) => {
    applyResult(name, {
      name,
      sourcePathUsed: '',
      kind: 'source',
      content: null,
      error: (nextError as Error).message,
    });
  };

  const reaudit = async (name: string) => {
    setBusyName(name);
    try {
      const result = (await api.auditInstalled({
        name,
      })) as AuditInstalledResult;
      applyResult(name, result);
      setSessionAt(new Date().toISOString());
    } catch (nextError) {
      markError(name, nextError);
    } finally {
      setBusyName(null);
    }
  };

  const reauditItem = async (item: AuditItem) => {
    if (item.kind === 'local') {
      const skill = item.skills[0];
      if (skill) await reaudit(skill.name);
      return;
    }
    if (item.skills.length === 0) return;
    setBusyKey(item.key);
    try {
      for (const skill of item.skills) {
        try {
          const result = (await api.auditInstalled({
            name: skill.name,
          })) as AuditInstalledResult;
          applyResult(skill.name, result);
        } catch (nextError) {
          markError(skill.name, nextError);
        }
      }
      setSessionAt(new Date().toISOString());
    } finally {
      setBusyKey(null);
    }
  };

  const allFindings = useMemo<FindingWithContext[]>(() => {
    const list: FindingWithContext[] = [];
    for (const item of items ?? []) {
      const state = itemStates.get(item.key);
      const aggregate = state?.aggregate;
      if (!aggregate) continue;
      for (const finding of aggregate.findings) {
        list.push({
          ...finding,
          itemKey: item.key,
          itemName: item.name,
        });
      }
    }
    return list;
  }, [items, itemStates]);

  const needle = query.trim().toLowerCase();
  const filtering =
    Boolean(needle) ||
    attention !== 'all' ||
    confidence !== 'all' ||
    scope !== 'all';

  const findingMatches = (finding: FindingWithContext) => {
    if (attention !== 'all' && finding.attention !== attention) return false;
    if (confidence !== 'all' && finding.confidence !== confidence) return false;
    if (scope !== 'all' && finding.scope !== scope) return false;
    if (!needle) return true;
    if (
      finding.itemName.toLowerCase().includes(needle) ||
      finding.skill.toLowerCase().includes(needle)
    ) {
      return true;
    }
    return `${finding.ruleId} ${finding.file}`.toLowerCase().includes(needle);
  };

  const matches = allFindings.filter(findingMatches);

  const itemFindings = (item: AuditItem, state: ItemAuditState) =>
    (state.aggregate?.findings ?? [])
      .map<FindingWithContext>((finding) => ({
        ...finding,
        itemKey: item.key,
        itemName: item.name,
      }))
      .filter((finding) => {
        if (attention !== 'all' && finding.attention !== attention)
          return false;
        if (confidence !== 'all' && finding.confidence !== confidence)
          return false;
        if (scope !== 'all' && finding.scope !== scope) return false;
        if (!needle) return true;
        if (
          item.name.toLowerCase().includes(needle) ||
          finding.skill.toLowerCase().includes(needle)
        ) {
          return true;
        }
        return `${finding.ruleId} ${finding.file}`
          .toLowerCase()
          .includes(needle);
      });

  const itemViews = (items ?? []).map((item) => {
    const state =
      itemStates.get(item.key) ??
      ({
        aggregate: null,
        status: 'unchecked',
        source: null,
        checkedSkills: 0,
      } satisfies ItemAuditState);
    return { item, state, findings: itemFindings(item, state) };
  });

  const visibleViews = itemViews.filter(({ item, findings }) => {
    if (!needle) return true;
    if (item.name.toLowerCase().includes(needle)) return true;
    if (item.skills.some((skill) => skill.name.toLowerCase().includes(needle)))
      return true;
    return findings.length > 0;
  });

  const totals = useMemo(
    () =>
      (items ?? []).reduce(
        (acc, item) => {
          if (item.skills.length === 0) return acc;
          const state = itemStates.get(item.key);
          if (!state) return acc;
          if (state.status === 'unchecked') acc.unchecked += 1;
          else if (state.status === 'error') acc.failed += 1;
          else acc.checked += 1;
          if (state.aggregate?.level === 'scripts') acc.scripts += 1;
          if (state.aggregate?.level === 'hooks') acc.hooks += 1;
          acc.review += state.aggregate?.summary.review ?? 0;
          return acc;
        },
        {
          checked: 0,
          unchecked: 0,
          failed: 0,
          scripts: 0,
          hooks: 0,
          review: 0,
        },
      ),
    [items, itemStates],
  );

  if (error) {
    return (
      <div className="space-y-4">
        <PageHeader title={t('content.title')} />
        <EmptyState
          icon={TriangleAlert}
          title={t('common.loadFailed')}
          description={error}
          action={
            <Button variant="secondary" onClick={() => void load()}>
              <RefreshCw size={16} aria-hidden="true" />
              {t('common.retry')}
            </Button>
          }
        />
      </div>
    );
  }

  if (!items) return <Skeleton className="h-40 w-full" />;

  const reveal = (name: string, file: string) => {
    void api
      .revealFile({ name, file })
      .catch((error: Error) => toast.error(error.message));
  };

  const toggleExpanded = (key: string) => {
    setExpanded((current) => ({
      ...current,
      [key]: !(current[key] ?? true),
    }));
  };

  const findingRow = (finding: FindingWithContext, showSkill: boolean) => (
    <li
      key={`${finding.itemKey}:${finding.skill}:${finding.file}:${finding.line}:${finding.ruleId}`}
      className="flex flex-wrap items-start justify-between gap-3 border-t border-[var(--color-border)] px-3 py-2 text-sm first:border-t-0"
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="medium">{t(ATTENTION_KEYS[finding.attention])}</Badge>
          <span className="text-xs text-[var(--color-muted)]">
            {t(CONFIDENCE_KEYS[finding.confidence])}
          </span>
          <span className="font-medium">
            {t(`content.rule.${finding.ruleId}.title` as MessageKey)}
          </span>
          <span className="text-xs text-[var(--color-muted)]">
            {t(SCOPE_KEYS[finding.scope])}
          </span>
          {showSkill && (
            <span className="text-xs text-[var(--color-muted)]">
              {finding.skill}
            </span>
          )}
        </div>
        <p className="mt-1 font-mono text-xs text-[var(--color-muted)]">
          {finding.file}:{finding.line}
        </p>
        <p className="mt-1 text-[var(--color-muted)]">{finding.snippet}</p>
        <p className="mt-1 text-xs text-[var(--color-muted)]">
          {t(`content.rule.${finding.ruleId}.suggestion` as MessageKey)}
        </p>
      </div>
      <Button
        variant="ghost"
        onClick={() => reveal(finding.skill, finding.file)}
      >
        <FolderOpen size={14} aria-hidden="true" />
        {t('content.reveal')}
      </Button>
    </li>
  );

  const findingBody = (
    row: AuditRow | undefined,
    findings: FindingWithContext[],
    showSkill: boolean,
  ) => {
    if (row?.error) {
      return (
        <p className="px-3 py-2 text-sm text-[var(--color-muted)]">
          {row.error}
        </p>
      );
    }
    if (!row?.content) {
      return (
        <p className="px-3 py-2 text-sm text-[var(--color-muted)]">
          {t('content.status.unchecked')}
        </p>
      );
    }
    if (findings.length === 0) {
      return (
        <p className="px-3 py-2 text-sm text-[var(--color-muted)]">
          {t(filtering ? 'content.noResultsTitle' : 'content.noFindings')}
        </p>
      );
    }
    return <ul>{findings.map((finding) => findingRow(finding, showSkill))}</ul>;
  };

  const groupedByFile = new Map<string, FindingWithContext[]>();
  for (const finding of matches) {
    const list = groupedByFile.get(finding.file) ?? [];
    list.push(finding);
    groupedByFile.set(finding.file, list);
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('content.title')}
        description={t('content.subtitle')}
        actions={
          running ? (
            <Button variant="secondary" onClick={cancel}>
              <X size={16} aria-hidden="true" />
              {t('content.cancel')}
            </Button>
          ) : (
            <AsyncButton
              variant="primary"
              busy={running}
              onClick={() => void startAll(allSkillNames)}
            >
              <ShieldCheck size={16} aria-hidden="true" />
              {Object.values(rows).some((row) => row.source !== null)
                ? t('content.recheckAll')
                : t('content.checkAll')}
            </AsyncButton>
          )
        }
      />

      {items.length === 0 ? (
        <EmptyState
          icon={PackageOpen}
          title={t('content.noSkillsTitle')}
          description={t('content.noSkillsBody')}
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Card>
              <p className="text-xs text-[var(--color-muted)]">
                {t('content.summaryScripts')}
              </p>
              <p className="mt-1 text-2xl font-semibold">{totals.scripts}</p>
            </Card>
            <Card>
              <p className="text-xs text-[var(--color-muted)]">
                {t('content.summaryHooks')}
              </p>
              <p className="mt-1 text-2xl font-semibold">{totals.hooks}</p>
            </Card>
            <Card>
              <p className="text-xs text-[var(--color-muted)]">
                {t('content.summaryReview')}
              </p>
              <p className="mt-1 text-2xl font-semibold">{totals.review}</p>
            </Card>
            <Card>
              <p className="text-xs text-[var(--color-muted)]">
                {t(countKey('content.checked', locale, totals.checked), {
                  count: totals.checked,
                })}
              </p>
              <p className="mt-1 text-sm text-[var(--color-muted)]">
                {t(
                  countKey('content.unauditedCount', locale, totals.unchecked),
                  { count: totals.unchecked },
                )}
                {totals.failed > 0 &&
                  ` · ${t(
                    countKey('content.errorCount', locale, totals.failed),
                    { count: totals.failed },
                  )}`}
              </p>
              {sessionAt && (
                <p className="mt-1 text-xs text-[var(--color-muted)]">
                  {t('content.sessionTime', {
                    time: formatDateTime(sessionAt, locale),
                  })}
                </p>
              )}
            </Card>
          </div>

          {running && (
            <p className="text-sm text-[var(--color-muted)]">
              {t('content.progress', {
                done: progress.done,
                total: progress.total,
              })}
            </p>
          )}

          <FilterToolbar>
            <div className="w-full sm:w-64">
              <SearchField
                value={query}
                onChange={setQuery}
                placeholder={t('content.search')}
              />
            </div>
            <select
              aria-label={t('content.filterAttention')}
              value={attention}
              onChange={(event) =>
                setAttention(event.target.value as 'all' | ContentAttention)
              }
              className="h-9 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-2 text-sm"
            >
              <option value="all">{t('content.allAttention')}</option>
              <option value="review">{t('content.attention.review')}</option>
              <option value="notice">{t('content.attention.notice')}</option>
              <option value="info">{t('content.attention.info')}</option>
            </select>
            <select
              aria-label={t('content.filterConfidence')}
              value={confidence}
              onChange={(event) =>
                setConfidence(event.target.value as 'all' | ContentConfidence)
              }
              className="h-9 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-2 text-sm"
            >
              <option value="all">{t('content.allConfidence')}</option>
              <option value="high">{t('content.confidence.high')}</option>
              <option value="medium">{t('content.confidence.medium')}</option>
              <option value="low">{t('content.confidence.low')}</option>
            </select>
            <select
              aria-label={t('content.filterScope')}
              value={scope}
              onChange={(event) =>
                setScope(event.target.value as 'all' | ContentScope)
              }
              className="h-9 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-2 text-sm"
            >
              <option value="all">{t('content.allScopes')}</option>
              <option value="script">{t('content.scope.script')}</option>
              <option value="hook">{t('content.scope.hook')}</option>
              <option value="docs">{t('content.scope.docs')}</option>
            </select>
            <select
              aria-label={t('content.groupBy')}
              value={group}
              onChange={(event) =>
                setGroup(event.target.value as 'package' | 'file')
              }
              className="h-9 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-2 text-sm"
            >
              <option value="package">{t('content.groupPackage')}</option>
              <option value="file">{t('content.groupFile')}</option>
            </select>
          </FilterToolbar>

          {filtering && matches.length === 0 ? (
            <EmptyState
              icon={SearchX}
              title={t('content.noResultsTitle')}
              description={t('content.noResultsBody')}
            />
          ) : group === 'file' ? (
            <div className="space-y-2">
              {[...groupedByFile.entries()].map(([file, findings]) => (
                <Card key={file} className="p-0">
                  <p className="border-b border-[var(--color-border)] px-3 py-2 font-mono text-xs">
                    {file}
                  </p>
                  <ul>
                    {findings.map((finding) => findingRow(finding, true))}
                  </ul>
                </Card>
              ))}
            </div>
          ) : (
            <div className="space-y-2">
              {visibleViews.map(({ item, state, findings }) => {
                const isOpen = expanded[item.key] ?? true;
                const statusKey = STATUS_KEYS[state.status];
                const aggregate = state.aggregate;
                const findingsBySkill = new Map<string, FindingWithContext[]>();
                for (const finding of findings) {
                  const list = findingsBySkill.get(finding.skill) ?? [];
                  list.push(finding);
                  findingsBySkill.set(finding.skill, list);
                }
                if (item.kind === 'local') {
                  const skill = item.skills[0];
                  if (!skill) return null;
                  const row = rows[skill.name];
                  return (
                    <Card key={item.key} className="p-0">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] px-3 py-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{item.name}</span>
                          {row?.content && (
                            <Badge
                              tone={
                                row.content.level === 'docs'
                                  ? 'neutral'
                                  : 'medium'
                              }
                            >
                              {t(
                                `content.level.${row.content.level}` as MessageKey,
                              )}
                            </Badge>
                          )}
                          <span className="text-xs text-[var(--color-muted)]">
                            {t(statusKey)}
                          </span>
                          {row?.source && (
                            <span className="text-xs text-[var(--color-muted)]">
                              {t(
                                row.source === 'snapshot'
                                  ? 'content.source.snapshot'
                                  : 'content.source.live',
                              )}
                            </span>
                          )}
                        </div>
                        <Button
                          variant="ghost"
                          disabled={
                            running ||
                            busyName === skill.name ||
                            busyKey === item.key
                          }
                          onClick={() => void reaudit(skill.name)}
                        >
                          <RefreshCw size={14} aria-hidden="true" />
                          {t('content.recheck')}
                        </Button>
                      </div>
                      {findingBody(
                        row,
                        findingsBySkill.get(skill.name) ?? [],
                        false,
                      )}
                    </Card>
                  );
                }

                const packageNameMatches =
                  Boolean(needle) && item.name.toLowerCase().includes(needle);
                const visibleSkills = item.skills.filter((skill) => {
                  if (!needle || packageNameMatches) return true;
                  if (skill.name.toLowerCase().includes(needle)) return true;
                  return (findingsBySkill.get(skill.name)?.length ?? 0) > 0;
                });

                return (
                  <Card key={item.key} className="p-0">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] px-3 py-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <button
                          type="button"
                          aria-label={t(
                            isOpen ? 'skills.collapse' : 'skills.expand',
                            { name: item.name },
                          )}
                          aria-expanded={isOpen}
                          onClick={() => toggleExpanded(item.key)}
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--color-muted)] hover:bg-[var(--color-overlay)]"
                        >
                          {isOpen ? (
                            <ChevronDown size={16} aria-hidden="true" />
                          ) : (
                            <ChevronRight size={16} aria-hidden="true" />
                          )}
                        </button>
                        <span className="font-medium">{item.name}</span>
                        {item.version && (
                          <span className="text-xs text-[var(--color-muted)]">
                            v{item.version}
                          </span>
                        )}
                        <span className="text-xs text-[var(--color-muted)]">
                          {t(
                            countKey(
                              'skills.packageSkillCount',
                              locale,
                              item.skills.length,
                            ),
                            { count: item.skills.length },
                          )}
                        </span>
                        {aggregate && (
                          <Badge
                            tone={
                              aggregate.level === 'docs' ? 'neutral' : 'medium'
                            }
                          >
                            {t(
                              `content.level.${aggregate.level}` as MessageKey,
                            )}
                          </Badge>
                        )}
                        <span className="text-xs text-[var(--color-muted)]">
                          {t(statusKey)}
                        </span>
                        {state.source && (
                          <span className="text-xs text-[var(--color-muted)]">
                            {t(
                              state.source === 'snapshot'
                                ? 'content.source.snapshot'
                                : 'content.source.live',
                            )}
                          </span>
                        )}
                        {state.checkedSkills > 0 &&
                          state.checkedSkills < item.skills.length && (
                            <span className="text-xs text-[var(--color-muted)]">
                              {t('content.skillProgress', {
                                checked: state.checkedSkills,
                                total: item.skills.length,
                              })}
                            </span>
                          )}
                      </div>
                      <Button
                        variant="ghost"
                        disabled={
                          running ||
                          busyKey === item.key ||
                          item.skills.length === 0
                        }
                        onClick={() => void reauditItem(item)}
                      >
                        <RefreshCw size={14} aria-hidden="true" />
                        {t('content.recheckPackage')}
                      </Button>
                    </div>
                    {isOpen && (
                      <div>
                        {item.skills.length === 0 ? (
                          <p className="px-3 py-2 text-sm text-[var(--color-muted)]">
                            {t('skills.packageNoSkills')}
                          </p>
                        ) : (
                          visibleSkills.map((skill) => {
                            const row = rows[skill.name];
                            const skillFindings =
                              findingsBySkill.get(skill.name) ?? [];
                            return (
                              <div
                                key={skill.name}
                                className="border-t border-[var(--color-border)] first:border-t-0"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-sm font-medium">
                                      {skill.name}
                                    </span>
                                    {row?.content && (
                                      <Badge
                                        tone={
                                          row.content.level === 'docs'
                                            ? 'neutral'
                                            : 'medium'
                                        }
                                      >
                                        {t(
                                          `content.level.${row.content.level}` as MessageKey,
                                        )}
                                      </Badge>
                                    )}
                                    <span className="text-xs text-[var(--color-muted)]">
                                      {t(
                                        STATUS_KEYS[row?.status ?? 'unchecked'],
                                      )}
                                    </span>
                                    {row?.source && (
                                      <span className="text-xs text-[var(--color-muted)]">
                                        {t(
                                          row.source === 'snapshot'
                                            ? 'content.source.snapshot'
                                            : 'content.source.live',
                                        )}
                                      </span>
                                    )}
                                  </div>
                                  <Button
                                    variant="ghost"
                                    disabled={
                                      running ||
                                      busyKey === item.key ||
                                      busyName === skill.name
                                    }
                                    onClick={() => void reaudit(skill.name)}
                                  >
                                    <RefreshCw size={14} aria-hidden="true" />
                                    {t('content.recheck')}
                                  </Button>
                                </div>
                                {findingBody(row, skillFindings, false)}
                              </div>
                            );
                          })
                        )}
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}

          <p className="text-xs text-[var(--color-muted)]">
            {t('content.disclaimer')}
          </p>
        </>
      )}
    </div>
  );
}
