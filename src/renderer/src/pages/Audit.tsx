import { CONTENT_SCANNER_VERSION } from '@shared/content-policy';
import type {
  AuditInstalledResult,
  ContentAttention,
  ContentCapabilities,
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
  FileText,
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
import { PageHeader } from '../components/PageHeader';
import { SearchField } from '../components/SearchField';
import { Skeleton } from '../components/Skeleton';
import { useAuditAll } from '../hooks/useAuditAll';
import { useConsumeQueryParam } from '../hooks/useConsumeQueryParam';
import { countKey, formatDateTime, type MessageKey, useI18n } from '../i18n';
import { useInstalledData } from '../installed-store';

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

interface AuditConfigShape {
  content?: {
    failOn?: 'none' | 'review';
    trusted?: Record<string, string>;
  };
  [key: string]: unknown;
}

interface PreviewState {
  skill: string;
  file: string;
  line: number;
  loading: boolean;
  text?: string;
  truncated?: boolean;
  error?: string;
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

function riskScore(summary?: { review: number; notice: number; info: number }) {
  if (!summary) return 0;
  return summary.review * 100 + summary.notice * 10 + summary.info;
}

function capabilityItems(
  capabilities: ContentCapabilities,
  t: (key: MessageKey, params?: Record<string, string | number>) => string,
): string[] {
  return [
    capabilities.scripts > 0
      ? t('content.capability.scripts', { count: capabilities.scripts })
      : null,
    capabilities.hooks > 0
      ? t('content.capability.hooks', { count: capabilities.hooks })
      : null,
    capabilities.network ? t('content.capability.network') : null,
    capabilities.subprocess ? t('content.capability.subprocess') : null,
    capabilities.env ? t('content.capability.env') : null,
    capabilities.writes ? t('content.capability.writes') : null,
    capabilities.credentialPaths ? t('content.capability.credentials') : null,
  ].filter((item): item is string => Boolean(item));
}

export function Audit() {
  const { locale, t } = useI18n();
  const {
    data: installedData,
    error: installedError,
    reload: reloadInstalled,
  } = useInstalledData();
  const overview = installedData?.overview ?? null;
  const [configError, setConfigError] = useState<string | null>(null);
  const error = installedError ?? configError;
  const [items, setItems] = useState<AuditItem[] | null>(null);
  const [rows, setRows] = useState<Record<string, AuditRow>>({});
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
  const [trusted, setTrusted] = useState<Record<string, string>>({});
  const [trusting, setTrusting] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [openSkill, setOpenSkill] = useState<string | null>(null);
  const [openFinding, setOpenFinding] = useState<string | null>(null);
  const autoAll = useRef(false);
  const overviewSignatureRef = useRef<string | null>(null);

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

  const loadConfig = useCallback(async () => {
    setConfigError(null);
    try {
      const rawConfig =
        typeof api.getConfig === 'function'
          ? await Promise.resolve(api.getConfig()).catch(() => null)
          : null;
      const config = rawConfig as AuditConfigShape | null;
      const trustMap = config?.content?.trusted;
      setTrusted(
        trustMap && typeof trustMap === 'object' ? { ...trustMap } : {},
      );
    } catch (nextError) {
      setConfigError((nextError as Error).message);
    }
  }, []);

  useEffect(() => {
    void reloadInstalled();
    void loadConfig();
  }, [reloadInstalled, loadConfig]);

  useEffect(() => {
    if (!overview) return;
    const nextItems = buildItems(overview);
    // Revalidation yields a new object with identical content; keep view state unless content changed.
    const signature = JSON.stringify(
      nextItems.map((item) => ({
        key: item.key,
        name: item.name,
        version: item.version ?? null,
        skills: item.skills.map((skill) => [
          skill.name,
          skill.hash,
          skill.status,
          skill.content?.scannedAt ?? null,
          skill.content?.findings.length ?? 0,
          skill.updateAvailable ?? false,
        ]),
      })),
    );
    if (overviewSignatureRef.current === signature) return;
    overviewSignatureRef.current = signature;
    setRows(seedRows(overview));
    setItems(nextItems);
    setSelectedKey(null);
    setOpenSkill(null);
    setOpenFinding(null);
  }, [overview]);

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

  const isTrusted = (skill: InstalledSkill, content?: ContentProfile | null) =>
    Boolean(content?.contentHash) &&
    trusted[skill.name] === content?.contentHash;

  const toggleTrust = async (
    skill: InstalledSkill,
    content?: ContentProfile | null,
  ) => {
    const hash = content?.contentHash;
    if (
      !hash ||
      typeof api.getConfig !== 'function' ||
      typeof api.setConfig !== 'function'
    ) {
      return;
    }
    const currentlyTrusted = trusted[skill.name] === hash;
    setTrusting(skill.name);
    try {
      const raw = (await api.getConfig()) as AuditConfigShape;
      const nextTrusted = { ...(raw.content?.trusted ?? trusted) };
      if (currentlyTrusted) delete nextTrusted[skill.name];
      else nextTrusted[skill.name] = hash;
      await api.setConfig({
        ...raw,
        content: { ...(raw.content ?? {}), trusted: nextTrusted },
      });
      setTrusted(nextTrusted);
      toast.success(
        t(currentlyTrusted ? 'content.trustRemoved' : 'content.trustSaved'),
      );
    } catch (nextError) {
      toast.error((nextError as Error).message);
    } finally {
      setTrusting(null);
    }
  };

  const openPreview = async (skill: string, file: string, line: number) => {
    const readFile = api.readFile;
    if (typeof readFile !== 'function') {
      toast.info(t('content.filePreviewUnavailable'));
      return;
    }
    setPreview({ skill, file, line, loading: true });
    try {
      const result = await readFile({ name: skill, file });
      setPreview({
        skill,
        file,
        line,
        loading: false,
        text: result.text,
        truncated: result.truncated,
      });
    } catch (nextError) {
      setPreview({
        skill,
        file,
        line,
        loading: false,
        error: (nextError as Error).message,
      });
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
      .filter(findingMatches);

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

  const visibleViews = itemViews
    .filter(({ item, findings }) => {
      if (!needle) return true;
      if (item.name.toLowerCase().includes(needle)) return true;
      if (
        item.skills.some((skill) => skill.name.toLowerCase().includes(needle))
      ) {
        return true;
      }
      return findings.length > 0;
    })
    .sort((left, right) => {
      const score = riskScore(left.state.aggregate?.summary);
      const rightScore = riskScore(right.state.aggregate?.summary);
      if (rightScore !== score) return rightScore - score;
      return left.item.name.localeCompare(right.item.name);
    });

  const attentionViews = visibleViews.filter(
    ({ state }) => (state.aggregate?.summary.review ?? 0) > 0,
  );
  const otherViews = visibleViews.filter(
    ({ state }) => (state.aggregate?.summary.review ?? 0) === 0,
  );

  const groupedByFile = new Map<string, FindingWithContext[]>();
  for (const finding of matches) {
    const list = groupedByFile.get(finding.file) ?? [];
    list.push(finding);
    groupedByFile.set(finding.file, list);
  }
  const fileViews = [...groupedByFile.entries()]
    .map(([file, findings]) => ({
      key: `file:${file}`,
      file,
      findings,
      attentionCount: findings.filter((item) => item.attention === 'review')
        .length,
      noticeCount: findings.filter((item) => item.attention === 'notice')
        .length,
      infoCount: findings.filter((item) => item.attention === 'info').length,
    }))
    .sort((left, right) => {
      const leftScore =
        left.attentionCount * 100 + left.noticeCount * 10 + left.infoCount;
      const rightScore =
        right.attentionCount * 100 + right.noticeCount * 10 + right.infoCount;
      if (rightScore !== leftScore) return rightScore - leftScore;
      return left.file.localeCompare(right.file);
    });
  const attentionFiles = fileViews.filter((item) => item.attentionCount > 0);
  const otherFiles = fileViews.filter((item) => item.attentionCount === 0);

  const currentFileKey = (() => {
    if (group !== 'file') return null;
    return (
      fileViews.find((item) => item.key === selectedKey)?.key ??
      fileViews[0]?.key ??
      null
    );
  })();
  const currentFile =
    currentFileKey == null
      ? null
      : (fileViews.find((item) => item.key === currentFileKey) ?? null);

  const currentItemView = (() => {
    if (group !== 'package') return null;
    const ordered = [...attentionViews, ...otherViews];
    return (
      ordered.find((view) => view.item.key === selectedKey) ??
      ordered[0] ??
      null
    );
  })();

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
          acc.notice += state.aggregate?.summary.notice ?? 0;
          acc.info += state.aggregate?.summary.info ?? 0;
          return acc;
        },
        {
          checked: 0,
          unchecked: 0,
          failed: 0,
          scripts: 0,
          hooks: 0,
          review: 0,
          notice: 0,
          info: 0,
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
            <Button
              variant="secondary"
              onClick={() => {
                void reloadInstalled(true);
                void loadConfig();
              }}
            >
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

  const selectItem = (key: string) => {
    setSelectedKey(key);
    setOpenSkill(null);
    setOpenFinding(null);
  };

  const toggleSkill = (name: string) => {
    setOpenSkill((current) => (current === name ? null : name));
    setOpenFinding(null);
  };

  const toggleFinding = (key: string) => {
    setOpenFinding((current) => (current === key ? null : key));
  };

  const coverageNote = (content: ContentProfile | null | undefined) => {
    const coverage = content?.coverage;
    if (!coverage || coverage.filesTotal <= 0) return null;
    const skippedTitle = coverage.skipped
      .map(
        (item) =>
          `${item.file} (${t(`content.skip.${item.reason}` as MessageKey)})`,
      )
      .join('\n');
    return (
      <span
        className="text-xs text-[var(--color-muted)]"
        title={skippedTitle || undefined}
      >
        {t('content.coverage', {
          scanned: coverage.filesScanned,
          total: coverage.filesTotal,
        })}
        {coverage.filesSkipped > 0 && (
          <>
            {' · '}
            <span className="text-[var(--color-warning)]">
              {t('content.coverageSkipped', {
                count: coverage.filesSkipped,
              })}
            </span>
          </>
        )}
      </span>
    );
  };

  const omittedNote = (total?: number, shown = 0) => {
    const count = (total ?? shown) - shown;
    if (count <= 0) return null;
    return (
      <p className="px-3 py-2 text-xs text-[var(--color-muted)]">
        {t('content.omitted', { count })}
      </p>
    );
  };

  const riskBadges = (
    summary: { review: number; notice: number; info: number } | undefined,
  ) => {
    if (!summary) return null;
    return (
      <>
        {summary.review > 0 && (
          <Badge tone="medium">
            {t('content.attention.review')} {summary.review}
          </Badge>
        )}
        {summary.notice > 0 && (
          <Badge>
            {t('content.attention.notice')} {summary.notice}
          </Badge>
        )}
        {summary.info > 0 && (
          <Badge>
            {t('content.attention.info')} {summary.info}
          </Badge>
        )}
      </>
    );
  };

  const capabilityChips = (capabilities?: ContentCapabilities) => {
    if (!capabilities) return null;
    const items = capabilityItems(capabilities, t);
    if (items.length === 0) return null;
    return (
      <div className="mt-1.5 flex flex-wrap gap-1">
        {items.map((item) => (
          <span
            key={item}
            className="rounded-full border border-[var(--color-border)] px-1.5 py-0.5 text-[11px] text-[var(--color-muted)]"
          >
            {item}
          </span>
        ))}
      </div>
    );
  };

  const trustButton = (
    skill: InstalledSkill,
    content?: ContentProfile | null,
  ) => {
    if (!content?.contentHash) return null;
    const trustedNow = isTrusted(skill, content);
    return (
      <Button
        variant="ghost"
        size="sm"
        disabled={trusting === skill.name}
        title={t('content.trustNote')}
        onClick={() => void toggleTrust(skill, content)}
      >
        <ShieldCheck size={14} aria-hidden="true" />
        {trustedNow ? t('content.untrustVersion') : t('content.trustVersion')}
      </Button>
    );
  };

  const trustedBadge = (
    skill: InstalledSkill,
    content?: ContentProfile | null,
  ) => {
    if (!isTrusted(skill, content)) return null;
    return (
      <span title={t('content.trustNote')}>
        <Badge tone="low">{t('content.trustedBadge')}</Badge>
      </span>
    );
  };

  const findingDetail = (finding: FindingWithContext, showSkill: boolean) => (
    <div className="border-t border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-3 text-xs sm:px-9">
      <p className="text-sm text-[var(--color-ink)]">
        {t(`content.rule.${finding.ruleId}.message` as MessageKey)}
      </p>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[var(--color-muted)]">
        <span>{t(`content.category.${finding.category}` as MessageKey)}</span>
        <span>·</span>
        <span>{t(CONFIDENCE_KEYS[finding.confidence])}</span>
        <span>·</span>
        <span>{t(SCOPE_KEYS[finding.scope])}</span>
        {showSkill && (
          <>
            <span>·</span>
            <span>{finding.skill}</span>
          </>
        )}
      </div>
      {finding.snippet && (
        <pre className="mt-2 max-h-28 overflow-auto rounded-md bg-[var(--color-overlay)] px-2.5 py-2 font-mono text-xs whitespace-pre-wrap">
          {finding.snippet}
        </pre>
      )}
      <p className="mt-2 text-[var(--color-muted)]">
        {t(`content.rule.${finding.ruleId}.suggestion` as MessageKey)}
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => reveal(finding.skill, finding.file)}
        >
          <FolderOpen size={14} aria-hidden="true" />
          {t('content.reveal')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            void openPreview(finding.skill, finding.file, finding.line)
          }
        >
          <FileText size={14} aria-hidden="true" />
          {t('content.previewFile')}
        </Button>
      </div>
    </div>
  );

  const findingList = (
    row: AuditRow | undefined,
    findings: FindingWithContext[],
    showSkill: boolean,
    content?: ContentProfile | null,
  ) => {
    if (row?.error) {
      return (
        <p className="px-4 py-3 text-sm text-[var(--color-muted)]">
          {row.error}
        </p>
      );
    }
    if (!row?.content) {
      return (
        <p className="px-4 py-3 text-sm text-[var(--color-muted)]">
          {t('content.status.unchecked')}
        </p>
      );
    }
    if (findings.length === 0) {
      return (
        <p className="px-4 py-3 text-sm text-[var(--color-muted)]">
          {t(filtering ? 'content.noResultsTitle' : 'content.noFindings')}
        </p>
      );
    }
    return (
      <div className="overflow-hidden rounded-lg border border-[var(--color-border)]">
        <ul className="divide-y divide-[var(--color-border)]">
          {findings.map((finding) => {
            const key = `${finding.itemKey}:${finding.skill}:${finding.file}:${finding.line}:${finding.ruleId}`;
            const open = openFinding === key;
            return (
              <li key={key}>
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => toggleFinding(key)}
                  className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-left text-sm transition hover:bg-[var(--color-overlay)]"
                >
                  {open ? (
                    <ChevronDown
                      size={14}
                      className="shrink-0 text-[var(--color-muted)]"
                      aria-hidden="true"
                    />
                  ) : (
                    <ChevronRight
                      size={14}
                      className="shrink-0 text-[var(--color-muted)]"
                      aria-hidden="true"
                    />
                  )}
                  <Badge
                    tone={finding.attention === 'review' ? 'medium' : 'neutral'}
                  >
                    {t(ATTENTION_KEYS[finding.attention])}
                  </Badge>
                  <span className="min-w-0 flex-1 font-medium">
                    {t(`content.rule.${finding.ruleId}.title` as MessageKey)}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--color-muted)]">
                    {finding.file}
                    {finding.line > 0 ? `:${finding.line}` : ''}
                  </span>
                  {finding.occurrences && finding.occurrences > 1 && (
                    <span className="text-[11px] text-[var(--color-muted)]">
                      ×{finding.occurrences}
                    </span>
                  )}
                </button>
                {open && findingDetail(finding, showSkill)}
              </li>
            );
          })}
        </ul>
        {omittedNote(content?.totalFindings, content?.findings.length)}
      </div>
    );
  };

  const leftItemButton = (view: (typeof visibleViews)[number]) => {
    const { item, state } = view;
    const selected = currentItemView?.item.key === item.key;
    return (
      <button
        key={item.key}
        type="button"
        aria-pressed={selected}
        onClick={() => selectItem(item.key)}
        className={`w-full rounded-lg px-2.5 py-2 text-left transition ${
          selected
            ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent-soft-ink)]'
            : 'hover:bg-[var(--color-overlay)]'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-sm font-medium">{item.name}</span>
          <span className="flex shrink-0 flex-wrap justify-end gap-1">
            {riskBadges(state.aggregate?.summary)}
          </span>
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--color-muted)]">
          <span>{t(STATUS_KEYS[state.status])}</span>
          {item.version && <span>v{item.version}</span>}
          {item.kind === 'package' && (
            <span>
              {t(
                countKey(
                  'skills.packageSkillCount',
                  locale,
                  item.skills.length,
                ),
                { count: item.skills.length },
              )}
            </span>
          )}
          {state.source && (
            <span>
              {t(
                state.source === 'snapshot'
                  ? 'content.source.snapshot'
                  : 'content.source.live',
              )}
            </span>
          )}
        </div>
      </button>
    );
  };

  const leftFileButton = (entry: (typeof fileViews)[number]) => {
    const selected = currentFile?.key === entry.key;
    return (
      <button
        key={entry.key}
        type="button"
        aria-pressed={selected}
        onClick={() => selectItem(entry.key)}
        className={`w-full rounded-lg px-2.5 py-2 text-left transition ${
          selected
            ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent-soft-ink)]'
            : 'hover:bg-[var(--color-overlay)]'
        }`}
      >
        <p
          className="truncate font-mono text-xs font-medium"
          title={entry.file}
        >
          {entry.file}
        </p>
        <div className="mt-1 flex flex-wrap gap-1">
          {riskBadges({
            review: entry.attentionCount,
            notice: entry.noticeCount,
            info: entry.infoCount,
          })}
        </div>
      </button>
    );
  };

  const renderPackageSkill = (skill: InstalledSkill) => {
    const row = rows[skill.name];
    const isOpen = openSkill === skill.name;
    const skillFindings =
      (currentItemView?.findings ?? []).filter(
        (finding) => finding.skill === skill.name,
      ) ?? [];
    const oldResult =
      row?.content?.scannerVersion &&
      row.content.scannerVersion > 0 &&
      row.content.scannerVersion < CONTENT_SCANNER_VERSION;
    return (
      <div
        key={skill.name}
        className="overflow-hidden rounded-lg border border-[var(--color-border)]"
      >
        <button
          type="button"
          aria-expanded={isOpen}
          aria-label={t(
            isOpen ? 'content.collapseSkill' : 'content.expandSkill',
            { name: skill.name },
          )}
          onClick={() => toggleSkill(skill.name)}
          className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-left transition hover:bg-[var(--color-overlay)]"
        >
          {isOpen ? (
            <ChevronDown
              size={14}
              className="shrink-0 text-[var(--color-muted)]"
              aria-hidden="true"
            />
          ) : (
            <ChevronRight
              size={14}
              className="shrink-0 text-[var(--color-muted)]"
              aria-hidden="true"
            />
          )}
          <span className="font-medium">{skill.name}</span>
          {riskBadges(row?.content?.summary)}
          <span className="text-xs text-[var(--color-muted)]">
            {t(STATUS_KEYS[row?.status ?? 'unchecked'])}
          </span>
          {trustedBadge(skill, row?.content)}
        </button>
        {isOpen && (
          <div className="border-t border-[var(--color-border)] px-3 py-2.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                {capabilityChips(row?.content?.capabilities)}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {coverageNote(row?.content)}
                  {row?.source &&
                    t(
                      row.source === 'snapshot'
                        ? 'content.source.snapshot'
                        : 'content.source.live',
                    )}
                  {oldResult && (
                    <span className="text-xs text-[var(--color-warning)]">
                      {t('content.oldResult')}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {trustButton(skill, row?.content)}
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={
                    running ||
                    busyKey === currentItemView?.item.key ||
                    busyName === skill.name
                  }
                  onClick={() => void reaudit(skill.name)}
                >
                  <RefreshCw size={14} aria-hidden="true" />
                  {t('content.recheck')}
                </Button>
              </div>
            </div>
            <div className="mt-2">
              {findingList(row, skillFindings, false, row?.content)}
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderItemDetail = (view: (typeof visibleViews)[number]) => {
    const { item, state, findings } = view;
    const rowFor = (name: string) => rows[name];
    if (item.kind === 'local') {
      const skill = item.skills[0];
      if (!skill) return null;
      const row = rowFor(skill.name);
      const oldResult =
        row?.content?.scannerVersion &&
        row.content.scannerVersion > 0 &&
        row.content.scannerVersion < CONTENT_SCANNER_VERSION;
      return (
        <div className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold">{item.name}</h2>
                {riskBadges(row?.content?.summary)}
                <Badge
                  tone={row?.content?.level === 'docs' ? 'neutral' : 'medium'}
                >
                  {row?.content
                    ? t(`content.level.${row.content.level}` as MessageKey)
                    : t(STATUS_KEYS[row?.status ?? 'unchecked'])}
                </Badge>
                {trustedBadge(skill, row?.content)}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                {capabilityChips(row?.content?.capabilities)}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                {coverageNote(row?.content)}
                {row?.source &&
                  t(
                    row.source === 'snapshot'
                      ? 'content.source.snapshot'
                      : 'content.source.live',
                  )}
                {oldResult && (
                  <span className="text-xs text-[var(--color-warning)]">
                    {t('content.oldResult')}
                  </span>
                )}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {trustButton(skill, row?.content)}
              <Button
                variant="ghost"
                size="sm"
                disabled={running || busyName === skill.name}
                onClick={() => void reaudit(skill.name)}
              >
                <RefreshCw size={14} aria-hidden="true" />
                {t('content.recheck')}
              </Button>
            </div>
          </div>
          {findingList(row, findings, false, row?.content)}
        </div>
      );
    }
    const aggregate = state.aggregate;
    const oldResult =
      aggregate?.scannerVersion &&
      aggregate.scannerVersion > 0 &&
      aggregate.scannerVersion < CONTENT_SCANNER_VERSION;
    const packageNameMatches =
      Boolean(needle) && item.name.toLowerCase().includes(needle);
    const visibleSkills = item.skills.filter((skill) => {
      if (!needle || packageNameMatches) return true;
      if (skill.name.toLowerCase().includes(needle)) return true;
      return findings.some((finding) => finding.skill === skill.name);
    });
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold">{item.name}</h2>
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
              {riskBadges(aggregate?.summary)}
              <Badge tone={aggregate?.level === 'docs' ? 'neutral' : 'medium'}>
                {aggregate
                  ? t(`content.level.${aggregate.level}` as MessageKey)
                  : t(STATUS_KEYS[state.status])}
              </Badge>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
              {capabilityChips(aggregate?.capabilities)}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
              {coverageNote(
                item.skills.length === 1
                  ? rows[item.skills[0].name]?.content
                  : aggregate,
              )}
              {state.source &&
                t(
                  state.source === 'snapshot'
                    ? 'content.source.snapshot'
                    : 'content.source.live',
                )}
              {state.checkedSkills > 0 &&
                state.checkedSkills < item.skills.length &&
                t('content.skillProgress', {
                  checked: state.checkedSkills,
                  total: item.skills.length,
                })}
              {oldResult && (
                <span className="text-xs text-[var(--color-warning)]">
                  {t('content.oldResult')}
                </span>
              )}
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            disabled={
              running || busyKey === item.key || item.skills.length === 0
            }
            onClick={() => void reauditItem(item)}
          >
            <RefreshCw size={14} aria-hidden="true" />
            {t('content.recheckPackage')}
          </Button>
        </div>
        {item.skills.length === 0 ? (
          <p className="text-sm text-[var(--color-muted)]">
            {t('skills.packageNoSkills')}
          </p>
        ) : (
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-[var(--color-muted)]">
              {t('content.packageSkills')}
            </h3>
            {visibleSkills.map((skill) => renderPackageSkill(skill))}
          </div>
        )}
      </div>
    );
  };

  const renderFileDetail = () => {
    if (!currentFile) {
      return (
        <p className="text-sm text-[var(--color-muted)]">
          {t('content.noFindings')}
        </p>
      );
    }
    const row = rows[currentFile.findings[0]?.skill ?? ''];
    return (
      <div className="space-y-3">
        <div>
          <p className="text-xs font-semibold text-[var(--color-muted)]">
            {t('content.fileFindings')}
          </p>
          <h2 className="mt-1 break-all font-mono text-sm font-medium">
            {currentFile.file}
          </h2>
          <div className="mt-1 flex flex-wrap gap-1">
            {riskBadges({
              review: currentFile.attentionCount,
              notice: currentFile.noticeCount,
              info: currentFile.infoCount,
            })}
          </div>
        </div>
        {findingList(row, currentFile.findings, true, row?.content)}
      </div>
    );
  };

  const filterButtons: Array<{
    key: 'all' | ContentAttention;
    label: string;
    count: number;
  }> = [
    { key: 'all', label: t('content.groupAll'), count: allFindings.length },
    {
      key: 'review',
      label: t('content.attention.review'),
      count: totals.review,
    },
    {
      key: 'notice',
      label: t('content.attention.notice'),
      count: totals.notice,
    },
    { key: 'info', label: t('content.attention.info'), count: totals.info },
  ];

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
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-panel)] px-3 py-2 shadow-[var(--shadow-card)]">
            <div className="flex flex-wrap items-center gap-1.5">
              {filterButtons.map((filter) => {
                const active = attention === filter.key;
                return (
                  <button
                    key={filter.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setAttention(filter.key)}
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition ${
                      active
                        ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent-soft-ink)]'
                        : 'bg-[var(--color-overlay)] text-[var(--color-muted)] hover:text-[var(--color-ink)]'
                    }`}
                  >
                    {filter.label}
                    <span className="font-mono">{filter.count}</span>
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--color-muted)]">
              <span>
                {t('content.summaryScripts')}: {totals.scripts}
              </span>
              <span>
                {t('content.summaryHooks')}: {totals.hooks}
              </span>
              <span>
                {t('content.checkedSummary', {
                  checked: totals.checked,
                  unchecked: totals.unchecked,
                })}
              </span>
              {totals.failed > 0 && (
                <span className="text-[var(--color-warning)]">
                  {t(countKey('content.errorCount', locale, totals.failed), {
                    count: totals.failed,
                  })}
                </span>
              )}
              {sessionAt && (
                <span>
                  {t('content.sessionTime', {
                    time: formatDateTime(sessionAt, locale),
                  })}
                </span>
              )}
            </div>
          </div>

          {running && (
            <p className="text-sm text-[var(--color-muted)]">
              {t('content.progress', {
                done: progress.done,
                total: progress.total,
              })}
            </p>
          )}

          <Card className="p-0">
            <div className="grid min-h-[560px] grid-cols-1 md:grid-cols-[330px_minmax(0,1fr)]">
              <aside className="flex min-h-0 flex-col border-b border-[var(--color-border)] md:border-r md:border-b-0">
                <div className="space-y-2 border-b border-[var(--color-border)] p-3">
                  <SearchField
                    value={query}
                    onChange={setQuery}
                    placeholder={t('content.search')}
                  />
                  <details className="relative">
                    <summary className="flex h-8 w-fit cursor-pointer list-none items-center rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-2.5 text-xs">
                      {t('content.filtersMore')}
                    </summary>
                    <div className="absolute top-full left-0 z-30 mt-1 flex w-full min-w-56 flex-col gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] p-2 shadow-[var(--shadow-card)]">
                      <select
                        aria-label={t('content.groupBy')}
                        value={group}
                        onChange={(event) => {
                          setGroup(event.target.value as 'package' | 'file');
                          setSelectedKey(null);
                          setOpenSkill(null);
                          setOpenFinding(null);
                        }}
                        className="h-8 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-2 text-xs"
                      >
                        <option value="package">
                          {t('content.groupPackage')}
                        </option>
                        <option value="file">{t('content.groupFile')}</option>
                      </select>
                      <select
                        aria-label={t('content.filterConfidence')}
                        value={confidence}
                        onChange={(event) =>
                          setConfidence(
                            event.target.value as 'all' | ContentConfidence,
                          )
                        }
                        className="h-8 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-2 text-xs"
                      >
                        <option value="all">
                          {t('content.allConfidence')}
                        </option>
                        <option value="high">
                          {t('content.confidence.high')}
                        </option>
                        <option value="medium">
                          {t('content.confidence.medium')}
                        </option>
                        <option value="low">
                          {t('content.confidence.low')}
                        </option>
                      </select>
                      <select
                        aria-label={t('content.filterScope')}
                        value={scope}
                        onChange={(event) =>
                          setScope(event.target.value as 'all' | ContentScope)
                        }
                        className="h-8 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-2 text-xs"
                      >
                        <option value="all">{t('content.allScopes')}</option>
                        <option value="script">
                          {t('content.scope.script')}
                        </option>
                        <option value="hook">{t('content.scope.hook')}</option>
                        <option value="docs">{t('content.scope.docs')}</option>
                      </select>
                    </div>
                  </details>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto p-2">
                  {group === 'file' ? (
                    fileViews.length === 0 ? (
                      <p className="px-2 py-6 text-center text-xs text-[var(--color-muted)]">
                        {t('content.noItems')}
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {attentionFiles.length > 0 && (
                          <div className="space-y-1">
                            <p className="px-2 text-[11px] font-semibold text-[var(--color-warning)]">
                              {t('content.listAttention')}
                            </p>
                            {attentionFiles.map(leftFileButton)}
                          </div>
                        )}
                        {otherFiles.length > 0 && (
                          <div className="space-y-1">
                            <p className="px-2 text-[11px] font-semibold text-[var(--color-muted)]">
                              {t('content.listOthers')}
                            </p>
                            {otherFiles.map(leftFileButton)}
                          </div>
                        )}
                      </div>
                    )
                  ) : visibleViews.length === 0 ? (
                    <p className="px-2 py-6 text-center text-xs text-[var(--color-muted)]">
                      {t('content.noItems')}
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {attentionViews.length > 0 && (
                        <div className="space-y-1">
                          <p className="px-2 text-[11px] font-semibold text-[var(--color-warning)]">
                            {t('content.listAttention')}
                          </p>
                          {attentionViews.map(leftItemButton)}
                        </div>
                      )}
                      {otherViews.length > 0 && (
                        <div className="space-y-1">
                          <p className="px-2 text-[11px] font-semibold text-[var(--color-muted)]">
                            {t('content.listOthers')}
                          </p>
                          {otherViews.map(leftItemButton)}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </aside>
              <section className="min-w-0 p-4">
                {filtering && matches.length === 0 ? (
                  <EmptyState
                    icon={SearchX}
                    title={t('content.noResultsTitle')}
                    description={t('content.noResultsBody')}
                  />
                ) : group === 'file' ? (
                  renderFileDetail()
                ) : currentItemView ? (
                  renderItemDetail(currentItemView)
                ) : (
                  <p className="text-sm text-[var(--color-muted)]">
                    {t('content.noItems')}
                  </p>
                )}
              </section>
            </div>
          </Card>

          <p className="text-xs text-[var(--color-muted)]">
            {t('content.trustNote')}
          </p>
          <p className="text-xs text-[var(--color-muted)]">
            {t('content.disclaimer')}
          </p>
        </>
      )}

      {preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label={t('common.close')}
            className="absolute inset-0 bg-[var(--color-scrim)]"
            onClick={() => setPreview(null)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('content.filePreviewTitle')}
            className="relative flex max-h-[85vh] w-[min(880px,95vw)] flex-col overflow-hidden rounded-[var(--radius-card)] bg-[var(--color-panel)] shadow-[var(--shadow-card)]"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[var(--color-border)] px-4 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  {t('content.filePreviewTitle')}
                </p>
                <p className="mt-0.5 break-all font-mono text-xs text-[var(--color-muted)]">
                  {preview.skill} · {preview.file}
                </p>
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t('common.close')}
                title={t('common.close')}
                onClick={() => setPreview(null)}
              >
                <X size={16} aria-hidden="true" />
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-4 text-xs">
              {preview.loading ? (
                <div className="flex items-center gap-2 text-[var(--color-muted)]">
                  <RefreshCw
                    size={14}
                    className="animate-spin"
                    aria-hidden="true"
                  />
                  {t('content.checking')}
                </div>
              ) : preview.error ? (
                <p className="text-[var(--color-warning)]">
                  {t('content.filePreviewError')}: {preview.error}
                </p>
              ) : (
                <>
                  <pre className="overflow-x-auto font-mono text-xs leading-5">
                    {(preview.text ?? '').split(/\r?\n/).map((line, index) => {
                      const lineNumber = index + 1;
                      const active = lineNumber === preview.line;
                      return (
                        <div
                          key={lineNumber}
                          className={
                            active
                              ? 'bg-[var(--color-warning-soft)] text-[var(--color-warning-soft-ink)]'
                              : undefined
                          }
                        >
                          <span className="mr-3 inline-block w-9 text-right text-[var(--color-muted)] select-none">
                            {lineNumber}
                          </span>
                          {line}
                        </div>
                      );
                    })}
                  </pre>
                  {preview.truncated && (
                    <p className="mt-3 text-[var(--color-muted)]">
                      {t('content.filePreviewTruncated')}
                    </p>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
