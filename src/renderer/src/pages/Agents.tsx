import type {
  AgentLatestVersion,
  AgentProbeResult,
  AgentStatus,
  AppInfo,
  TargetPathSource,
} from '@shared/ipc';
import { isAbsoluteTargetPath } from '@shared/target-selection';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  FolderOpen,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';
import { api } from '../api';
import { AddTargetDialog } from '../components/AddTargetDialog';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Skeleton } from '../components/Skeleton';
import { TargetScanDialog } from '../components/TargetScanDialog';
import { useConsumeQueryParam } from '../hooks/useConsumeQueryParam';
import { countKey, formatDateTime, type MessageKey, useI18n } from '../i18n';
import { invalidateInstalledData } from '../installed-store';
import {
  applyProbeSnapshot,
  fetchAgentsLatest,
  fetchAgentsProbe,
  getCachedAgentsLatest,
  getCachedProbeState,
} from './agentsSession';

interface ConfigShape {
  version: 1;
  theme: 'system' | 'light' | 'dark';
  audit: { failOn: 'none' | 'high' | 'medium' | 'low' };
  targets: Record<
    string,
    { name?: string; skillsDir?: string; enabled: boolean }
  >;
}

const SOURCE_KEYS: Record<TargetPathSource, MessageKey> = {
  default: 'agents.pathDefault',
  env: 'agents.pathEnv',
  custom: 'agents.pathCustom',
  sandbox: 'agents.pathSandbox',
};

const STATUS_KEYS: Record<AgentStatus['status'], MessageKey> = {
  installed: 'agents.status.installed',
  'installed-broken': 'agents.status.installedBroken',
  directory: 'agents.status.directory',
  'directory-only': 'agents.status.directoryOnly',
  'not-installed': 'agents.status.notInstalled',
  checking: 'agents.status.checking',
};

const CONFLICT_KEYS: Record<string, MessageKey> = {
  'version-mismatch': 'agents.conflict.versionMismatch',
  'runnable-mixed': 'agents.conflict.runnableMixed',
  'skills-dir-missing': 'agents.conflict.skillsDirMissing',
  'skills-dir-not-writable': 'agents.conflict.skillsDirNotWritable',
  'cli-not-found': 'agents.conflict.cliNotFound',
};

interface MenuAction {
  key: string;
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
}

function installationSourceKey(source: string): MessageKey | string {
  switch (source) {
    case 'path':
      return 'agents.installSource.path';
    case 'npm':
      return 'agents.installSource.npm';
    case 'pnpm':
      return 'agents.installSource.pnpm';
    case 'volta':
      return 'agents.installSource.volta';
    case 'scoop':
      return 'agents.installSource.scoop';
    case 'yarn':
      return 'agents.installSource.yarn';
    case 'bun':
      return 'agents.installSource.bun';
    default:
      return source;
  }
}

function needsAttention(agent: AgentStatus): boolean {
  return (
    agent.conflictReasons.length > 0 ||
    agent.status === 'installed-broken' ||
    agent.status === 'directory-only'
  );
}

