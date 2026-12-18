import * as Dialog from '@radix-ui/react-dialog';
import type {
  AppInfo,
  AppLanguage,
  ConsistencyReport,
  RegistryStatus,
  RegistryUpdateStatus,
  SkillpackConfig,
} from '@shared/ipc';
import {
  Check,
  ChevronDown,
  Compass,
  Copy,
  Database,
  Download,
  FolderOpen,
  HardDrive,
  Info,
  type LucideIcon,
  Monitor,
  Moon,
  RefreshCw,
  RotateCcw,
  Save,
  SearchX,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../api';
import { AppUpdateSettings } from '../components/AppUpdateSettings';
import { AsyncButton } from '../components/AsyncButton';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState } from '../components/EmptyState';
import { RecentActivity } from '../components/RecentActivity';
import { RegistrySources } from '../components/RegistrySources';
import { SearchField } from '../components/SearchField';
import { SettingsRow } from '../components/SettingsRow';
import { SettingsGroup, SettingsSection } from '../components/SettingsSection';
import { countKey, formatDateTime, type MessageKey, useI18n } from '../i18n';
import { invalidateInstalledData } from '../installed-store';
import { applyTheme } from '../lib/theme';
import {
  clearRegistryIndex,
  clearRegistryStatus,
  loadRegistryStatus,
} from '../registry-store';
import { notifyConfigChanged } from '../settings-events';
import { clearRegistryTranslations } from '../translation-store';
import { resetAgentsSessionCache } from './agentsSession';

const SECTIONS = ['general', 'registry', 'data', 'about'] as const;
type SectionId = (typeof SECTIONS)[number];

const SECTION_KEYS: Record<SectionId, MessageKey> = {
  general: 'settings.section.general',
  registry: 'settings.section.registry',
  data: 'settings.section.data',
  about: 'settings.section.about',
};

const SECTION_ICONS: Record<SectionId, LucideIcon> = {
  general: SlidersHorizontal,
  registry: Compass,
  data: HardDrive,
  about: Info,
};

const ACTIVE_SECTION_KEY = 'skillpack.settings.section';

const ISSUE_KEYS: Record<string, MessageKey> = {
  'empty-target-list': 'settings.consistency.issue.emptyTargetList',
  'skill-hash-mismatch': 'settings.consistency.issue.skillHashMismatch',
  'missing-skill-dir': 'settings.consistency.issue.missingSkillDir',
  'not-a-directory': 'settings.consistency.issue.notADirectory',
  'missing-target': 'settings.consistency.issue.missingTarget',
  'missing-component-file': 'settings.consistency.issue.missingComponentFile',
  'missing-runtime-dir': 'settings.consistency.issue.missingRuntimeDir',
  'orphan-runtime-dir': 'settings.consistency.issue.orphanRuntimeDir',
  'unused-source-cache': 'settings.consistency.issue.unusedSourceCache',
  'leftover-hook': 'settings.consistency.issue.leftoverHook',
  'settings-unreadable': 'settings.consistency.issue.settingsUnreadable',
  'extra-hook-backups': 'settings.consistency.issue.extraHookBackups',
};

function readActiveSection(): SectionId {
  const stored = localStorage.getItem(ACTIVE_SECTION_KEY);
  return SECTIONS.includes(stored as SectionId)
    ? (stored as SectionId)
    : 'general';
}

