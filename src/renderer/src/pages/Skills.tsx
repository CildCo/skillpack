import {
  filterInstalledOverview,
  type InstalledSort,
  sortInstalledOverview,
} from '@shared/installed';
import { invocationOptions } from '@shared/invocation';
import type {
  AuditInstalledResult,
  ContentProfile,
  InstalledPackage,
  InstalledPackageComponents,
  InstalledSkill,
  RegistryIndex,
  RegistryTranslations,
  RegistryUpdateStatus,
  RemoveSkillResult,
  SkillSource,
  UpdatePackageResult,
} from '@shared/ipc';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  ExternalLink,
  FolderOpen,
  Info,
  Languages,
  ListChecks,
  PackageOpen,
  Plus,
  RefreshCw,
  SearchX,
  SlidersHorizontal,
  Star,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { api } from '../api';
import { AsyncButton } from '../components/AsyncButton';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DetailPanel } from '../components/DetailPanel';
import { EmptyState } from '../components/EmptyState';
import { FilterToolbar } from '../components/FilterToolbar';
import { PageHeader } from '../components/PageHeader';
import {
  type RemovalReport,
  RemovalReportDialog,
} from '../components/RemovalReportDialog';
import { SearchField } from '../components/SearchField';
import { Skeleton } from '../components/Skeleton';
import { SkillRowActions } from '../components/SkillRowActions';
import { UpdateReportDialog } from '../components/UpdateReportDialog';
import { addFavorite, removeFavorite, useFavorites } from '../favorites-store';
import { useConsumeQueryParam } from '../hooks/useConsumeQueryParam';
import { countKey, formatDateTime, type MessageKey, useI18n } from '../i18n';
import { useInstalledData } from '../installed-store';
import {
  clearRegistryStatus,
  loadRegistryStatus,
  setRegistryIndex,
} from '../registry-store';
import {
  clearRegistryTranslations,
  loadRegistryTranslations,
} from '../translation-store';

type SyncOutcome = {
  name: string;
  targetId: string;
  ok: boolean;
  message: string;
};

type DetailState =
  | { kind: 'package'; id: string }
  | { kind: 'skill'; skill: InstalledSkill }
  | null;

type ConfirmState =
  | { kind: 'sync'; keys: string[] }
  | { kind: 'remove'; keys: string[] }
  | { kind: 'update'; keys: string[] }
  | null;

type StatusFilter = 'all' | 'ok' | 'drift' | 'updates';