function OverflowMenu({
  label,
  open,
  busy = false,
  onToggle,
  actions,
}: {
  label: string;
  open: boolean;
  busy?: boolean;
  onToggle: () => void;
  actions: MenuAction[];
}) {
  return (
    <div className="relative" data-agent-menu="true">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy}
        onClick={onToggle}
      >
        {busy ? (
          <Loader2 size={16} className="animate-spin" aria-hidden="true" />
        ) : (
          <MoreHorizontal size={16} aria-hidden="true" />
        )}
      </Button>
      {open && (
        <div
          role="menu"
          className="absolute top-full right-0 z-30 mt-1 min-w-44 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] p-1 shadow-[var(--shadow-card)]"
        >
          {actions.map((action) => (
            <button
              key={action.key}
              type="button"
              role="menuitem"
              disabled={action.disabled}
              onClick={action.onSelect}
              className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
                action.danger
                  ? 'text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]'
                  : 'text-[var(--color-ink)] hover:bg-[var(--color-overlay)]'
              }`}
            >
              {action.icon}
              {action.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function MetaSeparator() {
  return (
    <span aria-hidden="true" className="text-[var(--color-muted)]">
      ·
    </span>
  );
}

export function Agents() {
  const { locale, t } = useI18n();
  const [probe, setProbe] = useState<AgentProbeResult | null>(
    () => getCachedProbeState().cached,
  );
  const [latest, setLatest] = useState<Record<string, AgentLatestVersion>>(
    () => getCachedAgentsLatest().cached ?? {},
  );
  const [latestLoading, setLatestLoading] = useState(false);
  const [loading, setLoading] = useState(
    () => getCachedProbeState().cached === null,
  );
  const [probeError, setProbeError] = useState<string | null>(null);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [diagnosing, setDiagnosing] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<AgentStatus | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const latestRequestRef = useRef(0);
  const probeRequestRef = useRef(0);

  const loadLatest = useCallback(async (force = false) => {
    if (typeof api.agentsLatestVersions !== 'function') return;
    const requestId = ++latestRequestRef.current;
    if (!force) {
      const cached = getCachedAgentsLatest();
      if (cached.cached && !cached.stale) {
        setLatest(cached.cached);
        setLatestLoading(false);
        return;
      }
    }
    setLatestLoading(true);
    try {
      const next = await fetchAgentsLatest(force);
      if (requestId !== latestRequestRef.current) return;
      setLatest(next);
    } catch {
      // Latest versions are secondary; keep local probe results usable.
    } finally {
      if (requestId === latestRequestRef.current) setLatestLoading(false);
    }
  }, []);

  const applyProbe = useCallback(
    async (force = false): Promise<AgentProbeResult> => {
      const requestId = ++probeRequestRef.current;
      const next = await fetchAgentsProbe(force);
      if (requestId === probeRequestRef.current) {
        setProbe(next);
        setProbeError(null);
      }
      return next;
    },
    [],
  );

  const reloadAfterConfigChange = useCallback(() => {
    invalidateInstalledData();
    void applyProbe(false).catch((error) =>
      toast.error((error as Error).message),
    );
  }, [applyProbe]);

  useEffect(() => {
    let active = true;
    const cached = getCachedProbeState();
    if (cached.cached) {
      setProbe(cached.cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    const requestId = ++probeRequestRef.current;
    void fetchAgentsProbe(false)
      .then((next) => {
        if (!active || requestId !== probeRequestRef.current) return;
        setProbe(next);
        setProbeError(null);
      })
      .catch((error: Error) => {
        if (!active) return;
        if (!cached.cached) {
          setProbeError(error.message);
          toast.error(error.message);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    void loadLatest(false);
    void Promise.resolve()
      .then(() => api.appInfo())
      .then((info) => {
        if (active) setAppInfo(info as AppInfo);
      })
      .catch(() => undefined);
    const unsubscribe =
      typeof api.onAgentsUpdated === 'function'
        ? api.onAgentsUpdated((next) => {
            if (!active) return;
            applyProbeSnapshot(next);
            setProbe(next);
            setProbeError(null);
          })
        : undefined;
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [loadLatest]);

  useEffect(() => {
    if (!openMenu) return;
    const closeMenu = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('[data-agent-menu]')) {
        return;
      }
      setOpenMenu(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', closeMenu);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeMenu);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [openMenu]);

  useConsumeQueryParam('scan', () => setScanOpen(true));

  const refresh = async () => {
    setRefreshing(true);
    try {
      const next = await applyProbe(true);
      const count = next.agents.filter((agent) => agent.exists).length;
      toast.success(t(countKey('agents.rescanned', locale, count), { count }));
      void loadLatest(false);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setRefreshing(false);
    }
  };

  const diagnose = async () => {
    setOpenMenu(null);
    if (typeof api.agentsProbe !== 'function') {
      toast.info(t('agents.diagnoseUnavailable'));
      return;
    }
    setDiagnosing(true);
    try {
      const next = await applyProbe(true);
      const withIssues = next.agents.filter(
        (agent) => agent.conflictReasons.length > 0,
      ).length;
      toast.info(
        withIssues === 0
          ? t('agents.diagnoseNone')
          : t('agents.diagnoseFound', { count: withIssues }),
      );
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setDiagnosing(false);
    }
  };

  const beginEdit = (target: AgentStatus) => {
    setOpenMenu(null);
    setEditingId(target.id);
    setExpandedId(target.id);
    setDraft(target.skillsDir);
  };

  const savePath = async (target: AgentStatus) => {
    const value = draft.trim();
    if (!isAbsoluteTargetPath(value)) {
      toast.error(t('agents.pathInvalid'));
      return;
    }
    setSaving(true);
    try {
      const config = (await api.getConfig()) as ConfigShape;
      const current = config.targets[target.id] ?? { enabled: true };
      await api.setConfig({
        ...config,
        targets: {
          ...config.targets,
          [target.id]: { ...current, skillsDir: value },
        },
      });
      setEditingId(null);
      invalidateInstalledData();
      await applyProbe(false);
      toast.success(t('agents.pathSaved'));
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const resetPath = async (target: AgentStatus) => {
    setOpenMenu(null);
    setSaving(true);
    try {
      const config = (await api.getConfig()) as ConfigShape;
      const next = { ...config.targets };
      const entry = { ...(next[target.id] ?? {}) };
      delete entry.skillsDir;
      const remaining = Object.keys(entry);
      if (
        remaining.length === 0 ||
        (remaining.length === 1 &&
          remaining[0] === 'enabled' &&
          entry.enabled === true)
      ) {
        delete next[target.id];
      } else next[target.id] = entry;
      await api.setConfig({ ...config, targets: next });
      setEditingId(null);
      invalidateInstalledData();
      await applyProbe(false);
      toast.success(t('agents.pathReset'));
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const browse = async () => {
    const folder = await api.pickFolder();
    if (folder) setDraft(folder);
  };

  const confirmRemove = async () => {
    if (!removeTarget) return;
    setSaving(true);
    try {
      const config = (await api.getConfig()) as ConfigShape;
      const next = { ...config.targets };
      delete next[removeTarget.id];
      await api.setConfig({ ...config, targets: next });
      setRemoveTarget(null);
      invalidateInstalledData();
      await applyProbe(false);
      toast.success(t('agents.targetRemoved'));
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (loading && !probe) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-semibold">{t('nav.agents')}</h1>
          <Button variant="secondary" disabled>
            <Loader2 size={16} className="animate-spin" aria-hidden="true" />
            {t('agents.rescanning')}
          </Button>
        </div>
        <Card className="flex items-center gap-3 py-8 text-sm text-[var(--color-muted)]">
          <Loader2
            size={18}
            className="animate-spin text-[var(--color-accent)]"
            aria-hidden="true"
          />
          <span role="status">{t('agents.checkingEnv')}</span>
        </Card>
        <div className="space-y-1.5">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      </div>
    );
  }

  const busyRefreshing = refreshing || Boolean(probe?.refreshing);
  const agents = probe?.agents ?? [];
  const attentionAgents = agents.filter(needsAttention);
  const installedAgents = agents.filter(
    (agent) =>
      !needsAttention(agent) &&
      (agent.status === 'installed' ||
        agent.status === 'directory' ||
        agent.status === 'checking'),
  );
  const notInstalledAgents = agents.filter(
    (agent) =>
      !needsAttention(agent) &&
      agent.status !== 'installed' &&
      agent.status !== 'directory' &&
      agent.status !== 'checking',
  );
  const groups = [
    {
      key: 'attention',
      title: t('agents.groupAttention'),
      items: attentionAgents,
      warning: true,
    },
    {
      key: 'installed',
      title: t('agents.groupInstalled'),
      items: installedAgents,
      warning: false,
    },
    {
      key: 'notInstalled',
      title: t('agents.groupNotInstalled'),
      items: notInstalledAgents,
      warning: false,
    },
  ].filter((group) => group.items.length > 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">{t('nav.agents')}</h1>
          {probe && (
            <p className="mt-0.5 text-xs text-[var(--color-muted)]">
              {t('agents.lastChecked', {
                time: formatDateTime(probe.checkedAt, locale),
              })}
            </p>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            variant="secondary"
            size="icon"
            disabled={busyRefreshing}
            aria-label={
              busyRefreshing ? t('agents.rescanning') : t('agents.rescan')
            }
            title={busyRefreshing ? t('agents.rescanning') : t('agents.rescan')}
            onClick={() => void refresh()}
          >
            {busyRefreshing ? (
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw size={16} aria-hidden="true" />
            )}
          </Button>
          <OverflowMenu
            label={
              diagnosing ? t('agents.diagnosing') : t('agents.moreActions')
            }
            open={openMenu === 'header'}
            busy={diagnosing}
            onToggle={() =>
              setOpenMenu(openMenu === 'header' ? null : 'header')
            }
            actions={[
              {
                key: 'diagnose',
                label: t('agents.diagnose'),
                icon: <ShieldCheck size={14} aria-hidden="true" />,
                onSelect: () => void diagnose(),
              },
            ]}
          />
          <Button variant="primary" onClick={() => setAddOpen(true)}>
            <Plus size={16} aria-hidden="true" />
            {t('agents.addTitle')}
          </Button>
        </div>
      </div>

      {probeError && !probe && (
        <Card className="flex flex-wrap items-center justify-between gap-3 py-4">
          <div>
            <p className="font-medium">{t('agents.detectFailed')}</p>
            <p className="mt-1 text-sm text-[var(--color-muted)]">
              {probeError}
            </p>
          </div>
          <Button variant="secondary" onClick={() => void refresh()}>
            <RefreshCw size={16} aria-hidden="true" />
            {t('common.retry')}
          </Button>
        </Card>
      )}

      {appInfo?.homeOverride && (
        <Card className="border border-[var(--color-warning)]/30 bg-[var(--color-warning-soft)] py-3">
          <p className="text-sm font-medium">{t('agents.customHomeTitle')}</p>
          <p className="mt-1 text-xs text-[var(--color-muted)]">
            {t('agents.customHomeBody', {
              path: appInfo.home,
              realHome: appInfo.realHome,
            })}
          </p>
        </Card>
      )}

      {attentionAgents.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-card)] border border-[var(--color-warning)]/30 bg-[var(--color-warning-soft)] px-3 py-2">
          <div className="flex min-w-0 items-center gap-2 text-sm text-[var(--color-warning-soft-ink)]">
            <TriangleAlert size={15} aria-hidden="true" />
            <span>
              {t(countKey('agents.attention', locale, attentionAgents.length), {
                count: attentionAgents.length,
              })}
            </span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            disabled={diagnosing}
            onClick={() => void diagnose()}
          >
            {diagnosing ? (
              <Loader2 size={14} className="animate-spin" aria-hidden="true" />
            ) : (
              <ShieldCheck size={14} aria-hidden="true" />
            )}
            {diagnosing ? t('agents.diagnosing') : t('agents.diagnose')}
          </Button>
        </div>
      )}

      {groups.length === 0 ? (
        <Card className="py-10 text-center text-sm text-[var(--color-muted)]">
          {t('agents.notDetected')}
        </Card>
      ) : (
        <div className="space-y-5">
          {groups.map((group) => (
            <section key={group.key} aria-label={group.title}>
              <div className="mb-1.5 flex items-center gap-2 px-1">
                {group.warning && (
                  <TriangleAlert
                    size={13}
                    className="text-[var(--color-warning)]"
                    aria-hidden="true"
                  />
                )}
                <h2
                  className={`text-xs font-semibold tracking-wide ${
                    group.warning
                      ? 'text-[var(--color-warning)]'
                      : 'text-[var(--color-muted)]'
                  }`}
                >
                  {group.title}
                </h2>
                <span className="text-xs text-[var(--color-muted)]">
                  {group.items.length}
                </span>
              </div>
              <div className="divide-y divide-[var(--color-border)] rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-panel)] shadow-[var(--shadow-card)]">
                {group.items.map((target) => {
                  const latestItem = latest[target.id];
                  const latestVersion = latestItem?.latestVersion;
                  const hasCurrentVersion =
                    target.status === 'installed' ||
                    target.status === 'installed-broken';
                  const updateAvailable =
                    Boolean(target.currentVersion) &&
                    Boolean(latestVersion) &&
                    target.currentVersion !== latestVersion;
                  const expanded = expandedId === target.id;
                  const editing = editingId === target.id;
                  const showPathSource =
                    target.pathSource === 'env' ||
                    target.pathSource === 'custom';
                  const canExpand =
                    target.exists ||
                    hasCurrentVersion ||
                    target.installations.length > 0 ||
                    target.conflictReasons.length > 0 ||
                    Boolean(target.cliError) ||
                    editing;
                  const conflictSummary =
                    target.conflictReasons.length > 0
                      ? (CONFLICT_KEYS[target.conflictReasons[0]] ?? null)
                      : null;
                  const rowMenuKey = `row:${target.id}`;
                  const rowMenuOpen = openMenu === rowMenuKey;
                  const rowActions: MenuAction[] = [];
                  if (target.exists) {
                    rowActions.push({
                      key: 'open',
                      label: t('agents.openDir'),
                      icon: <FolderOpen size={14} aria-hidden="true" />,
                      onSelect: () => {
                        setOpenMenu(null);
                        void api.openPath(target.skillsDir);
                      },
                    });
                  }
                  rowActions.push({
                    key: 'edit',
                    label: t('agents.editPath'),
                    icon: <Pencil size={14} aria-hidden="true" />,
                    onSelect: () => beginEdit(target),
                    disabled: saving,
                  });
                  if (target.known && target.pathSource === 'custom') {
                    rowActions.push({
                      key: 'reset',
                      label: t('agents.resetPath'),
                      icon: <RotateCcw size={14} aria-hidden="true" />,
                      onSelect: () => void resetPath(target),
                      disabled: saving,
                    });
                  }
                  if (!target.known) {
                    rowActions.push({
                      key: 'remove',
                      label: t('agents.removeTarget'),
                      icon: <Trash2 size={14} aria-hidden="true" />,
                      onSelect: () => {
                        setOpenMenu(null);
                        setRemoveTarget(target);
                      },
                      danger: true,
                      disabled: saving,
                    });
                  }
                  return (
                    <div key={target.id} className="px-4 py-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="text-sm font-medium">
                              {target.name}
                            </span>
                            <Badge
                              tone={
                                target.status === 'installed'
                                  ? 'low'
                                  : target.status === 'installed-broken' ||
                                      target.status === 'directory-only' ||
                                      target.conflictReasons.length > 0
                                    ? 'medium'
                                    : 'neutral'
                              }
                            >
                              {t(STATUS_KEYS[target.status])}
                            </Badge>
                            {showPathSource && target.pathSource && (
                              <Badge
                                tone={
                                  target.pathSource === 'custom'
                                    ? 'medium'
                                    : 'neutral'
                                }
                              >
                                {t(SOURCE_KEYS[target.pathSource], {
                                  name: target.envVar ?? '',
                                })}
                              </Badge>
                            )}
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-[var(--color-muted)]">
                            {target.status === 'checking' && (
                              <span className="inline-flex items-center gap-1">
                                <Loader2
                                  size={12}
                                  className="animate-spin"
                                  aria-hidden="true"
                                />
                                {t('agents.status.checking')}
                              </span>
                            )}
                            {hasCurrentVersion && (
                              <span className="inline-flex items-center gap-1">
                                {target.currentVersion ? (
                                  <span className="font-mono">
                                    v{target.currentVersion}
                                  </span>
                                ) : (
                                  <span>{t('agents.versionUnknown')}</span>
                                )}
                                {updateAvailable && latestVersion ? (
                                  <span
                                    className="inline-flex items-center gap-1"
                                    title={t('agents.updateAvailable')}
                                  >
                                    <ArrowRight
                                      size={12}
                                      className="text-[var(--color-warning)]"
                                      aria-hidden="true"
                                    />
                                    <span className="font-mono text-[var(--color-warning)]">
                                      v{latestVersion}
                                    </span>
                                    <span className="sr-only">
                                      {t('agents.updateAvailable')}
                                    </span>
                                  </span>
                                ) : target.currentVersion && latestVersion ? (
                                  <span
                                    className="inline-flex items-center text-[var(--color-success)]"
                                    title={t('agents.upToDate')}
                                  >
                                    <CheckCircle2
                                      size={12}
                                      aria-hidden="true"
                                    />
                                    <span className="sr-only">
                                      {t('agents.upToDate')}
                                    </span>
                                  </span>
                                ) : latestLoading ? (
                                  <Loader2
                                    size={12}
                                    className="animate-spin"
                                    aria-hidden="true"
                                  />
                                ) : null}
                              </span>
                            )}

                            {target.installations.length > 1 && (
                              <>
                                <MetaSeparator />
                                <button
                                  type="button"
                                  className="font-medium text-[var(--color-warning)] hover:underline"
                                  aria-expanded={expanded}
                                  onClick={() =>
                                    setExpandedId(expanded ? null : target.id)
                                  }
                                >
                                  {t(
                                    countKey(
                                      'agents.installations',
                                      locale,
                                      target.installations.length,
                                    ),
                                    { count: target.installations.length },
                                  )}
                                </button>
                              </>
                            )}

                            {target.exists && (
                              <>
                                <MetaSeparator />
                                <span>
                                  {t(
                                    countKey(
                                      'agents.skillCount',
                                      locale,
                                      target.skillCount,
                                    ),
                                    { count: target.skillCount },
                                  )}
                                </span>
                              </>
                            )}

                            {conflictSummary && (
                              <>
                                <MetaSeparator />
                                <button
                                  type="button"
                                  className="inline-flex items-center gap-1 font-medium text-[var(--color-warning)] hover:underline"
                                  aria-expanded={expanded}
                                  onClick={() =>
                                    setExpandedId(expanded ? null : target.id)
                                  }
                                >
                                  <TriangleAlert size={12} aria-hidden="true" />
                                  {t(conflictSummary)}
                                  {target.conflictReasons.length > 1 && (
                                    <span>
                                      +{target.conflictReasons.length - 1}
                                    </span>
                                  )}
                                </button>
                              </>
                            )}
                          </div>

                          {!editing && (target.exists || hasCurrentVersion) && (
                            <p
                              className="mt-1 truncate font-mono text-[11px] text-[var(--color-muted)]"
                              title={target.skillsDir}
                            >
                              {target.skillsDir}
                            </p>
                          )}

                          {target.cliError && !expanded && (
                            <p
                              className="mt-1 truncate text-xs text-[var(--color-warning)]"
                              title={target.cliError}
                            >
                              {target.cliErrorKind === 'timeout'
                                ? t('agents.error.timeout')
                                : target.cliError}
                            </p>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-0.5">
                          {canExpand && (
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={
                                expanded
                                  ? t('agents.collapse')
                                  : t('agents.expand')
                              }
                              aria-expanded={expanded}
                              onClick={() =>
                                setExpandedId(expanded ? null : target.id)
                              }
                            >
                              <ChevronDown
                                size={16}
                                className={`transition-transform ${
                                  expanded ? 'rotate-180' : ''
                                }`}
                                aria-hidden="true"
                              />
                            </Button>
                          )}
                          <OverflowMenu
                            label={t('agents.rowActions', {
                              name: target.name,
                            })}
                            open={rowMenuOpen}
                            onToggle={() =>
                              setOpenMenu(rowMenuOpen ? null : rowMenuKey)
                            }
                            actions={rowActions}
                          />
                        </div>
                      </div>

                      {expanded && (
                        <div className="mt-2.5 space-y-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2.5 text-xs">
                          {editing && (
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                aria-label={t('agents.editPathLabel')}
                                value={draft}
                                onChange={(event) =>
                                  setDraft(event.target.value)
                                }
                                className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-2 font-mono text-xs"
                              />
                              <Button
                                variant="primary"
                                size="sm"
                                disabled={saving}
                                onClick={() => void savePath(target)}
                              >
                                <Save size={14} aria-hidden="true" />
                                {t('agents.savePath')}
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                disabled={saving}
                                onClick={() => void browse()}
                              >
                                <FolderOpen size={14} aria-hidden="true" />
                                {t('agents.browse')}
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={saving}
                                onClick={() => setEditingId(null)}
                              >
                                <X size={14} aria-hidden="true" />
                                {t('agents.cancelPath')}
                              </Button>
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span
                              className={
                                target.exists
                                  ? target.writable
                                    ? 'text-[var(--color-success-soft-ink)]'
                                    : 'text-[var(--color-warning)]'
                                  : 'text-[var(--color-warning)]'
                              }
                            >
                              {target.exists
                                ? target.writable
                                  ? t('agents.writable')
                                  : t('agents.readOnly')
                                : t('agents.dirMissing')}
                            </span>
                            {showPathSource && target.pathSource && (
                              <span className="text-[var(--color-muted)]">
                                {t(SOURCE_KEYS[target.pathSource], {
                                  name: target.envVar ?? '',
                                })}
                              </span>
                            )}
                            <span className="break-all font-mono text-[11px] text-[var(--color-muted)]">
                              {target.skillsDir}
                            </span>
                          </div>

                          {target.cliError && (
                            <p className="break-all text-[var(--color-warning)]">
                              {target.cliErrorKind === 'timeout'
                                ? t('agents.error.timeout')
                                : target.cliError}
                            </p>
                          )}

                          {!latestLoading &&
                            latestItem?.error &&
                            !latestVersion && (
                              <p className="text-[var(--color-muted)]">
                                {t('agents.latestUnavailable')}
                              </p>
                            )}

                          {target.conflictReasons.length > 0 && (
                            <ul className="space-y-1 text-[var(--color-warning)]">
                              {target.conflictReasons.map((reason) => (
                                <li
                                  key={reason}
                                  className="flex items-start gap-1.5"
                                >
                                  <TriangleAlert
                                    size={12}
                                    className="mt-0.5 shrink-0"
                                    aria-hidden="true"
                                  />
                                  <span>
                                    {CONFLICT_KEYS[reason]
                                      ? t(CONFLICT_KEYS[reason])
                                      : reason}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}

                          {target.installations.length > 0 && (
                            <div>
                              <p className="mb-1 font-medium text-[var(--color-muted)]">
                                {t(
                                  countKey(
                                    'agents.installations',
                                    locale,
                                    target.installations.length,
                                  ),
                                  { count: target.installations.length },
                                )}
                              </p>
                              <ul className="space-y-1">
                                {target.installations.map((installation) => (
                                  <li
                                    key={installation.path}
                                    className="rounded-md border border-[var(--color-border)] bg-[var(--color-panel)] px-2.5 py-2"
                                  >
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="font-mono text-[11px] text-[var(--color-ink)]">
                                        {installation.version
                                          ? `v${installation.version}`
                                          : installation.probed === false
                                            ? t('agents.status.checking')
                                            : t('agents.versionUnknown')}
                                      </span>
                                      <Badge>
                                        {t(
                                          installationSourceKey(
                                            installation.source,
                                          ) as MessageKey,
                                        )}
                                      </Badge>
                                      {installation.isPathDefault && (
                                        <Badge>{t('agents.pathDefault')}</Badge>
                                      )}
                                      {installation.probed === false ? (
                                        <Badge>
                                          {t('agents.status.checking')}
                                        </Badge>
                                      ) : !installation.runnable ? (
                                        <Badge tone="medium">
                                          {t('agents.status.installedBroken')}
                                        </Badge>
                                      ) : null}
                                    </div>
                                    <p className="mt-1 break-all font-mono text-[11px] text-[var(--color-muted)]">
                                      {installation.path}
                                    </p>
                                    {installation.error && (
                                      <p className="mt-1 break-all text-[var(--color-warning)]">
                                        {installation.errorKind === 'timeout'
                                          ? t('agents.error.timeout')
                                          : installation.error}
                                      </p>
                                    )}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      <AddTargetDialog
        open={addOpen}
        targets={agents}
        onOpenChange={setAddOpen}
        onAdded={reloadAfterConfigChange}
        onScan={() => {
          setAddOpen(false);
          setScanOpen(true);
        }}
      />

      <TargetScanDialog
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onAdded={reloadAfterConfigChange}
      />

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title={t('agents.removeTargetTitle')}
        description={t('agents.removeTargetBody', {
          name: removeTarget?.name ?? '',
        })}
        confirmLabel={t('agents.removeTarget')}
        cancelLabel={t('common.cancel')}
        busy={saving}
        onCancel={() => setRemoveTarget(null)}
        onConfirm={() => void confirmRemove()}
      />
    </div>
  );
}