export function SettingsPanel() {
  const { locale, setLocale, t } = useI18n();
  const [active, setActive] = useState<SectionId>(readActiveSection);
  const [config, setConfig] = useState<SkillpackConfig | null>(null);
  const [registryUrl, setRegistryUrl] = useState('');
  const [repoUrl, setRepoUrl] = useState('');
  const [metaUrl, setMetaUrl] = useState('');
  const [status, setStatus] = useState<RegistryStatus | null>(null);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [query, setQuery] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [pathsOpen, setPathsOpen] = useState(false);
  const [consistency, setConsistency] = useState<ConsistencyReport | null>(
    null,
  );
  const [checkingConsistency, setCheckingConsistency] = useState(false);
  const [cleaningCache, setCleaningCache] = useState(false);

  const load = useCallback(async () => {
    const next = (await api.getConfig()) as SkillpackConfig;
    setConfig(next);
    setRegistryUrl(next.registry?.url ?? '');
    setRepoUrl(next.registry?.repoUrl ?? '');
    setMetaUrl(next.registry?.metaUrl ?? '');
    const [nextStatus, nextInfo] = await Promise.all([
      loadRegistryStatus().catch(() => null),
      api.appInfo().catch(() => null),
    ]);
    setStatus(nextStatus);
    setAppInfo(nextInfo as AppInfo | null);
  }, []);

  useEffect(() => {
    void load().catch((error: Error) => toast.error(error.message));
  }, [load]);

  const save = async (patch: Partial<SkillpackConfig>) => {
    if (!config) return;
    const next: SkillpackConfig = {
      ...config,
      ...patch,
      content: { ...config.content, ...(patch.content ?? {}) },
      targets: { ...config.targets, ...(patch.targets ?? {}) },
    };
    setConfig(next);
    try {
      await api.setConfig(next);
      if ('registry' in patch && patch.registry !== undefined) {
        clearRegistryIndex();
        clearRegistryStatus();
        clearRegistryTranslations();
        void loadRegistryStatus()
          .then((nextStatus) => setStatus(nextStatus))
          .catch(() => undefined);
      }
      if ('targets' in patch && patch.targets !== undefined) {
        invalidateInstalledData();
      }
      applyTheme(next.theme);
      toast.success(t('settings.saved'));
      notifyConfigChanged();
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const saveRegistry = async (patch: {
    url?: string | null;
    repoUrl?: string | null;
    metaUrl?: string | null;
    updateCheck?: 'daily' | 'weekly' | 'off';
  }) => {
    if (!config) return;
    await save({
      registry: {
        url: config.registry?.url ?? null,
        repoUrl: config.registry?.repoUrl ?? null,
        metaUrl: config.registry?.metaUrl ?? null,
        updateCheck: config.registry?.updateCheck ?? 'daily',
        ...patch,
      },
    });
  };

  const checkNow = async () => {
    setChecking(true);
    try {
      const result = (await api.registryCheckUpdate()) as RegistryUpdateStatus;
      setStatus(await loadRegistryStatus({ force: true }));
      if (result.error) toast.error(result.error);
      else if (result.available) {
        toast.success(
          t('settings.newIndex', {
            from: result.local.entryCount,
            to: result.remote?.entryCount ?? 0,
          }),
        );
      } else toast.success(t('settings.upToDate'));
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setChecking(false);
    }
  };

  const applyImported = (next: SkillpackConfig) => {
    setConfig(next);
    setLocale(next.language ?? 'en');
    setRegistryUrl(next.registry?.url ?? '');
    setRepoUrl(next.registry?.repoUrl ?? '');
    setMetaUrl(next.registry?.metaUrl ?? '');
    applyTheme(next.theme);
  };

  const clearCachesAfterConfigChange = () => {
    clearRegistryIndex();
    clearRegistryStatus();
    clearRegistryTranslations();
    invalidateInstalledData();
    resetAgentsSessionCache();
  };

  const reset = async () => {
    try {
      const next = (await api.resetConfig()) as SkillpackConfig;
      clearCachesAfterConfigChange();
      applyImported(next);
      await load();
      toast.success(t('settings.resetDone'));
      notifyConfigChanged();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setConfirmReset(false);
    }
  };

  const runConsistencyCheck = async () => {
    setCheckingConsistency(true);
    try {
      if (typeof api.checkConsistency !== 'function') {
        toast.error(t('settings.consistencyUnavailable'));
        return;
      }
      const report = await api.checkConsistency();
      setConsistency(report);
      if (report.ok) toast.success(t('settings.consistencyOk'));
      else {
        toast.info(
          t(
            countKey(
              'settings.consistencyIssues',
              locale,
              report.issues.length,
            ),
            {
              count: report.issues.length,
            },
          ),
        );
      }
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setCheckingConsistency(false);
    }
  };

  const cleanupUnusedCache = async () => {
    setCleaningCache(true);
    try {
      if (typeof api.cleanupCache !== 'function') {
        toast.error(t('settings.cacheCleanupUnavailable'));
        return;
      }
      const result = await api.cleanupCache();
      toast.success(
        result.removed.length > 0
          ? t('settings.cacheCleanupDone', { count: result.removed.length })
          : t('settings.noUnusedCache'),
      );
      if (result.warnings.length > 0) toast.info(result.warnings[0]);
      if (typeof api.checkConsistency === 'function') {
        setConsistency(await api.checkConsistency());
      }
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setCleaningCache(false);
    }
  };

  const exportConfig = async () => {
    setExporting(true);
    try {
      const path = await api.exportConfig();
      if (path) toast.success(t('settings.exportDone'));
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setExporting(false);
    }
  };

  const importConfig = async () => {
    setImporting(true);
    try {
      const next = await api.importConfig();
      if (next) {
        clearCachesAfterConfigChange();
        applyImported(next);
        await load();
        toast.success(t('settings.importDone'));
        notifyConfigChanged();
      }
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setImporting(false);
    }
  };

  const keywords = useMemo<Record<SectionId, string[]>>(
    () => ({
      general: [
        t('settings.group.appearance'),
        t('settings.group.window'),
        t('settings.closeBehavior'),
        t('settings.closeBehavior.quit'),
        t('settings.closeBehavior.minimize'),
        t('settings.closeBehavior.tray'),
        t('settings.language'),
        t('settings.theme'),
        t('settings.content'),
        t('settings.group.reset'),
        t('settings.reset'),
        t('settings.resetConfirmBody'),
      ],
      registry: [
        t('settings.section.registry'),
        t('settings.group.storeStatus'),
        t('settings.currentIndex'),
        t('settings.lastCheckedLabel'),
        t('settings.group.storeUpdates'),
        t('settings.updateCheck'),
        t('settings.group.customIndex'),
        t('settings.registryUrl'),
        t('settings.metaUrl'),
        t('settings.repoUrl'),
        t('settings.saveRegistry'),
        t('settings.group.storeMaintenance'),
        t('settings.sources'),
        t('settings.clearCache'),
      ],
      data: [
        t('settings.group.localData'),
        t('settings.dataDir'),
        t('settings.openDataFolder'),
        t('settings.group.backup'),
        t('settings.exportConfig'),
        t('settings.importConfig'),
        t('settings.group.troubleshooting'),
        t('settings.copyDiagnostics'),
        t('settings.openLogFolder'),
        t('settings.group.consistency'),
        t('settings.consistency'),
        t('settings.checkConsistency'),
        t('settings.cleanupUnusedCache'),
        t('settings.group.pathDetails'),
        t('settings.userHome'),
        t('settings.configPath'),
        t('settings.lockPath'),
        t('settings.logPath'),
      ],
      about: [
        t('settings.section.about'),
        t('settings.version'),
        t('settings.runtime'),
        t('settings.webview'),
        t('settings.license'),
        t('settings.description'),
        t('update.settingsTitle'),
      ],
    }),
    [t],
  );

  if (!config) return null;

  const needle = query.trim().toLowerCase();
  const sectionTitle = (id: SectionId) => t(SECTION_KEYS[id]);
  const visible = SECTIONS.filter(
    (id) =>
      !needle ||
      sectionTitle(id).toLowerCase().includes(needle) ||
      keywords[id].some((item) => item.toLowerCase().includes(needle)),
  );

  const current: SectionId | undefined = visible.includes(active)
    ? active
    : visible[0];

  const selectSection = (id: SectionId) => {
    setActive(id);
    localStorage.setItem(ACTIVE_SECTION_KEY, id);
  };

  const inputClass =
    'h-9 w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-panel)] px-3 text-sm';

  const pathRow = (label: string, value?: string | null) => (
    <SettingsRow
      title={<span className="text-[var(--color-muted)]">{label}</span>}
    >
      <span className="max-w-[420px] break-all text-right font-mono text-xs">
        {value ?? '—'}
      </span>
    </SettingsRow>
  );

  const themeOptions: Array<{
    value: SkillpackConfig['theme'];
    label: string;
    icon: LucideIcon;
  }> = [
    {
      value: 'system',
      label: t('settings.theme.system'),
      icon: Monitor,
    },
    { value: 'light', label: t('settings.theme.light'), icon: Sun },
    { value: 'dark', label: t('settings.theme.dark'), icon: Moon },
  ];

  const customIndexOpen = advancedOpen || Boolean(needle);
  const pathsVisible = pathsOpen || Boolean(needle);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-full sm:w-72">
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder={t('settings.search')}
          />
        </div>
        {needle && (
          <span className="text-xs text-[var(--color-muted)]">
            {t(countKey('settings.matches', locale, visible.length), {
              count: visible.length,
            })}
          </span>
        )}
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon={SearchX}
          title={t('settings.noMatchesTitle')}
          description={t('settings.noMatchesBody')}
          action={
            <Button variant="secondary" onClick={() => setQuery('')}>
              <X size={16} aria-hidden="true" />
              {t('common.clearSearch')}
            </Button>
          }
        />
      ) : (
        <div className="grid min-h-0 flex-1 gap-5 md:grid-cols-[190px_1fr]">
          <nav className="space-y-1" aria-label={t('settings.title')}>
            {visible.map((id) => {
              const Icon = SECTION_ICONS[id];
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={current === id ? 'page' : undefined}
                  onClick={() => selectSection(id)}
                  className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition ${
                    current === id
                      ? 'bg-[var(--color-accent-soft)] font-medium text-[var(--color-accent-soft-ink)]'
                      : 'text-[var(--color-muted)] hover:bg-[var(--color-overlay)] hover:text-[var(--color-ink)]'
                  }`}
                >
                  <Icon size={16} aria-hidden="true" />
                  {sectionTitle(id)}
                </button>
              );
            })}
          </nav>

          <div className="min-h-0 overflow-y-auto pr-1">
            {current === 'general' && (
              <SettingsSection
                id="general"
                title={t('settings.section.general')}
              >
                <SettingsGroup title={t('settings.group.appearance')}>
                  <SettingsRow
                    title={t('settings.theme')}
                    description={t('settings.theme.description')}
                  >
                    <fieldset className="m-0 inline-flex min-w-0 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-panel)] p-0.5">
                      <legend className="sr-only">{t('settings.theme')}</legend>
                      {themeOptions.map((option) => {
                        const Icon = option.icon;
                        const selected = config.theme === option.value;
                        return (
                          <button
                            key={option.value}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => void save({ theme: option.value })}
                            className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition ${
                              selected
                                ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent-soft-ink)]'
                                : 'text-[var(--color-muted)] hover:bg-[var(--color-overlay)] hover:text-[var(--color-ink)]'
                            }`}
                          >
                            <Icon size={14} aria-hidden="true" />
                            {option.label}
                          </button>
                        );
                      })}
                    </fieldset>
                  </SettingsRow>
                  <SettingsRow
                    title={t('settings.language')}
                    description={t('settings.language.description')}
                  >
                    <select
                      aria-label={t('settings.language')}
                      className={`${inputClass} w-40`}
                      value={config.language ?? 'en'}
                      onChange={(event) => {
                        const language = event.target.value as AppLanguage;
                        setLocale(language);
                        void save({ language });
                      }}
                    >
                      <option value="en">English</option>
                      <option value="zh-CN">中文</option>
                    </select>
                  </SettingsRow>
                  <SettingsRow
                    title={t('settings.content')}
                    description={t('settings.content.description')}
                  >
                    <select
                      aria-label={t('settings.content')}
                      className={`${inputClass} w-80 max-w-full`}
                      value={config.content.failOn}
                      onChange={(event) =>
                        void save({
                          content: {
                            failOn: event.target
                              .value as SkillpackConfig['content']['failOn'],
                          },
                        })
                      }
                    >
                      <option value="none">{t('settings.content.none')}</option>
                      <option value="review">
                        {t('settings.content.review')}
                      </option>
                    </select>
                  </SettingsRow>
                </SettingsGroup>

                <SettingsGroup title={t('settings.group.window')}>
                  <SettingsRow
                    title={t('settings.closeBehavior')}
                    description={t('settings.closeBehavior.description')}
                  >
                    <select
                      aria-label={t('settings.closeBehavior')}
                      className={`${inputClass} w-56`}
                      value={config.closeBehavior ?? 'quit'}
                      onChange={(event) => {
                        const closeBehavior = event.target.value as NonNullable<
                          SkillpackConfig['closeBehavior']
                        >;
                        void save({ closeBehavior });
                        if (closeBehavior === 'tray') {
                          toast.info(t('settings.closeBehavior.trayHint'));
                        }
                      }}
                    >
                      <option value="quit">
                        {t('settings.closeBehavior.quit')}
                      </option>
                      <option value="minimize">
                        {t('settings.closeBehavior.minimize')}
                      </option>
                      <option value="tray">
                        {t('settings.closeBehavior.tray')}
                      </option>
                    </select>
                  </SettingsRow>
                </SettingsGroup>

                <SettingsGroup title={t('settings.group.reset')}>
                  <SettingsRow
                    title={t('settings.reset')}
                    description={t('settings.reset.description')}
                  >
                    <Button
                      variant="danger"
                      onClick={() => setConfirmReset(true)}
                    >
                      <RotateCcw size={16} aria-hidden="true" />
                      {t('settings.reset')}
                    </Button>
                  </SettingsRow>
                </SettingsGroup>
              </SettingsSection>
            )}

            {current === 'registry' && (
              <SettingsSection id="registry" title={sectionTitle('registry')}>
                <SettingsGroup title={t('settings.group.storeStatus')}>
                  <SettingsRow
                    title={t('settings.currentIndex')}
                    description={
                      status?.fromCache
                        ? t(
                            countKey(
                              'settings.lastIndex',
                              locale,
                              status.entryCount,
                            ),
                            {
                              count: status.entryCount,
                              time:
                                (status.fetchedAt ?? status.indexGeneratedAt)
                                  ? formatDateTime(
                                      (status.fetchedAt ??
                                        status.indexGeneratedAt) as string,
                                      locale,
                                    )
                                  : t('common.unknown'),
                            },
                          )
                        : t('settings.noIndex')
                    }
                  >
                    <Badge
                      tone={
                        status?.custom
                          ? 'medium'
                          : status?.bundled
                            ? 'neutral'
                            : 'low'
                      }
                    >
                      {status?.custom
                        ? t('settings.indexCustom')
                        : status?.bundled
                          ? t('settings.indexBuiltIn')
                          : t('settings.indexOfficial')}
                    </Badge>
                  </SettingsRow>
                  <SettingsRow
                    title={t('settings.lastCheckedLabel')}
                    description={t(
                      countKey(
                        'settings.lastChecked',
                        locale,
                        status?.entryCount ?? 0,
                      ),
                      {
                        time: status?.lastCheckedAt
                          ? formatDateTime(status.lastCheckedAt, locale)
                          : t('settings.neverChecked'),
                        count: status?.entryCount ?? 0,
                      },
                    )}
                  >
                    <Button
                      variant="secondary"
                      onClick={() => void checkNow()}
                      disabled={checking}
                    >
                      <RefreshCw
                        size={16}
                        aria-hidden="true"
                        className={checking ? 'animate-spin' : undefined}
                      />
                      {checking
                        ? t('settings.checking')
                        : t('settings.checkNow')}
                    </Button>
                  </SettingsRow>
                </SettingsGroup>

                <SettingsGroup title={t('settings.group.storeUpdates')}>
                  <SettingsRow
                    title={t('settings.updateCheck')}
                    description={t('settings.updateCheck.description')}
                  >
                    <select
                      aria-label={t('settings.updateCheck')}
                      className={`${inputClass} w-40`}
                      value={config.registry?.updateCheck ?? 'daily'}
                      onChange={(event) =>
                        void saveRegistry({
                          updateCheck: event.target.value as
                            | 'daily'
                            | 'weekly'
                            | 'off',
                        })
                      }
                    >
                      <option value="daily">
                        {t('settings.updateCheck.daily')}
                      </option>
                      <option value="weekly">
                        {t('settings.updateCheck.weekly')}
                      </option>
                      <option value="off">
                        {t('settings.updateCheck.off')}
                      </option>
                    </select>
                  </SettingsRow>
                </SettingsGroup>

                <details
                  open={customIndexOpen}
                  onToggle={(event) =>
                    setAdvancedOpen(event.currentTarget.open)
                  }
                  className="group overflow-hidden rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)]"
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 hover:bg-[var(--color-overlay)] [&::-webkit-details-marker]:hidden">
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">
                        {t('settings.group.customIndex')}
                      </span>
                      <span className="mt-0.5 block text-xs text-[var(--color-muted)]">
                        {t('settings.group.customIndexDescription')}
                      </span>
                    </span>
                    <ChevronDown
                      size={16}
                      aria-hidden="true"
                      className="shrink-0 text-[var(--color-muted)] transition group-open:rotate-180"
                    />
                  </summary>
                  <div className="divide-y divide-[var(--color-border)] border-t border-[var(--color-border)]">
                    <SettingsRow
                      title={t('settings.registryUrl')}
                      description={t('settings.registryUrl.description')}
                    >
                      <input
                        aria-label={t('settings.registryUrl')}
                        value={registryUrl}
                        onChange={(event) => setRegistryUrl(event.target.value)}
                        placeholder="https://raw.githubusercontent.com/..."
                        className={`${inputClass} w-80 max-w-full`}
                      />
                    </SettingsRow>
                    <SettingsRow
                      title={t('settings.metaUrl')}
                      description={t('settings.metaUrl.description')}
                    >
                      <input
                        aria-label={t('settings.metaUrl')}
                        value={metaUrl}
                        onChange={(event) => setMetaUrl(event.target.value)}
                        placeholder="https://example.com/index.meta.json"
                        className={`${inputClass} w-80 max-w-full`}
                      />
                    </SettingsRow>
                    <SettingsRow
                      title={t('settings.repoUrl')}
                      description={t('settings.repoUrl.description')}
                    >
                      <input
                        aria-label={t('settings.repoUrl')}
                        value={repoUrl}
                        onChange={(event) => setRepoUrl(event.target.value)}
                        placeholder="https://github.com/owner/repo"
                        className={`${inputClass} w-80 max-w-full`}
                      />
                    </SettingsRow>
                    <div className="flex justify-end px-4 py-3">
                      <Button
                        variant="secondary"
                        onClick={() =>
                          void saveRegistry({
                            url: registryUrl.trim() || null,
                            repoUrl: repoUrl.trim() || null,
                            metaUrl: metaUrl.trim() || null,
                          })
                        }
                      >
                        <Save size={16} aria-hidden="true" />
                        {t('settings.saveRegistry')}
                      </Button>
                    </div>
                  </div>
                </details>

                <SettingsGroup title={t('settings.group.storeMaintenance')}>
                  <SettingsRow
                    title={t('settings.sources')}
                    description={t('settings.sources.description')}
                  >
                    <Button
                      variant="secondary"
                      onClick={() => setSourcesOpen(true)}
                    >
                      <Database size={16} aria-hidden="true" />
                      {t('settings.sources')}
                    </Button>
                  </SettingsRow>
                  <SettingsRow
                    title={t('settings.clearCache')}
                    description={t('settings.clearCache.description')}
                  >
                    <Button
                      variant="secondary"
                      onClick={() => {
                        void api
                          .registryClearCache()
                          .then(async () => {
                            clearRegistryIndex();
                            clearRegistryStatus();
                            clearRegistryTranslations();
                            toast.success(t('settings.cacheCleared'));
                            const next = await loadRegistryStatus({
                              force: true,
                            }).catch(() => null);
                            setStatus(next);
                          })
                          .catch((error: Error) => toast.error(error.message));
                      }}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                      {t('settings.clearCache')}
                    </Button>
                  </SettingsRow>
                </SettingsGroup>
              </SettingsSection>
            )}

            {current === 'data' && (
              <SettingsSection id="data" title={sectionTitle('data')}>
                <SettingsGroup title={t('settings.group.localData')}>
                  <SettingsRow
                    title={
                      <span className="flex flex-wrap items-center gap-2">
                        <span>{t('settings.dataDir')}</span>
                        <span className="break-all font-mono text-xs font-normal text-[var(--color-muted)]">
                          {appInfo?.dataDir ?? '—'}
                        </span>
                      </span>
                    }
                    description={t('settings.dataDir.description')}
                  >
                    <Button
                      variant="secondary"
                      onClick={() =>
                        void api
                          .openDataFolder()
                          .catch((error: Error) => toast.error(error.message))
                      }
                    >
                      <FolderOpen size={16} aria-hidden="true" />
                      {t('settings.openDataFolder')}
                    </Button>
                  </SettingsRow>
                </SettingsGroup>

                <SettingsGroup title={t('settings.group.backup')}>
                  <SettingsRow
                    title={t('settings.exportConfig')}
                    description={t('settings.exportConfig.description')}
                  >
                    <AsyncButton
                      variant="secondary"
                      busy={exporting}
                      onClick={() => void exportConfig()}
                    >
                      <Download size={16} aria-hidden="true" />
                      {t('settings.exportConfig')}
                    </AsyncButton>
                  </SettingsRow>
                  <SettingsRow
                    title={t('settings.importConfig')}
                    description={t('settings.importConfig.description')}
                  >
                    <AsyncButton
                      variant="secondary"
                      busy={importing}
                      onClick={() => void importConfig()}
                    >
                      <Upload size={16} aria-hidden="true" />
                      {t('settings.importConfig')}
                    </AsyncButton>
                  </SettingsRow>
                  <p className="px-4 py-3 text-xs text-[var(--color-muted)]">
                    {t('settings.exportHint')}
                  </p>
                </SettingsGroup>

                <SettingsGroup title={t('settings.group.troubleshooting')}>
                  <SettingsRow
                    title={t('settings.copyDiagnostics')}
                    description={t('settings.diagnostics.description')}
                  >
                    <Button
                      variant="secondary"
                      onClick={() => {
                        if (typeof api.diagnostics !== 'function') {
                          toast.error(t('settings.diagnosticsUnavailable'));
                          return;
                        }
                        void api
                          .diagnostics()
                          .then((text) => api.copyText({ text }))
                          .then(() =>
                            toast.success(t('settings.diagnosticsCopied')),
                          )
                          .catch((error: Error) => toast.error(error.message));
                      }}
                    >
                      <Copy size={16} aria-hidden="true" />
                      {t('settings.copyDiagnostics')}
                    </Button>
                  </SettingsRow>
                  <SettingsRow
                    title={t('settings.openLogFolder')}
                    description={t('settings.openLogFolder.description')}
                  >
                    <Button
                      variant="secondary"
                      onClick={() =>
                        void api
                          .openLogFolder()
                          .catch((error: Error) => toast.error(error.message))
                      }
                    >
                      <FolderOpen size={16} aria-hidden="true" />
                      {t('settings.openLogFolder')}
                    </Button>
                  </SettingsRow>
                </SettingsGroup>

                <SettingsGroup title={t('settings.group.activity')}>
                  <RecentActivity />
                </SettingsGroup>

                <SettingsGroup title={t('settings.group.consistency')}>
                  <SettingsRow
                    title={t('settings.consistency')}
                    description={t('settings.consistency.description')}
                  >
                    <Button
                      variant="secondary"
                      disabled={checkingConsistency}
                      onClick={() => void runConsistencyCheck()}
                    >
                      <ShieldCheck size={16} aria-hidden="true" />
                      {checkingConsistency
                        ? t('settings.checking')
                        : t('settings.checkConsistency')}
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={cleaningCache}
                      onClick={() => void cleanupUnusedCache()}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                      {cleaningCache
                        ? t('settings.cleaningCache')
                        : t('settings.cleanupUnusedCache')}
                    </Button>
                  </SettingsRow>
                  {consistency && (
                    <div className="space-y-2 px-4 py-3 text-xs">
                      <p
                        className={
                          consistency.ok
                            ? 'text-[var(--color-success)]'
                            : 'text-[var(--color-warning)]'
                        }
                      >
                        {consistency.ok
                          ? t('settings.consistencyOk')
                          : t(
                              countKey(
                                'settings.consistencyIssues',
                                locale,
                                consistency.issues.length,
                              ),
                              { count: consistency.issues.length },
                            )}
                        {' · '}
                        {t('settings.consistencySummary', {
                          skills: consistency.lockSkills,
                          packages: consistency.lockPackages,
                          caches: consistency.sourceCacheDirs,
                        })}
                      </p>
                      {consistency.issues.length > 0 && (
                        <ul className="space-y-1.5">
                          {consistency.issues.map((issue) => (
                            <li
                              key={`${issue.kind}:${issue.path ?? ''}:${issue.message}`}
                              className="rounded-md border border-[var(--color-border)] bg-[var(--color-panel)] px-2.5 py-2"
                            >
                              <div className="font-medium">
                                {t(
                                  ISSUE_KEYS[issue.kind] ??
                                    'settings.consistency.issue.other',
                                )}
                              </div>
                              {issue.path && (
                                <div className="mt-0.5 break-all font-mono text-[11px] text-[var(--color-muted)]">
                                  {issue.path}
                                </div>
                              )}
                              <div className="mt-0.5 text-[var(--color-muted)]">
                                {issue.message}
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </SettingsGroup>

                <details
                  open={pathsVisible}
                  onToggle={(event) => setPathsOpen(event.currentTarget.open)}
                  className="group overflow-hidden rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)]"
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 hover:bg-[var(--color-overlay)] [&::-webkit-details-marker]:hidden">
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">
                        {t('settings.group.pathDetails')}
                      </span>
                      <span className="mt-0.5 block text-xs text-[var(--color-muted)]">
                        {t('settings.group.pathDetailsDescription')}
                      </span>
                    </span>
                    <ChevronDown
                      size={16}
                      aria-hidden="true"
                      className="shrink-0 text-[var(--color-muted)] transition group-open:rotate-180"
                    />
                  </summary>
                  <div className="divide-y divide-[var(--color-border)] border-t border-[var(--color-border)]">
                    {pathRow(t('settings.userHome'), appInfo?.home)}
                    {pathRow(t('settings.dataDir'), appInfo?.dataDir)}
                    {pathRow(t('settings.configPath'), appInfo?.configPath)}
                    {pathRow(t('settings.lockPath'), appInfo?.lockPath)}
                    {pathRow(t('settings.logPath'), appInfo?.logPath)}
                  </div>
                </details>
              </SettingsSection>
            )}

            {current === 'about' && (
              <SettingsSection id="about" title={sectionTitle('about')}>
                <p className="text-sm text-[var(--color-muted)]">
                  {t('settings.description')}
                </p>
                <SettingsGroup title={t('settings.group.about')}>
                  <SettingsRow title={t('settings.version')}>
                    <span className="font-mono text-sm">
                      {appInfo?.version ?? '—'}
                    </span>
                  </SettingsRow>
                  <SettingsRow title={t('settings.runtime')}>
                    <span className="text-sm">{appInfo?.runtime ?? '—'}</span>
                  </SettingsRow>
                  <SettingsRow title={t('settings.webview')}>
                    <span className="text-sm">{appInfo?.webview ?? '—'}</span>
                  </SettingsRow>
                  <SettingsRow title={t('settings.license')}>
                    <span className="text-sm">{appInfo?.license ?? '—'}</span>
                  </SettingsRow>
                  <AppUpdateSettings />
                </SettingsGroup>
              </SettingsSection>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmReset}
        title={t('settings.resetConfirmTitle')}
        description={t('settings.resetConfirmBody')}
        confirmLabel={t('settings.resetConfirm')}
        cancelLabel={t('common.cancel')}
        onCancel={() => setConfirmReset(false)}
        onConfirm={() => void reset()}
      />

      {sourcesOpen && <RegistrySources onClose={() => setSourcesOpen(false)} />}
    </div>
  );
}

export function SettingsDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]" />
        <Dialog.Content
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement)
              .querySelector('input')
              ?.focus();
          }}
          className="fixed left-1/2 top-1/2 z-50 flex h-[min(680px,88vh)] w-[min(900px,92vw)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[var(--radius-card)] bg-[var(--color-panel)] shadow-[var(--shadow-card)]"
        >
          <div className="flex items-start justify-between gap-4 border-b border-[var(--color-border)] px-5 py-4">
            <div>
              <Dialog.Title className="text-lg font-semibold">
                {t('settings.title')}
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-sm text-[var(--color-muted)]">
                {t('settings.subtitle')}
              </Dialog.Description>
            </div>
            <button
              type="button"
              aria-label={t('common.close')}
              onClick={onClose}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--color-muted)] hover:bg-[var(--color-overlay)] hover:text-[var(--color-ink)]"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          <div className="min-h-0 flex-1 px-5 py-4">
            <SettingsPanel />
          </div>
          <div className="flex justify-end border-t border-[var(--color-border)] px-5 py-3">
            <Button variant="primary" onClick={onClose}>
              <Check size={16} aria-hidden="true" />
              {t('settings.done')}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