function newUpdateJobId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `update-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

const packageKey = (id: string) => `pkg:${id}`;
const localKey = (name: string) => `local:${name}`;
const skillKey = (name: string) => `skill:${name}`;

function contentLabel(
  content: ContentProfile | undefined,
  t: ReturnType<typeof useI18n>['t'],
) {
  if (!content) return t('skills.unaudited');
  return t(`content.level.${content.level}` as MessageKey);
}

function sourceLine(pkg: InstalledPackage): string {
  if (!pkg.source.repo) return pkg.id;
  const path = pkg.source.path ? `/${pkg.source.path}` : '';
  const commit = pkg.source.commit ? ` @ ${pkg.source.commit.slice(0, 7)}` : '';
  return `${pkg.source.repo}${path}${commit}`;
}

function componentsSummary(
  components: InstalledPackageComponents,
  t: ReturnType<typeof useI18n>['t'],
): string {
  return t('skills.componentsSummary', {
    commands: components.commands,
    agents: components.agents,
    hooks: components.hooks.length,
  });
}

export function Skills() {
  const { locale, t } = useI18n();
  const {
    data: installedData,
    error,
    reload: reloadInstalled,
  } = useInstalledData();
  const overview = installedData?.overview ?? null;
  const targets = installedData?.targets ?? [];
  const [query, setQuery] = useState('');
  const [targetFilter, setTargetFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sort, setSort] = useState<InstalledSort>('name');
  const [selected, setSelected] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [manageMode, setManageMode] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [bulkError, setBulkError] = useState<string[]>([]);
  const [removeReport, setRemoveReport] = useState<RemovalReport[] | null>(
    null,
  );
  const [updateReport, setUpdateReport] = useState<
    UpdatePackageResult[] | null
  >(null);
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [detail, setDetail] = useState<DetailState>(null);
  const [detailSource, setDetailSource] = useState<SkillSource | null>(null);
  const [detailAudit, setDetailAudit] = useState<AuditInstalledResult | null>(
    null,
  );
  const [detailLoading, setDetailLoading] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const [translations, setTranslations] = useState<RegistryTranslations>({
    entries: {},
    skills: {},
  });
  const [indexUpdate, setIndexUpdate] = useState(false);
  const [indexRefreshing, setIndexRefreshing] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const favorites = useFavorites();
  const favoriteNames = new Set(
    favorites.map((favorite) => favorite.skillName),
  );
  const toggleFavorite = async (skill: InstalledSkill) => {
    const favorite = favoriteNames.has(skill.name);
    try {
      if (favorite) {
        await removeFavorite(skill.name);
        toast.success(t('favorites.removed', { name: skill.name }));
      } else {
        await addFavorite(skill.name);
        toast.success(t('favorites.added', { name: skill.name }));
      }
    } catch (favoriteError) {
      toast.error(
        t('favorites.saveFailed', {
          message: (favoriteError as Error).message,
        }),
      );
    }
  };

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null)
        window.clearTimeout(copyTimerRef.current);
    },
    [],
  );

  const copyInvocation = async (command: string) => {
    try {
      await api.copyText({ text: command });
      setCopied(command);
      toast.success(t('skills.copiedInvocation', { command }));
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied((current) => (current === command ? null : current));
      }, 1500);
    } catch (copyError) {
      toast.error((copyError as Error).message);
    }
  };

  const primaryCommand = (skill: InstalledSkill) =>
    invocationOptions(skill.targets, skill.name, locale)[0]?.command ??
    skill.name;

  const toggleManage = () => {
    if (manageMode) {
      setSelected([]);
      setManageMode(false);
      return;
    }
    setManageMode(true);
  };

  useEffect(() => {
    void reloadInstalled();
  }, [reloadInstalled]);

  useEffect(() => {
    let cancelled = false;
    const checkIndex = async () => {
      if (
        typeof api.getConfig !== 'function' ||
        typeof api.registryStatus !== 'function' ||
        typeof api.registryCheckUpdate !== 'function'
      ) {
        return;
      }
      try {
        const config = (await api.getConfig()) as {
          registry?: { updateCheck?: 'daily' | 'weekly' | 'off' };
        };
        const mode = config.registry?.updateCheck ?? 'daily';
        if (mode === 'off') return;
        const status = await loadRegistryStatus();
        if (!status?.configured) return;
        const interval = mode === 'daily' ? 24 : 7 * 24;
        const age = status.lastCheckedAt
          ? Date.now() - Date.parse(status.lastCheckedAt)
          : Number.POSITIVE_INFINITY;
        if (age > interval * 3_600_000) {
          const result =
            (await api.registryCheckUpdate()) as RegistryUpdateStatus;
          clearRegistryStatus();
          if (!cancelled) setIndexUpdate(Boolean(result.available));
        } else if (!cancelled && status.updateAvailable) {
          setIndexUpdate(true);
        }
      } catch {
        // Offline or registry unavailable; keep the local list usable.
      }
    };
    void checkIndex();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (locale !== 'zh-CN') return;
    void loadRegistryTranslations().then(setTranslations);
  }, [locale]);

  const refreshIndex = async () => {
    setIndexRefreshing(true);
    try {
      await api.registryRefresh();
      const nextIndex = (await api.registryIndex()) as RegistryIndex | null;
      setRegistryIndex(nextIndex);
      if (locale === 'zh-CN') {
        clearRegistryTranslations();
        void loadRegistryTranslations().then(setTranslations);
      }
      clearRegistryStatus();
      setIndexUpdate(false);
      toast.success(t('skills.indexRefreshed'));
      await reloadInstalled(true);
    } catch (refreshError) {
      toast.error((refreshError as Error).message);
    } finally {
      setIndexRefreshing(false);
    }
  };

  useConsumeQueryParam('status', (value) => {
    setStatusFilter(
      value === 'drift' || value === 'updates'
        ? (value as StatusFilter)
        : 'all',
    );
    setSelected([]);
  });

  const filtered = useMemo(() => {
    const base = overview ?? { packages: [], localSkills: [] };
    let matched = filterInstalledOverview(base, {
      query,
      target: targetFilter || undefined,
      status:
        statusFilter === 'all' || statusFilter === 'updates'
          ? undefined
          : statusFilter,
      translations,
    });
    if (statusFilter === 'updates') {
      matched = {
        packages: matched.packages.filter((pkg) => pkg.updateAvailable),
        localSkills: [],
      };
    }
    return sortInstalledOverview(matched, sort);
  }, [overview, query, targetFilter, statusFilter, sort, translations]);

  const findSkill = useCallback(
    (name: string): InstalledSkill | undefined => {
      if (!overview) return undefined;
      for (const pkg of overview.packages) {
        const found = pkg.skills.find((skill) => skill.name === name);
        if (found) return found;
      }
      return overview.localSkills.find((skill) => skill.name === name);
    },
    [overview],
  );

  const resolveSkills = useCallback(
    (keys: string[]): InstalledSkill[] => {
      const map = new Map<string, InstalledSkill>();
      for (const key of keys) {
        if (key.startsWith('pkg:')) {
          const pkg = overview?.packages.find(
            (item) => packageKey(item.id) === key,
          );
          for (const skill of pkg?.skills ?? []) map.set(skill.name, skill);
        } else if (key.startsWith('local:')) {
          const name = key.slice('local:'.length);
          const skill = overview?.localSkills.find(
            (item) => item.name === name,
          );
          if (skill) map.set(skill.name, skill);
        } else if (key.startsWith('skill:')) {
          const skill = findSkill(key.slice('skill:'.length));
          if (skill) map.set(skill.name, skill);
        }
      }
      return [...map.values()];
    },
    [findSkill, overview],
  );

  const resolvePackages = useCallback(
    (keys: string[]): InstalledPackage[] =>
      keys
        .filter((key) => key.startsWith('pkg:'))
        .map((key) =>
          overview?.packages.find((pkg) => packageKey(pkg.id) === key),
        )
        .filter((pkg): pkg is InstalledPackage => Boolean(pkg)),
    [overview],
  );

  const visibleKeys = useMemo(
    () => [
      ...filtered.packages.map((pkg) => packageKey(pkg.id)),
      ...filtered.localSkills.map((skill) => localKey(skill.name)),
    ],
    [filtered],
  );

  const allSelected =
    visibleKeys.length > 0 &&
    visibleKeys.every((key) => selected.includes(key));

  const toggle = (key: string) => {
    setSelected((current) =>
      current.includes(key)
        ? current.filter((item) => item !== key)
        : [...current, key],
    );
  };

  const toggleAll = () => {
    if (allSelected) {
      setSelected((current) =>
        current.filter((key) => !visibleKeys.includes(key)),
      );
    } else {
      setSelected((current) => [...new Set([...current, ...visibleKeys])]);
    }
  };

  const toggleExpanded = (id: string) =>
    setExpanded((current) => ({
      ...current,
      [id]: !(current[id] ?? false),
    }));

  const openPackageDetail = (pkg: InstalledPackage) => {
    setDetail({ kind: 'package', id: pkg.id });
    setDetailSource(null);
    setDetailAudit(null);
    setDetailLoading(false);
  };

  const openSkillDetail = async (skill: InstalledSkill) => {
    setDetail({ kind: 'skill', skill });
    setDetailSource(null);
    setDetailAudit(null);
    setDetailLoading(true);
    try {
      const [source, audit] = await Promise.allSettled([
        api.inspect(skill.sourcePath),
        api.auditInstalled({ name: skill.name }),
      ]);
      if (source.status === 'fulfilled') {
        setDetailSource(source.value as SkillSource);
      }
      if (audit.status === 'fulfilled') {
        setDetailAudit(audit.value as AuditInstalledResult);
      }
    } finally {
      setDetailLoading(false);
    }
  };

  const keyForSkill = (
    skill: InstalledSkill,
    selectedKeys: string[],
  ): string => {
    if (selectedKeys.includes(skillKey(skill.name))) {
      return skillKey(skill.name);
    }
    if (skill.source.kind === 'local') return localKey(skill.name);
    const pkg = overview?.packages.find((item) =>
      item.skills.some((child) => child.name === skill.name),
    );
    if (pkg && selectedKeys.includes(packageKey(pkg.id))) {
      return packageKey(pkg.id);
    }
    return skillKey(skill.name);
  };

  const runSync = async (skillsToSync: InstalledSkill[], keys?: string[]) => {
    if (skillsToSync.length === 0) return;
    setPending(true);
    setBulkError([]);
    try {
      const results = (await api.sync({
        skills: skillsToSync.map((skill) => ({
          name: skill.name,
          targetIds: skill.targets,
        })),
      })) as SyncOutcome[];
      const failed = results.filter((result) => !result.ok);
      setBulkError(failed.map((result) => `${result.name}: ${result.message}`));
      if (keys) {
        const failedNames = new Set(failed.map((result) => result.name));
        const failedKeys = new Set<string>();
        for (const skill of skillsToSync) {
          if (failedNames.has(skill.name)) {
            failedKeys.add(keyForSkill(skill, keys));
          }
        }
        setSelected([...failedKeys]);
      }
      if (failed.length > 0) {
        toast.error(t('skills.syncFailed'));
      } else {
        toast.success(
          t('skills.synced', {
            name: skillsToSync.map((skill) => skill.name).join(', '),
          }),
        );
      }
      await reloadInstalled(true);
    } catch (syncError) {
      setBulkError([(syncError as Error).message]);
      toast.error((syncError as Error).message);
    } finally {
      setPending(false);
    }
  };

  const runUpdate = async (packagesToUpdate: InstalledPackage[]) => {
    if (packagesToUpdate.length === 0) return;
    if (typeof api.skillsUpdate !== 'function') {
      toast.error(t('common.unknown'));
      return;
    }
    setPending(true);
    setBulkError([]);
    const reports: UpdatePackageResult[] = [];
    const errors: string[] = [];
    for (const pkg of packagesToUpdate) {
      try {
        const result = (await api.skillsUpdate({
          packageId: pkg.id,
          confirmRisks: true,
          confirmContent: true,
          jobId: newUpdateJobId(),
        })) as UpdatePackageResult;
        reports.push(result);
        if (!result.ok) {
          errors.push(`${pkg.name}: ${t('skills.updateResultFailed')}`);
        }
      } catch (updateError) {
        const message = (updateError as Error).message;
        errors.push(`${pkg.name}: ${message}`);
        reports.push({
          packageId: pkg.id,
          name: pkg.name,
          ok: false,
          updated: 0,
          skipped: 0,
          failed: 1,
          skills: [],
          warnings: [message],
          cacheCleaned: [],
        });
      }
    }
    setBulkError(errors);
    if (reports.length > 0) setUpdateReport(reports);
    if (errors.length > 0) {
      toast.error(t('skills.updateFailed'));
    } else {
      toast.success(
        t('skills.updateDone') +
          (reports.length === 1 ? `: ${reports[0].name}` : ''),
      );
    }
    await reloadInstalled(true);
    setPending(false);
  };

  const runRemove = async (keys: string[]) => {
    const skillsToRemove = resolveSkills(keys);
    const packagesToRemove = keys
      .filter((key) => key.startsWith('pkg:'))
      .map((key) =>
        overview?.packages.find((pkg) => packageKey(pkg.id) === key),
      )
      .filter((pkg): pkg is InstalledPackage => Boolean(pkg));
    if (skillsToRemove.length === 0 && packagesToRemove.length === 0) return;

    setPending(true);
    setBulkError([]);
    const failedKeys = new Set<string>();
    const errors: string[] = [];
    const reports: RemovalReport[] = [];
    for (const skill of skillsToRemove) {
      try {
        const result = (await api.remove({
          name: skill.name,
          targetIds: skill.targets,
          yes: true,
        })) as RemoveSkillResult | undefined;
        if (
          result &&
          typeof result === 'object' &&
          Array.isArray(result.targets)
        ) {
          const failed = result.targets.filter((item) => !item.ok);
          reports.push({
            name: skill.name,
            ok: result.ok,
            targets: result.targets,
            warnings: result.warnings ?? [],
            cacheCleaned: result.cacheCleaned ?? [],
          });
          if (!result.ok) {
            errors.push(
              `${skill.name}: ${
                failed
                  .map((item) => `${item.targetId}: ${item.message}`)
                  .join('; ') || 'remove failed'
              }`,
            );
            failedKeys.add(keyForSkill(skill, keys));
          }
        }
      } catch (removeError) {
        const message = (removeError as Error).message;
        errors.push(`${skill.name}: ${message}`);
        failedKeys.add(keyForSkill(skill, keys));
        reports.push({
          name: skill.name,
          ok: false,
          targets: [],
          warnings: [],
          cacheCleaned: [],
          error: message,
        });
      }
    }
    for (const pkg of packagesToRemove) {
      if (!pkg.components) continue;
      try {
        const result = (await api.registryRemoveComponents({
          packageId: pkg.id,
        })) as
          | {
              removed: number;
              hooksRemoved?: boolean;
              runtimeRemoved?: boolean;
              warnings?: string[];
            }
          | undefined;
        if (
          result &&
          ('hooksRemoved' in result ||
            'runtimeRemoved' in result ||
            (result.warnings?.length ?? 0) > 0)
        ) {
          reports.push({
            name: pkg.name,
            ok: true,
            targets: [],
            warnings: result.warnings ?? [],
            cacheCleaned: [],
          });
        }
      } catch (removeError) {
        const message = (removeError as Error).message;
        errors.push(`${pkg.name}: ${message}`);
        failedKeys.add(packageKey(pkg.id));
        reports.push({
          name: pkg.name,
          ok: false,
          targets: [],
          warnings: [],
          cacheCleaned: [],
          error: message,
        });
      }
    }
    setBulkError(errors);
    setSelected([...failedKeys]);
    if (reports.length > 0) setRemoveReport(reports);
    if (errors.length > 0) {
      toast.error(t('skills.removeFailed'));
    } else {
      const names = keys.map((key) => {
        if (key.startsWith('pkg:')) {
          return (
            overview?.packages.find((pkg) => packageKey(pkg.id) === key)
              ?.name ?? key.slice('pkg:'.length)
          );
        }
        return key.slice(key.indexOf(':') + 1);
      });
      toast.success(t('skills.removed', { name: names.join(', ') }));
    }
    if (detail?.kind === 'package') {
      const key = packageKey(detail.id);
      if (keys.includes(key) && !failedKeys.has(key)) setDetail(null);
    } else if (detail?.kind === 'skill') {
      const removedSkill = skillsToRemove.find(
        (skill) => skill.name === detail.skill.name,
      );
      if (removedSkill) {
        const skillFailed = failedKeys.has(keyForSkill(removedSkill, keys));
        if (!skillFailed) setDetail(null);
      }
    }
    await reloadInstalled(true);
    setPending(false);
  };

  const requestSyncForKeys = (keys: string[]) => {
    const skillsToSync = resolveSkills(keys);
    if (skillsToSync.length === 0) return;
    if (skillsToSync.some((skill) => skill.status === 'drift')) {
      setConfirm({ kind: 'sync', keys });
      return;
    }
    void runSync(skillsToSync, keys);
  };

  const requestSync = () => requestSyncForKeys(selected);

  const confirmDescription = () => {
    if (!confirm) return '';
    if (confirm.kind === 'sync') {
      const drift = resolveSkills(confirm.keys).filter(
        (skill) => skill.status === 'drift',
      ).length;
      return drift > 0
        ? t('skills.syncDriftWarning', { count: drift })
        : t('skills.syncManyTitle');
    }
    if (confirm.kind === 'update') {
      const packages = resolvePackages(confirm.keys);
      const names = packages.map((pkg) => pkg.name);
      const needsWarning = packages.some(
        (pkg) => pkg.updateRisky || pkg.updateRequiresContentConfirmation,
      );
      const base = t('skills.updateConfirmBody', {
        name: names.join(', '),
      });
      return needsWarning ? `${base} ${t('skills.updateRiskNote')}` : base;
    }
    let base: string;
    if (confirm.keys.length === 1 && confirm.keys[0].startsWith('pkg:')) {
      const pkg = overview?.packages.find(
        (item) => packageKey(item.id) === confirm.keys[0],
      );
      base = pkg
        ? t('skills.removePackageBody', {
            name: pkg.name,
            skills: pkg.skills.length,
          })
        : '';
    } else if (confirm.keys.length === 1) {
      const skill = resolveSkills(confirm.keys)[0];
      const targetLabels = (skill?.targets ?? []).map(
        (targetId) =>
          targets.find((target) => target.id === targetId)?.name ?? targetId,
      );
      const name =
        skill?.name ?? confirm.keys[0].slice(confirm.keys[0].indexOf(':') + 1);
      base =
        targetLabels.length > 0
          ? t('skills.confirmRemove', {
              name,
              targets: targetLabels.join(', '),
            })
          : t('skills.removeTitle');
    } else {
      const names = confirm.keys.map((key) => {
        if (key.startsWith('pkg:')) {
          return (
            overview?.packages.find((pkg) => packageKey(pkg.id) === key)
              ?.name ?? key
          );
        }
        return key.slice(key.indexOf(':') + 1);
      });
      base = t('skills.removeManyBody', { names: names.join(', ') });
    }
    return `${base} ${t('skills.removeNote')}`.trim();
  };

  const confirmTitle = () => {
    if (!confirm) return '';
    if (confirm.kind === 'sync') return t('skills.syncManyTitle');
    if (confirm.kind === 'update') {
      return confirm.keys.length === 1
        ? t('skills.updatePackage')
        : t('skills.updateManyTitle');
    }
    if (confirm.keys.length === 1) {
      return confirm.keys[0].startsWith('pkg:')
        ? t('skills.removePackageTitle')
        : t('skills.removeTitle');
    }
    return t('skills.removeManyTitle');
  };

  if (error) {
    return (
      <div className="space-y-4">
        <PageHeader title={t('nav.skills')} />
        <EmptyState
          icon={TriangleAlert}
          title={t('common.loadFailed')}
          description={error}
          action={
            <Button
              variant="secondary"
              onClick={() => void reloadInstalled(true)}
            >
              <RefreshCw size={16} aria-hidden="true" />
              {t('common.retry')}
            </Button>
          }
        />
      </div>
    );
  }

  if (!overview) return <Skeleton className="h-40 w-full" />;

  const hasAny =
    overview.packages.length > 0 || overview.localSkills.length > 0;
  const hasFiltered =
    filtered.packages.length > 0 || filtered.localSkills.length > 0;
  const detailPackage =
    detail?.kind === 'package'
      ? (overview.packages.find((pkg) => pkg.id === detail.id) ?? null)
      : null;
  const detailSkill =
    detail?.kind === 'skill'
      ? (findSkill(detail.skill.name) ?? detail.skill)
      : null;
  const detailOpen = Boolean(detailPackage || detailSkill);
  const showTranslated = locale === 'zh-CN' && !showOriginal;
  const targetName = (targetId: string) =>
    targets.find((target) => target.id === targetId)?.name ?? targetId;
  const packageDescription = (pkg: InstalledPackage) =>
    showTranslated
      ? (translations.entries[pkg.id] ?? pkg.description)
      : pkg.description;
  const skillDescription = (skill: InstalledSkill) => {
    if (showTranslated && skill.registrySkillId) {
      return translations.skills[skill.registrySkillId] ?? skill.description;
    }
    return skill.description;
  };
  const hasTranslations = overview.packages.some(
    (pkg) =>
      Boolean(translations.entries[pkg.id]) ||
      pkg.skills.some(
        (skill) =>
          Boolean(skill.registrySkillId) &&
          Boolean(translations.skills[skill.registrySkillId as string]),
      ),
  );
  const activeFilterCount =
    (targetFilter ? 1 : 0) +
    (statusFilter !== 'all' ? 1 : 0) +
    (sort !== 'name' ? 1 : 0);
  const updatablePackages = overview.packages.filter(
    (pkg) => pkg.updateAvailable,
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('nav.skills')}
        description={t('skills.subtitle')}
        actions={
          <div className="flex items-center gap-1">
            {updatablePackages.length > 0 && (
              <Button
                variant="secondary"
                disabled={pending}
                onClick={() =>
                  setConfirm({
                    kind: 'update',
                    keys: updatablePackages.map((pkg) => packageKey(pkg.id)),
                  })
                }
              >
                <RefreshCw size={16} aria-hidden="true" />
                {t('skills.updateAll')} ({updatablePackages.length})
              </Button>
            )}
            <Button
              variant={manageMode ? 'primary' : 'secondary'}
              onClick={toggleManage}
            >
              {manageMode ? (
                <Check size={16} aria-hidden="true" />
              ) : (
                <ListChecks size={16} aria-hidden="true" />
              )}
              {manageMode ? t('skills.manageDone') : t('skills.manage')}
            </Button>
            {locale === 'zh-CN' && hasTranslations && (
              <Button
                variant="secondary"
                title={t('translation.note')}
                onClick={() => setShowOriginal((current) => !current)}
              >
                <Languages size={16} aria-hidden="true" />
                {showOriginal
                  ? t('translation.showChinese')
                  : t('translation.showOriginal')}
              </Button>
            )}
            <Link to="/skills/add">
              <Button variant="primary">
                <Plus size={16} aria-hidden="true" />
                {t('skills.add')}
              </Button>
            </Link>
          </div>
        }
      />

      {indexUpdate && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-3 py-2 text-sm"
        >
          <span>{t('skills.indexUpdateBanner')}</span>
          <Button
            variant="soft"
            size="sm"
            disabled={indexRefreshing}
            onClick={() => void refreshIndex()}
          >
            <RefreshCw
              size={14}
              aria-hidden="true"
              className={indexRefreshing ? 'animate-spin' : undefined}
            />
            {t('skills.refreshIndex')}
          </Button>
        </div>
      )}

      <FilterToolbar
        selection={
          manageMode && selected.length > 0 ? (
            <>
              <span>
                {t(countKey('skills.selected', locale, selected.length), {
                  count: selected.length,
                })}
              </span>
              <span className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  disabled={pending}
                  onClick={requestSync}
                >
                  <RefreshCw size={16} aria-hidden="true" />
                  {t('skills.syncSelected')}
                </Button>
                <Button
                  variant="danger"
                  disabled={pending}
                  onClick={() => setConfirm({ kind: 'remove', keys: selected })}
                >
                  <Trash2 size={16} aria-hidden="true" />
                  {t('skills.removeSelected')}
                </Button>
                <Button
                  variant="ghost"
                  disabled={pending}
                  onClick={() => setSelected([])}
                >
                  <X size={16} aria-hidden="true" />
                  {t('skills.clearSelection')}
                </Button>
              </span>
            </>
          ) : undefined
        }
      >
        <div className="w-full sm:w-64">
          <SearchField
            value={query}
            onChange={(value) => {
              setQuery(value);
              setSelected([]);
            }}
            placeholder={t('skills.search')}
          />
        </div>
        <Button
          variant="secondary"
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen((current) => !current)}
        >
          <SlidersHorizontal size={14} aria-hidden="true" />
          {t('skills.filters')}
          {activeFilterCount > 0 && (
            <span className="rounded-full bg-[var(--color-overlay)] px-1.5 text-xs">
              {activeFilterCount}
            </span>
          )}
        </Button>
        {manageMode && visibleKeys.length > 0 && (
          <label className="flex items-center gap-2 text-xs text-[var(--color-muted)]">
            <input
              type="checkbox"
              aria-label={t('skills.selectAll')}
              checked={allSelected}
              onChange={toggleAll}
            />
            {t('skills.selectAll')}
          </label>
        )}
      </FilterToolbar>

      {filtersOpen && (
        <div className="flex flex-wrap items-end gap-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] p-3">
          <div className="flex flex-col gap-1">
            <span className="text-xs text-[var(--color-muted)]">
              {t('skills.filterTarget')}
            </span>
            <select
              aria-label={t('skills.filterTarget')}
              value={targetFilter}
              onChange={(event) => {
                setTargetFilter(event.target.value);
                setSelected([]);
              }}
              className="h-9 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-2 text-sm"
            >
              <option value="">{t('skills.allTargets')}</option>
              {targets.map((target) => (
                <option key={target.id} value={target.id}>
                  {target.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-xs text-[var(--color-muted)]">
              {t('skills.filterStatus')}
            </span>
            <select
              aria-label={t('skills.filterStatus')}
              value={statusFilter}
              onChange={(event) => {
                setStatusFilter(event.target.value as StatusFilter);
                setSelected([]);
              }}
              className="h-9 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-2 text-sm"
            >
              <option value="all">{t('skills.allStatuses')}</option>
              <option value="ok">{t('skills.status.ok')}</option>
              <option value="drift">{t('skills.status.drift')}</option>
              <option value="updates">{t('skills.filterUpdates')}</option>
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-xs text-[var(--color-muted)]">
              {t('skills.sort')}
            </span>
            <select
              aria-label={t('skills.sort')}
              value={sort}
              onChange={(event) => setSort(event.target.value as InstalledSort)}
              className="h-9 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-2 text-sm"
            >
              <option value="name">{t('skills.sortName')}</option>
              <option value="installed">{t('skills.sortInstalled')}</option>
              <option value="status">{t('skills.sortStatus')}</option>
            </select>
          </div>
        </div>
      )}

      {bulkError.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-[var(--color-danger)]/30 bg-[var(--color-danger)]/5 px-3 py-2 text-sm text-[var(--color-danger)]"
        >
          <ul className="space-y-1">
            {bulkError.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </div>
      )}

      {!hasAny ? (
        <EmptyState
          icon={PackageOpen}
          title={t('skills.emptyTitle')}
          description={t('skills.emptyBody')}
          action={
            <div className="flex gap-2">
              <Link to="/discover">
                <Button variant="primary">
                  <Compass size={16} aria-hidden="true" />
                  {t('nav.discover')}
                </Button>
              </Link>
              <Link to="/skills/add">
                <Button variant="secondary">
                  <Plus size={16} aria-hidden="true" />
                  {t('skills.add')}
                </Button>
              </Link>
            </div>
          }
        />
      ) : !hasFiltered ? (
        <EmptyState
          icon={SearchX}
          title={t('skills.emptyFilteredTitle')}
          description={t('skills.emptyFilteredBody')}
          action={
            <Button
              variant="secondary"
              onClick={() => {
                setQuery('');
                setTargetFilter('');
                setStatusFilter('all');
              }}
            >
              <X size={16} aria-hidden="true" />
              {t('common.clearSearch')}
            </Button>
          }
        />
      ) : (
        <div className="space-y-4">
          {filtered.packages.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-medium text-[var(--color-muted)]">
                {t('skills.packagesSection', {
                  count: filtered.packages.length,
                })}
              </h2>
              {filtered.packages.map((pkg) => {
                const isOpen = expanded[pkg.id] ?? false;
                const key = packageKey(pkg.id);
                const skillCountLabel =
                  pkg.totalSkills && pkg.totalSkills > pkg.skills.length
                    ? t('skills.packagePartial', {
                        installed: pkg.skills.length,
                        total: pkg.totalSkills,
                      })
                    : t(
                        countKey(
                          'skills.packageSkillCount',
                          locale,
                          pkg.skills.length,
                        ),
                        { count: pkg.skills.length },
                      );
                const packageTargets = pkg.targets.map(targetName).join(', ');
                return (
                  <div
                    key={pkg.id}
                    className="rounded-[var(--radius-card)] bg-[var(--color-panel)] shadow-[var(--shadow-card)]"
                  >
                    <div className="flex items-start gap-2 p-2">
                      {manageMode && (
                        <input
                          type="checkbox"
                          aria-label={t('skills.selectPackage', {
                            name: pkg.name,
                          })}
                          checked={selected.includes(key)}
                          onChange={() => toggle(key)}
                          className="ml-2 mt-2.5"
                        />
                      )}
                      <button
                        type="button"
                        aria-label={
                          isOpen
                            ? t('skills.collapse', { name: pkg.name })
                            : t('skills.expand', { name: pkg.name })
                        }
                        aria-expanded={isOpen}
                        onClick={() => toggleExpanded(pkg.id)}
                        className="flex min-w-0 flex-1 items-start gap-2 rounded-lg p-2 text-left hover:bg-[var(--color-overlay)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]"
                      >
                        <span className="mt-0.5 shrink-0 text-[var(--color-muted)]">
                          {isOpen ? (
                            <ChevronDown size={16} aria-hidden="true" />
                          ) : (
                            <ChevronRight size={16} aria-hidden="true" />
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{pkg.name}</span>
                            {pkg.version && (
                              <span className="text-xs text-[var(--color-muted)]">
                                v{pkg.version}
                              </span>
                            )}
                            {pkg.status !== 'ok' && (
                              <Badge tone="medium">
                                {t(`skills.status.${pkg.status}` as MessageKey)}
                              </Badge>
                            )}
                            {pkg.updateAvailable && (
                              <Badge tone="medium">
                                {t('skills.badgeUpdate')}
                              </Badge>
                            )}
                          </span>
                          {packageDescription(pkg) && (
                            <span className="mt-1 line-clamp-2 block text-xs text-[var(--color-muted)]">
                              {packageDescription(pkg)}
                            </span>
                          )}
                          <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--color-muted)]">
                            {packageTargets && <span>{packageTargets}</span>}
                            {packageTargets && <span>·</span>}
                            <span>{skillCountLabel}</span>
                          </span>
                        </span>
                      </button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="mt-1 shrink-0"
                        aria-label={t('skills.viewPackageDetails', {
                          name: pkg.name,
                        })}
                        title={t('skills.viewPackageDetails', {
                          name: pkg.name,
                        })}
                        onClick={() => openPackageDetail(pkg)}
                      >
                        <Info size={16} aria-hidden="true" />
                      </Button>
                    </div>
                    {isOpen && (
                      <div className="border-t border-[var(--color-border)] px-4 pb-3 pt-2">
                        {pkg.skills.length === 0 ? (
                          <p className="text-sm text-[var(--color-muted)]">
                            {t('skills.packageNoSkills')}
                          </p>
                        ) : (
                          <div className="space-y-1">
                            {pkg.skills.map((skill) => {
                              const command = primaryCommand(skill);
                              const skillTargets = skill.targets
                                .map(targetName)
                                .join(', ');
                              return (
                                // biome-ignore lint/a11y/useSemanticElements: the row also hosts the details button and invocation menu
                                <div
                                  key={skill.name}
                                  role="button"
                                  tabIndex={0}
                                  aria-label={t('skills.copyInvocation', {
                                    name: skill.name,
                                    command,
                                  })}
                                  onClick={() => void copyInvocation(command)}
                                  onKeyDown={(event) => {
                                    if (event.target !== event.currentTarget) {
                                      return;
                                    }
                                    if (
                                      event.key === 'Enter' ||
                                      event.key === ' '
                                    ) {
                                      event.preventDefault();
                                      void copyInvocation(command);
                                    }
                                  }}
                                  className="flex cursor-pointer items-start justify-between gap-3 rounded-md px-2 py-2 hover:bg-[var(--color-overlay)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex min-h-7 flex-wrap items-center gap-2">
                                      <span className="font-medium">
                                        {skill.name}
                                      </span>
                                      {skill.status !== 'ok' && (
                                        <Badge tone="medium">
                                          {t(
                                            `skills.status.${skill.status}` as MessageKey,
                                          )}
                                        </Badge>
                                      )}
                                      {skill.updateAvailable && (
                                        <Badge tone="medium">
                                          {t('skills.badgeUpdate')}
                                        </Badge>
                                      )}
                                      {skillTargets && (
                                        <span className="text-xs text-[var(--color-muted)]">
                                          {skillTargets}
                                        </span>
                                      )}
                                    </div>
                                    {skillDescription(skill) && (
                                      <p className="mt-1 line-clamp-2 text-xs text-[var(--color-muted)]">
                                        {skillDescription(skill)}
                                      </p>
                                    )}
                                  </div>
                                  <SkillRowActions
                                    skill={skill}
                                    favorite={favoriteNames.has(skill.name)}
                                    copied={copied}
                                    targetName={targetName}
                                    onCopy={copyInvocation}
                                    onToggleFavorite={toggleFavorite}
                                    onOpenDetail={openSkillDetail}
                                  />
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          )}

          {filtered.localSkills.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-medium text-[var(--color-muted)]">
                {t('skills.localSection', {
                  count: filtered.localSkills.length,
                })}
              </h2>
              {filtered.localSkills.map((skill) => {
                const key = localKey(skill.name);
                const command = primaryCommand(skill);
                const skillTargets = skill.targets.map(targetName).join(', ');
                return (
                  // biome-ignore lint/a11y/useSemanticElements: the row also hosts the checkbox, details button and invocation menu
                  <div
                    key={skill.name}
                    role="button"
                    tabIndex={0}
                    aria-label={t('skills.copyInvocation', {
                      name: skill.name,
                      command,
                    })}
                    onClick={() => void copyInvocation(command)}
                    onKeyDown={(event) => {
                      if (event.target !== event.currentTarget) return;
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        void copyInvocation(command);
                      }
                    }}
                    className="flex cursor-pointer items-start justify-between gap-4 rounded-[var(--radius-card)] bg-[var(--color-panel)] p-4 shadow-[var(--shadow-card)] hover:bg-[var(--color-overlay)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      {manageMode && (
                        <input
                          type="checkbox"
                          aria-label={t('skills.selectSkill', {
                            name: skill.name,
                          })}
                          checked={selected.includes(key)}
                          onClick={(event) => event.stopPropagation()}
                          onChange={() => toggle(key)}
                          className="mt-1"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="flex min-h-7 flex-wrap items-center gap-2">
                          <span className="font-medium">{skill.name}</span>
                          {skill.status !== 'ok' && (
                            <Badge tone="medium">
                              {t(`skills.status.${skill.status}` as MessageKey)}
                            </Badge>
                          )}
                          {skillTargets && (
                            <span className="text-xs text-[var(--color-muted)]">
                              {skillTargets}
                            </span>
                          )}
                        </div>
                        {skill.description && (
                          <p className="mt-1 line-clamp-2 text-xs text-[var(--color-muted)]">
                            {skill.description}
                          </p>
                        )}
                      </div>
                    </div>
                    <SkillRowActions
                      skill={skill}
                      favorite={favoriteNames.has(skill.name)}
                      copied={copied}
                      targetName={targetName}
                      onCopy={copyInvocation}
                      onToggleFavorite={toggleFavorite}
                      onOpenDetail={openSkillDetail}
                    />
                  </div>
                );
              })}
            </section>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirmTitle()}
        description={confirmDescription()}
        confirmLabel={
          confirm?.kind === 'remove'
            ? t('skills.removeConfirm')
            : confirm?.kind === 'update'
              ? confirm.keys.length > 1
                ? t('skills.updateSelected')
                : t('skills.updatePackage')
              : t('skills.syncConfirm')
        }
        cancelLabel={t('common.cancel')}
        busy={pending}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          if (!confirm) return;
          const current = confirm;
          setConfirm(null);
          if (current.kind === 'remove') {
            void runRemove(current.keys);
          } else if (current.kind === 'update') {
            void runUpdate(resolvePackages(current.keys));
          } else {
            void runSync(resolveSkills(current.keys), current.keys);
          }
        }}
      />

      <RemovalReportDialog
        open={Boolean(removeReport && removeReport.length > 0)}
        reports={removeReport ?? []}
        onClose={() => setRemoveReport(null)}
      />

      <UpdateReportDialog
        open={Boolean(updateReport && updateReport.length > 0)}
        reports={updateReport ?? []}
        onClose={() => setUpdateReport(null)}
        targetNames={Object.fromEntries(
          targets.map((target) => [target.id, target.name]),
        )}
      />

      <DetailPanel
        open={detailOpen}
        title={detailPackage?.name ?? detailSkill?.name ?? ''}
        description={
          detailPackage ? sourceLine(detailPackage) : detailSkill?.sourcePath
        }
        onClose={() => setDetail(null)}
      >
        {detailPackage ? (
          <div className="space-y-5 text-sm">
            {packageDescription(detailPackage) && (
              <p>{packageDescription(detailPackage)}</p>
            )}
            <dl className="space-y-2">
              {detailPackage.version && (
                <div className="flex justify-between gap-3">
                  <dt className="text-[var(--color-muted)]">
                    {t('skills.version')}
                  </dt>
                  <dd>{detailPackage.version}</dd>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <dt className="text-[var(--color-muted)]">
                  {t('skills.installedAt')}
                </dt>
                <dd>{formatDateTime(detailPackage.installedAt, locale)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-[var(--color-muted)]">
                  {t('skills.filterStatus')}
                </dt>
                <dd>
                  <Badge
                    tone={detailPackage.status === 'ok' ? 'low' : 'medium'}
                  >
                    {t(`skills.status.${detailPackage.status}` as MessageKey)}
                  </Badge>
                  {detailPackage.updateAvailable && (
                    <Badge tone="medium">{t('skills.badgeUpdate')}</Badge>
                  )}
                </dd>
              </div>
              {detailPackage.latestCommit &&
                detailPackage.latestCommit !== detailPackage.source.commit && (
                  <div className="flex justify-between gap-3">
                    <dt className="text-[var(--color-muted)]">
                      {t('skills.latestCommit')}
                    </dt>
                    <dd className="font-mono text-xs">
                      {detailPackage.latestCommit.slice(0, 7)}
                    </dd>
                  </div>
                )}
              <div className="flex justify-between gap-3">
                <dt className="text-[var(--color-muted)]">
                  {t('skills.auditLatest')}
                </dt>
                <dd>{contentLabel(detailPackage.content, t)}</dd>
              </div>
            </dl>

            <section>
              <h3 className="mb-2 font-medium">{t('skills.targetsTitle')}</h3>
              <div className="flex flex-wrap gap-1">
                {detailPackage.targets.map((targetId) => (
                  <Badge key={targetId}>{targetName(targetId)}</Badge>
                ))}
              </div>
            </section>

            {detailPackage.components && (
              <section>
                <h3 className="mb-2 font-medium">
                  {t('skills.componentsTitle')}
                </h3>
                <p className="text-[var(--color-muted)]">
                  {componentsSummary(detailPackage.components, t)}
                </p>
              </section>
            )}

            <section>
              <h3 className="mb-2 font-medium">
                {t('skills.packageSkillsTitle')}
              </h3>
              {detailPackage.skills.length === 0 ? (
                <p className="text-[var(--color-muted)]">
                  {t('skills.packageNoSkills')}
                </p>
              ) : (
                <div className="space-y-1">
                  {detailPackage.skills.map((skill) => (
                    <button
                      key={skill.name}
                      type="button"
                      aria-label={skill.name}
                      onClick={() => void openSkillDetail(skill)}
                      className="block w-full rounded-lg border border-[var(--color-border)] px-2 py-2 text-left hover:bg-[var(--color-overlay)]"
                    >
                      <span className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="truncate font-medium">
                          {skill.name}
                        </span>
                        <Badge tone={skill.status === 'ok' ? 'low' : 'medium'}>
                          {t(`skills.status.${skill.status}` as MessageKey)}
                        </Badge>
                        {skill.content && (
                          <Badge
                            tone={
                              skill.content.level === 'docs'
                                ? 'neutral'
                                : 'medium'
                            }
                          >
                            {contentLabel(skill.content, t)}
                          </Badge>
                        )}
                      </span>
                      {skillDescription(skill) && (
                        <span className="mt-1 line-clamp-2 block text-xs text-[var(--color-muted)]">
                          {skillDescription(skill)}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </section>

            <div className="flex flex-wrap gap-2">
              {detailPackage.updateAvailable && (
                <AsyncButton
                  variant="primary"
                  busy={pending}
                  onClick={() =>
                    setConfirm({
                      kind: 'update',
                      keys: [packageKey(detailPackage.id)],
                    })
                  }
                >
                  <RefreshCw size={16} aria-hidden="true" />
                  {t('skills.updatePackage')}
                </AsyncButton>
              )}
              {detailPackage.indexed && (
                <Link to={`/packages/${detailPackage.id}`}>
                  <Button variant="secondary">
                    <ExternalLink size={16} aria-hidden="true" />
                    {t('skills.viewInStore')}
                  </Button>
                </Link>
              )}
              <AsyncButton
                variant="secondary"
                busy={pending}
                disabled={detailPackage.skills.length === 0}
                onClick={() =>
                  requestSyncForKeys([packageKey(detailPackage.id)])
                }
              >
                <RefreshCw size={16} aria-hidden="true" />
                {t('skills.syncPackage')}
              </AsyncButton>
              <Button
                variant="danger"
                disabled={pending}
                onClick={() =>
                  setConfirm({
                    kind: 'remove',
                    keys: [packageKey(detailPackage.id)],
                  })
                }
              >
                <Trash2 size={16} aria-hidden="true" />
                {t('skills.removePackage')}
              </Button>
            </div>
          </div>
        ) : detailSkill ? (
          <div className="space-y-5 text-sm">
            {detailLoading && <Skeleton className="h-24 w-full" />}
            {!detailLoading && (
              <>
                {detailSource ? (
                  <p>
                    {skillDescription(detailSkill) ||
                      detailSource.description ||
                      t('common.unknown')}
                  </p>
                ) : (
                  <p className="text-[var(--color-muted)]">
                    {t('skills.sourceUnavailable')}
                  </p>
                )}

                <dl className="space-y-2">
                  <div className="flex justify-between gap-3">
                    <dt className="text-[var(--color-muted)]">
                      {t('skills.source')}
                    </dt>
                    <dd className="truncate font-mono text-xs">
                      {detailSkill.sourcePath}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-[var(--color-muted)]">
                      {t('skills.hash')}
                    </dt>
                    <dd className="font-mono text-xs">
                      {detailSkill.hash.slice(0, 12)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-[var(--color-muted)]">
                      {t('skills.installedAt')}
                    </dt>
                    <dd>{formatDateTime(detailSkill.installedAt, locale)}</dd>
                  </div>
                </dl>

                <section>
                  <h3 className="mb-2 font-medium">
                    {t('skills.targetsTitle')}
                  </h3>
                  <div className="flex flex-wrap gap-1">
                    {detailSkill.targets.map((targetId) => (
                      <Badge key={targetId}>
                        {targets.find((target) => target.id === targetId)
                          ?.name ?? targetId}
                      </Badge>
                    ))}
                  </div>
                </section>

                <section>
                  <h3 className="mb-2 font-medium">
                    {t('skills.auditLatest')}
                  </h3>
                  {detailAudit?.error ? (
                    <p className="text-[var(--color-muted)]">
                      {t('skills.auditUnavailable', {
                        message: detailAudit.error,
                      })}
                    </p>
                  ) : detailAudit?.content ? (
                    <>
                      <p className="text-[var(--color-muted)]">
                        {contentLabel(detailAudit.content, t)}
                      </p>
                      <ul className="mt-2 space-y-1">
                        {detailAudit.content.findings
                          .slice(0, 5)
                          .map((finding) => (
                            <li
                              key={`${finding.file}:${finding.line}:${finding.ruleId}`}
                              className="rounded-lg border border-[var(--color-border)] px-2 py-1"
                            >
                              <span className="font-medium">
                                {t(
                                  `content.rule.${finding.ruleId}.title` as MessageKey,
                                )}
                              </span>
                              <span className="ml-2 text-xs text-[var(--color-muted)]">
                                {finding.file}:{finding.line}
                              </span>
                            </li>
                          ))}
                      </ul>
                    </>
                  ) : (
                    <p className="text-[var(--color-muted)]">
                      {contentLabel(detailSkill.content, t)}
                    </p>
                  )}
                </section>

                <div className="flex flex-wrap gap-2">
                  <Button
                    variant={
                      favoriteNames.has(detailSkill.name) ? 'soft' : 'secondary'
                    }
                    aria-pressed={favoriteNames.has(detailSkill.name)}
                    onClick={() => void toggleFavorite(detailSkill)}
                  >
                    <Star
                      size={16}
                      aria-hidden="true"
                      className={
                        favoriteNames.has(detailSkill.name)
                          ? 'fill-current'
                          : undefined
                      }
                    />
                    {favoriteNames.has(detailSkill.name)
                      ? t('favorites.removeSkill')
                      : t('favorites.addSkill')}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      void api
                        .openSource({ name: detailSkill.name })
                        .catch((openError: Error) =>
                          toast.error(openError.message),
                        )
                    }
                  >
                    <FolderOpen size={16} aria-hidden="true" />
                    {t('skills.openSource')}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      void api
                        .copyText({ text: detailSkill.sourcePath })
                        .then(() => toast.success(t('skills.copied')))
                        .catch((copyError: Error) =>
                          toast.error(copyError.message),
                        )
                    }
                  >
                    <Copy size={16} aria-hidden="true" />
                    {t('skills.copyPath')}
                  </Button>
                  <AsyncButton
                    variant="secondary"
                    busy={pending}
                    onClick={() =>
                      requestSyncForKeys([skillKey(detailSkill.name)])
                    }
                  >
                    <RefreshCw size={16} aria-hidden="true" />
                    {t('skills.sync')}
                  </AsyncButton>
                  <Button
                    variant="danger"
                    disabled={pending}
                    onClick={() =>
                      setConfirm({
                        kind: 'remove',
                        keys: [skillKey(detailSkill.name)],
                      })
                    }
                  >
                    <Trash2 size={16} aria-hidden="true" />
                    {t('skills.remove')}
                  </Button>
                </div>
              </>
            )}
          </div>
        ) : null}
      </DetailPanel>
    </div>
  );
}
