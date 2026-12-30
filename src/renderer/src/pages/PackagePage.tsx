import { requiresContentConfirmation } from '@shared/content-policy';
import { classifyFailure } from '@shared/failures';
import type {
  ComponentPreview,
  ComponentStatus,
  HostVerifyResult,
  InstalledPackage,
  InstallProgressEvent,
  InstallResult,
  RegistryEntry,
  RegistryIndex,
  RegistryTranslations,
  TargetStatus,
  UpdatePackageResult,
} from '@shared/ipc';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  FileText,
  Info,
  Languages,
  Loader2,
  RefreshCw,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { api } from '../api';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ContentConfirmDialog } from '../components/ContentConfirmDialog';
import { ContentDetailsDialog } from '../components/ContentDetailsDialog';
import { EmptyState } from '../components/EmptyState';
import {
  type InstallFailure,
  InstallFailureDialog,
} from '../components/InstallFailureDialog';
import { ReloadReminder } from '../components/ReloadReminder';
import { TargetPickerDialog } from '../components/TargetPickerDialog';
import { UpdateReportDialog } from '../components/UpdateReportDialog';
import { VerificationBadge } from '../components/VerificationBadge';
import { type MessageKey, useI18n } from '../i18n';
import { licenseLabel, licenseNote } from '../i18n/license';
import { useInstalledData } from '../installed-store';
import { loadRegistryIndex } from '../registry-store';
import { requestOpenSettings } from '../settings-events';
import { loadRegistryTranslations } from '../translation-store';

interface SkillText {
  loading: boolean;
  text: string | null;
  error?: string;
}

interface RegistryInstallResponse {
  results: InstallResult[];
  acquiredBy?: string;
  attempts?: Array<{
    transport: string;
    outcome: string;
    bytes?: number;
    elapsedMs?: number;
    error?: string;
  }>;
}

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

function newJobId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `install-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function PackagePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const focusSkills = searchParams.get('focus') === 'skills';
  const skillsRef = useRef<HTMLElement | null>(null);
  const skillSearchRef = useRef<HTMLInputElement | null>(null);
  const { locale, t } = useI18n();
  const [index, setIndex] = useState<RegistryIndex | null>(null);
  const [loading, setLoading] = useState(true);
  const [targets, setTargets] = useState<TargetStatus[]>([]);
  const [selectedTargets, setSelectedTargets] = useState<string[]>([]);
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<InstallResult[] | null>(null);
  const [progress, setProgress] = useState<InstallProgressEvent | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [installSource, setInstallSource] = useState<{
    transport: string;
    attempts: number;
  } | null>(null);
  const [installDuration, setInstallDuration] = useState<number | null>(null);
  const activeJobRef = useRef<string | null>(null);
  const [failure, setFailure] = useState<InstallFailure | null>(null);
  const [verified, setVerified] = useState<Record<string, HostVerifyResult>>(
    {},
  );
  const [skillQuery, setSkillQuery] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [texts, setTexts] = useState<Record<string, SkillText>>({});
  const [componentPreview, setComponentPreview] =
    useState<ComponentPreview | null>(null);
  const [componentState, setComponentState] = useState<
    'loading' | 'ready' | 'error'
  >('loading');
  const [componentStatus, setComponentStatus] =
    useState<ComponentStatus | null>(null);
  const [componentsBusy, setComponentsBusy] = useState(false);
  const [installHooks, setInstallHooks] = useState(false);
  const [hooksDialogOpen, setHooksDialogOpen] = useState(false);
  const [contentDialogOpen, setContentDialogOpen] = useState(false);
  const [contentInfoOpen, setContentInfoOpen] = useState(false);
  const [contentAcknowledged, setContentAcknowledged] = useState(false);
  const [targetDialogOpen, setTargetDialogOpen] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const [translations, setTranslations] = useState<RegistryTranslations>({
    entries: {},
    skills: {},
  });
  const [componentsMessage, setComponentsMessage] = useState<string | null>(
    null,
  );
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false);
  const [updateReport, setUpdateReport] = useState<UpdatePackageResult | null>(
    null,
  );
  const { data: installedData, reload: reloadInstalled } = useInstalledData();
  const targetsInitialized = useRef(false);

  const entry: RegistryEntry | null =
    index?.entries.find((item) => item.id === id) ?? null;
  const skills = entry?.skills ?? [];
  const content = entry?.content;
  const needsContentConfirmation = requiresContentConfirmation(content);
  const componentCount = entry?.components
    ? entry.components.commands +
      entry.components.agents +
      entry.components.hooks
    : 0;
  const risky = entry?.tier === 'community' || entry?.license === 'unknown';
  const installedPackage: InstalledPackage | null = useMemo(
    () => installedData?.overview.packages.find((pkg) => pkg.id === id) ?? null,
    [installedData, id],
  );

  useEffect(() => {
    loadRegistryIndex()
      .then((next) => setIndex(next as RegistryIndex))
      .catch((error: Error) => toast.error(error.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (locale !== 'zh-CN') return;
    loadRegistryTranslations()
      .then(setTranslations)
      .catch(() => undefined);
  }, [locale]);

  useEffect(() => {
    void reloadInstalled();
  }, [reloadInstalled]);

  useEffect(() => {
    if (!installedData) return;
    const detected = installedData.targets.filter(
      (target) => target.exists && target.writable,
    );
    setTargets(detected);
    if (!targetsInitialized.current) {
      targetsInitialized.current = true;
      setSelectedTargets(detected.map((target) => target.id));
    }
  }, [installedData]);

  useEffect(() => {
    setSelectedSkills((entry?.skills ?? []).map((skill) => skill.id));
    setContentAcknowledged(false);
    setShowOriginal(false);
  }, [entry]);

  useEffect(() => {
    if (!entry || !focusSkills) return;
    skillsRef.current?.scrollIntoView?.({
      block: 'start',
      behavior: 'smooth',
    });
    skillSearchRef.current?.focus();
  }, [entry, focusSkills]);

  useEffect(() => {
    if (!entry) return;
    setComponentState('loading');
    api
      .registryComponentPreview({ packageId: entry.id })
      .then((preview) => {
        setComponentPreview(preview);
        setComponentState('ready');
      })
      .catch(() => {
        setComponentPreview(null);
        setComponentState('error');
      });
    api
      .registryComponentStatus({ packageId: entry.id })
      .then(setComponentStatus)
      .catch(() => setComponentStatus(null));
  }, [entry]);

  const filteredSkills = useMemo(() => {
    const query = skillQuery.trim().toLowerCase();
    if (!query) return skills;
    return skills.filter((skill) =>
      `${skill.name} ${skill.description} ${
        translations.skills[skill.id] ?? ''
      }`
        .toLowerCase()
        .includes(query),
    );
  }, [skills, skillQuery, translations]);

  const toggleSkill = (skillId: string) => {
    setSelectedSkills((current) =>
      current.includes(skillId)
        ? current.filter((item) => item !== skillId)
        : [...current, skillId],
    );
  };

  const loadSkillText = (skillId: string) => {
    if (!entry || texts[skillId]) return;
    setTexts((current) => ({
      ...current,
      [skillId]: { loading: true, text: null },
    }));
    api
      .registrySkillContent({ packageId: entry.id, skillId })
      .then((result) =>
        setTexts((current) => ({
          ...current,
          [skillId]: {
            loading: false,
            text: result.text,
            error: result.error,
          },
        })),
      )
      .catch((error: Error) =>
        setTexts((current) => ({
          ...current,
          [skillId]: { loading: false, text: null, error: error.message },
        })),
      );
  };

  const toggleExpanded = (skillId: string) => {
    const next = expanded === skillId ? null : skillId;
    setExpanded(next);
    if (next) loadSkillText(next);
  };

  useEffect(() => {
    if (typeof api.onInstallProgress !== 'function') return;
    return api.onInstallProgress((event) => {
      if (!activeJobRef.current || event.jobId !== activeJobRef.current) {
        return;
      }
      setProgress(event);
    });
  }, []);

  const cancelInstall = async () => {
    if (!activeJobId || cancelling) return;
    if (typeof api.cancelInstall !== 'function') return;
    setCancelling(true);
    try {
      await api.cancelInstall({ jobId: activeJobId });
    } catch (error) {
      setCancelling(false);
      toast.error((error as Error).message);
    }
  };

  const updatePackage = async () => {
    if (!entry || typeof api.skillsUpdate !== 'function') {
      toast.error(t('common.unknown'));
      return;
    }
    const jobId = newJobId();
    activeJobRef.current = jobId;
    setActiveJobId(jobId);
    setBusy(true);
    setProgress(null);
    setCancelling(false);
    setFailure(null);
    setResults(null);
    setUpdateDialogOpen(false);
    try {
      const result = (await api.skillsUpdate({
        packageId: entry.id,
        confirmRisks: true,
        confirmContent: true,
        jobId,
      })) as UpdatePackageResult;
      setUpdateReport(result);
      if (result.ok) toast.success(t('skills.updateDone'));
      else toast.error(t('skills.updateFailed'));
      await reloadInstalled(true);
    } catch (error) {
      const message = (error as Error).message;
      if (/installation cancelled/i.test(message)) {
        toast.info(t('install.cancelled'));
      } else {
        toast.error(message);
      }
    } finally {
      activeJobRef.current = null;
      setActiveJobId(null);
      setProgress(null);
      setCancelling(false);
      setBusy(false);
    }
  };

  const install = async (contentConfirmed = contentAcknowledged) => {
    if (!entry) return;
    const jobId = newJobId();
    activeJobRef.current = jobId;
    setActiveJobId(jobId);
    setProgress(null);
    setCancelling(false);
    setFailure(null);
    setResults(null);
    setInstallSource(null);
    setInstallDuration(null);
    setBusy(true);
    const startedAt = Date.now();
    try {
      const next = (await api.registryInstall({
        id: entry.id,
        targetIds: selectedTargets,
        skillIds: selectedSkills,
        confirmRisks: risky ? confirmed : undefined,
        confirmContent: contentConfirmed ? true : undefined,
        jobId,
      })) as RegistryInstallResponse;
      setResults(next.results);
      setInstallDuration(Date.now() - startedAt);
      if (next.acquiredBy) {
        setInstallSource({
          transport: next.acquiredBy,
          attempts: next.attempts?.length ?? 1,
        });
      }
      setVerified({});
      if (typeof api.verifySkill === 'function') {
        for (const result of next.results) {
          if (!result.ok) continue;
          const skillName = result.skillName ?? entry.name;
          const key = `${result.skillId ?? skillName}:${result.targetId}`;
          void api
            .verifySkill({ targetId: result.targetId, skillName })
            .then((value) =>
              setVerified((previous) => ({ ...previous, [key]: value })),
            )
            .catch(() => undefined);
        }
      }
      toast.success(t('detail.installed'));
      void reloadInstalled(true);
    } catch (error) {
      const message = (error as Error).message;
      if (/installation cancelled/i.test(message)) {
        toast.info(t('install.cancelled'));
      } else {
        setFailure({
          code: classifyFailure(error),
          skillName: entry.name,
          sourceUrl: entry.source.url,
          detail: message,
        });
      }
    } finally {
      activeJobRef.current = null;
      setActiveJobId(null);
      setProgress(null);
      setCancelling(false);
      setContentAcknowledged(false);
      setBusy(false);
    }
  };

  const startInstall = () => {
    if (needsContentConfirmation && !contentAcknowledged) {
      setContentDialogOpen(true);
      return;
    }
    void install(contentAcknowledged);
  };

  const transportLabel = (transport?: string) => {
    if (!transport) return '';
    return t(`install.transport.${transport}` as MessageKey);
  };
  const progressPercent =
    progress?.stage === 'download' &&
    progress.bytesTotal &&
    progress.bytesTotal > 0
      ? Math.min(
          100,
          Math.round(
            ((progress.bytesDownloaded ?? 0) / progress.bytesTotal) * 100,
          ),
        )
      : null;
  const progressStage = (() => {
    if (!progress) return t('install.stage.resolve');
    switch (progress.stage) {
      case 'resolve':
        return t('install.stage.resolve');
      case 'source':
        return t('install.stage.source', {
          transport: transportLabel(progress.transport),
        });
      case 'download':
        return t('install.stage.download', {
          transport: transportLabel(progress.transport),
        });
      case 'extract':
        return t('install.stage.extract');
      case 'verify':
        return t('install.stage.verify');
      case 'content':
        return t('install.stage.content', {
          skill: progress.skillName ?? '',
          index: progress.skillIndex ?? 1,
          total: progress.skillTotal ?? 1,
        });
      case 'install':
        return t('install.stage.install', {
          skill: progress.skillName ?? '',
          targets: (progress.targets ?? [])
            .map((id) => targets.find((target) => target.id === id)?.name ?? id)
            .join(', '),
        });
      default:
        return t('install.stage.resolve');
    }
  })();
  const progressDetail = (() => {
    if (!progress) return '';
    if (progress.stage === 'download') {
      const parts: string[] = [];
      if (progress.bytesTotal && progress.bytesTotal > 0) {
        parts.push(
          `${formatBytes(progress.bytesDownloaded ?? 0)} / ${formatBytes(progress.bytesTotal)}`,
        );
      } else if ((progress.bytesDownloaded ?? 0) > 0) {
        parts.push(formatBytes(progress.bytesDownloaded ?? 0));
      }
      if (progress.filesTotal) {
        parts.push(
          t('install.progress.files', {
            done: progress.filesDone ?? 0,
            total: progress.filesTotal,
          }),
        );
      }
      return parts.join(' · ');
    }
    if (
      progress.stage === 'source' &&
      progress.status === 'failed' &&
      progress.transport
    ) {
      return t('install.sourceFailedNotice', {
        transport: transportLabel(progress.transport),
      });
    }
    return '';
  })();

  const targetsSummary =
    targets.length === 0
      ? t('package.noTargets')
      : selectedTargets.length === targets.length
        ? t('package.targetsAllDetected', { count: selectedTargets.length })
        : t('package.targetsSelected', { count: selectedTargets.length });

  const supportedTargets = selectedTargets.filter((targetId) => {
    const support = componentPreview?.hosts[targetId];
    return Boolean(support && (support.commands || support.agents));
  });
  const hooksSupported =
    selectedTargets.includes('claude') &&
    Boolean(componentPreview?.hosts.claude?.hooks) &&
    (componentPreview?.hooks.length ?? 0) > 0;
  const hookEvents = (componentPreview?.hooks ?? []).map((hook) => hook.event);

  const runComponentInstall = async (withHooks: boolean) => {
    if (!entry) return;
    setComponentsBusy(true);
    try {
      const result = await api.registryInstallComponents({
        packageId: entry.id,
        targetIds: selectedTargets,
        hooks: withHooks,
      });
      setComponentStatus(
        await api.registryComponentStatus({ packageId: entry.id }),
      );
      setComponentsMessage(
        result.hooks
          ? t('components.installedWithHooks', {
              count: result.files.length,
              events: result.hooks.events.join(', '),
            })
          : t('components.installed', { count: result.files.length }),
      );
      if (result.warnings.length > 0) toast.info(result.warnings[0]);
      void reloadInstalled(true);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setComponentsBusy(false);
      setHooksDialogOpen(false);
    }
  };

  const removeComponents = async () => {
    if (!entry) return;
    setComponentsBusy(true);
    try {
      const result = await api.registryRemoveComponents({
        packageId: entry.id,
      });
      setComponentStatus({
        installed: false,
        commands: 0,
        agents: 0,
        hooks: [],
        runtimePath: null,
      });
      setComponentsMessage(t('components.removed'));
      if (result?.warnings?.length) toast.info(result.warnings[0]);
      void reloadInstalled(true);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setComponentsBusy(false);
    }
  };

  const onInstallComponents = () => {
    if (installHooks && hooksSupported) setHooksDialogOpen(true);
    else void runComponentInstall(false);
  };

  if (loading) {
    return (
      <p className="text-sm text-[var(--color-muted)]">{t('common.loading')}</p>
    );
  }

  if (!entry) {
    return (
      <div className="flex h-full flex-col">
        <Button variant="secondary" onClick={() => navigate('/discover')}>
          <ArrowLeft size={16} aria-hidden="true" />
          {t('package.back')}
        </Button>
        <div className="mt-6">
          <EmptyState
            icon={FileText}
            title={t('package.notFoundTitle')}
            description={t('package.notFoundBody')}
          />
        </div>
      </div>
    );
  }

  const license = licenseLabel(entry.license, t);
  const licenseNoteText = licenseNote(entry.license, t);
  const translatedDescription = translations.entries[entry.id];
  const description =
    locale === 'zh-CN' && !showOriginal && translatedDescription
      ? translatedDescription
      : entry.description;
  const hasTranslation =
    Boolean(translatedDescription) ||
    skills.some((skill) => translations.skills[skill.id]);
  const skillDescription = (skill: { id: string; description: string }) =>
    locale === 'zh-CN' && !showOriginal
      ? (translations.skills[skill.id] ?? skill.description)
      : skill.description;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b border-[var(--color-border)] pb-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <Button variant="secondary" onClick={() => navigate('/discover')}>
              <ArrowLeft size={16} aria-hidden="true" />
              {t('package.back')}
            </Button>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold">{entry.name}</h1>
              <span
                title={
                  entry.tier === 'blocked'
                    ? undefined
                    : t(`tier.${entry.tier}.note` as MessageKey)
                }
              >
                <Badge tone={entry.tier === 'verified' ? 'low' : 'neutral'}>
                  {t(`tier.${entry.tier}` as MessageKey)}
                </Badge>
              </span>
              {entry.version && (
                <span className="text-xs text-[var(--color-muted)]">
                  v{entry.version}
                </span>
              )}
              {content && (
                <Badge tone={content.level === 'docs' ? 'neutral' : 'medium'}>
                  {t(`content.level.${content.level}` as MessageKey)}
                </Badge>
              )}
              {installedPackage?.updateAvailable && (
                <Badge tone="medium">{t('skills.badgeUpdate')}</Badge>
              )}
            </div>
            <p className="mt-1 text-sm text-[var(--color-muted)]">
              {entry.source.repo} ·{' '}
              <span title={licenseNoteText}>{license}</span> ·{' '}
              {t('package.stars', {
                count: entry.stars,
              })}
              {' · '}
              {t('package.skillCount', { count: skills.length })}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {locale === 'zh-CN' && hasTranslation && (
              <Button
                variant="secondary"
                onClick={() => setShowOriginal((current) => !current)}
              >
                <Languages size={16} aria-hidden="true" />
                {showOriginal
                  ? t('translation.showChinese')
                  : t('translation.showOriginal')}
              </Button>
            )}
            <Button
              variant="secondary"
              onClick={() => setContentInfoOpen(true)}
            >
              <Info size={16} aria-hidden="true" />
              {t('content.sectionTitle')}
            </Button>
            <Button variant="secondary" onClick={() => navigate('/discover')}>
              <X size={16} aria-hidden="true" />
              {t('detail.close')}
            </Button>
          </div>
        </div>
        {description && <p className="mt-3 text-sm">{description}</p>}
        {locale === 'zh-CN' && hasTranslation && !showOriginal && (
          <p className="mt-1 text-xs text-[var(--color-muted)]">
            {t('translation.note')}
          </p>
        )}
        {entry.components &&
          entry.components.commands +
            entry.components.agents +
            entry.components.hooks >
            0 && (
            <p className="mt-2 text-xs text-[var(--color-muted)]">
              {t('package.components', {
                commands: entry.components.commands,
                agents: entry.components.agents,
                hooks: entry.components.hooks,
              })}
            </p>
          )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto py-4 [scrollbar-gutter:stable]">
        <section ref={skillsRef}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-medium">
              {t('package.skillsTitle', { count: skills.length })}
            </h2>
            <div className="flex items-center gap-2">
              <input
                ref={skillSearchRef}
                value={skillQuery}
                onChange={(event) => setSkillQuery(event.target.value)}
                placeholder={t('package.searchSkills')}
                className="h-8 w-56 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-3 text-sm"
              />
              <button
                type="button"
                className="text-xs text-[var(--color-accent)]"
                onClick={() =>
                  setSelectedSkills(
                    selectedSkills.length === skills.length
                      ? []
                      : skills.map((skill) => skill.id),
                  )
                }
              >
                {selectedSkills.length === skills.length
                  ? t('detail.clearAll')
                  : t('detail.selectAll')}
              </button>
            </div>
          </div>

          {skills.length === 0 ? (
            <p className="mt-3 text-sm text-[var(--color-muted)]">
              {componentCount > 0
                ? t('package.componentsOnly')
                : t('card.noSkills')}
            </p>
          ) : filteredSkills.length === 0 ? (
            <p className="mt-3 text-sm text-[var(--color-muted)]">
              {t('package.noSkillMatch')}
            </p>
          ) : (
            <div className="mt-3 space-y-2">
              {filteredSkills.map((skill) => {
                const state = texts[skill.id];
                return (
                  <div
                    key={skill.id}
                    className="rounded-[var(--radius-control)] border border-[var(--color-border)] p-3"
                  >
                    <div className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={selectedSkills.includes(skill.id)}
                        onChange={() => toggleSkill(skill.id)}
                        aria-label={skill.name}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{skill.name}</span>
                          {skill.content && (
                            <Badge
                              tone={
                                skill.content.level === 'docs'
                                  ? 'neutral'
                                  : 'medium'
                              }
                            >
                              {t(
                                `content.level.${skill.content.level}` as MessageKey,
                              )}
                            </Badge>
                          )}
                        </div>
                        <p className="mt-1 text-sm text-[var(--color-muted)]">
                          {skillDescription(skill)}
                        </p>
                      </div>
                      <Button
                        variant="ghost"
                        className="shrink-0"
                        onClick={() => toggleExpanded(skill.id)}
                      >
                        <FileText size={14} aria-hidden="true" />
                        {expanded === skill.id
                          ? t('package.hideSkill')
                          : t('package.viewSkill')}
                      </Button>
                    </div>
                    {expanded === skill.id && (
                      <div className="mt-3">
                        {state?.loading ? (
                          <p className="text-xs text-[var(--color-muted)]">
                            {t('package.loadingSkill')}
                          </p>
                        ) : state?.text ? (
                          <>
                            {locale === 'zh-CN' && (
                              <p className="mb-2 text-xs text-[var(--color-muted)]">
                                {t('translation.contentNote')}
                              </p>
                            )}
                            <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-[var(--color-overlay)] p-3 text-xs">
                              {state.text}
                            </pre>
                          </>
                        ) : (
                          <p className="text-xs text-[var(--color-muted)]">
                            {t('package.skillOffline')}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {(entry.components?.commands ?? 0) +
          (entry.components?.agents ?? 0) +
          (entry.components?.hooks ?? 0) >
          0 && (
          <section className="mt-6">
            <h2 className="text-sm font-medium">{t('components.title')}</h2>
            <p className="mt-1 text-sm text-[var(--color-muted)]">
              {t('components.summary', {
                commands: entry.components?.commands ?? 0,
                agents: entry.components?.agents ?? 0,
                hooks: entry.components?.hooks ?? 0,
              })}
            </p>
            {componentStatus?.installed ? (
              <div
                data-testid="installed-component-status"
                className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] border border-[var(--color-border)] p-3"
              >
                <div className="flex min-w-0 items-start gap-2.5">
                  <CheckCircle2
                    size={16}
                    className="mt-0.5 shrink-0 text-[var(--color-accent)]"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-medium">
                      {t('components.installed', {
                        count:
                          componentStatus.commands + componentStatus.agents,
                      })}
                    </p>
                    {componentStatus.hooks.length > 0 && (
                      <p className="mt-0.5 text-xs text-[var(--color-muted)]">
                        {t('components.hooksInstalled', {
                          events: componentStatus.hooks.join(', '),
                        })}
                      </p>
                    )}
                  </div>
                </div>
                <Button
                  variant="danger-outline"
                  size="sm"
                  className="shrink-0"
                  disabled={componentsBusy}
                  onClick={() => void removeComponents()}
                >
                  <Trash2 size={14} aria-hidden="true" />
                  {t('components.remove')}
                </Button>
              </div>
            ) : componentState === 'loading' ? (
              <p className="mt-2 text-xs text-[var(--color-muted)]">
                {t('components.loading')}
              </p>
            ) : componentState === 'error' ? (
              <p className="mt-2 text-xs text-[var(--color-danger)]">
                {t('components.unavailable')}
              </p>
            ) : (
              <div className="mt-2 space-y-2">
                {componentPreview && componentPreview.hooks.length > 0 && (
                  <div className="rounded-[var(--radius-control)] border border-[var(--color-border)] p-3">
                    <p className="text-sm font-medium">
                      {t('components.hooksTitle')}
                    </p>
                    <ul className="mt-1 space-y-0.5 text-xs text-[var(--color-muted)]">
                      {componentPreview.hooks.map((hook) => (
                        <li key={hook.event}>
                          {hook.event} ·{' '}
                          {t('components.hookCommands', {
                            count: hook.commands.length,
                          })}
                        </li>
                      ))}
                    </ul>
                    <label className="mt-2 flex items-start gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={installHooks}
                        disabled={!hooksSupported}
                        onChange={(event) =>
                          setInstallHooks(event.target.checked)
                        }
                      />
                      <span>
                        {hooksSupported
                          ? t('components.hooksOptIn')
                          : t('components.hookOnlyClaude')}
                      </span>
                    </label>
                    {installHooks && (
                      <p className="mt-1 text-xs text-[var(--color-danger)]">
                        {t('components.hookWarning')}
                      </p>
                    )}
                  </div>
                )}
                <Button
                  disabled={componentsBusy || supportedTargets.length === 0}
                  onClick={onInstallComponents}
                >
                  <Download size={16} aria-hidden="true" />
                  {t('components.install')}
                </Button>
                {supportedTargets.length === 0 && (
                  <p className="text-xs text-[var(--color-muted)]">
                    {t('components.noSupport')}
                  </p>
                )}
              </div>
            )}
            {componentsMessage && (
              <p className="mt-2 text-xs text-[var(--color-muted)]">
                {componentsMessage}
              </p>
            )}
          </section>
        )}

        <section className="mt-6">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-medium">{t('package.targets')}</h2>
            <span className="text-sm text-[var(--color-muted)]">
              {targetsSummary}
            </span>
            {targets.length > 0 && (
              <Button
                variant="secondary"
                className="ml-auto"
                onClick={() => setTargetDialogOpen(true)}
              >
                <Settings2 size={16} aria-hidden="true" />
                {t('package.changeTargets')}
              </Button>
            )}
          </div>
          {risky && (
            <label className="mt-3 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              {t('detail.riskConfirm')}
            </label>
          )}
        </section>

        <TargetPickerDialog
          open={targetDialogOpen}
          targets={targets}
          selected={selectedTargets}
          onOpenChange={setTargetDialogOpen}
          onConfirm={(next) => {
            setSelectedTargets(next);
            setTargetDialogOpen(false);
          }}
        />

        {results && (
          <section className="mt-6 space-y-1 text-sm">
            {installSource && (
              <p className="text-xs text-[var(--color-muted)]">
                {t('install.sourceSummary', {
                  source: transportLabel(installSource.transport),
                  seconds: ((installDuration ?? 0) / 1000).toFixed(1),
                })}
                {installSource.attempts > 1 &&
                  ` · ${t('install.sourceAttempts', {
                    count: installSource.attempts,
                  })}`}
              </p>
            )}
            {results.map((result) => {
              const skillName = result.skillName ?? entry.name;
              const key = `${result.skillId ?? skillName}:${result.targetId}`;
              return (
                <p key={key} className="flex items-center gap-2">
                  <span>
                    {result.skillName
                      ? `${result.skillName} → ${result.targetId}`
                      : result.targetId}
                    : {result.message}
                  </span>
                  {verified[key] && (
                    <VerificationBadge status={verified[key].status} />
                  )}
                </p>
              );
            })}
            {results.some((result) => result.ok) && (
              <ReloadReminder
                className="mt-2 !text-sm"
                targetIds={[
                  ...new Set(
                    results
                      .filter((result) => result.ok)
                      .map((result) => result.targetId),
                  ),
                ]}
                targetNames={Object.fromEntries(
                  targets.map((target) => [target.id, target.name]),
                )}
                includeHooks={
                  content?.level === 'hooks' ||
                  (entry.components?.hooks ?? 0) > 0
                }
              />
            )}
          </section>
        )}
      </div>

      {skills.length > 0 && (
        <footer className="shrink-0 border-t border-[var(--color-border)] pt-3">
          {busy && (
            <div
              role="status"
              aria-live="polite"
              className="mb-3 rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="flex min-w-0 items-center gap-2">
                  <Loader2
                    size={16}
                    aria-hidden="true"
                    className="shrink-0 animate-spin text-[var(--color-accent)]"
                  />
                  <span className="truncate font-medium">{progressStage}</span>
                </span>
                <span className="flex items-center gap-2">
                  {progressPercent !== null && (
                    <span className="text-xs tabular-nums text-[var(--color-muted)]">
                      {progressPercent}%
                    </span>
                  )}
                  <Button
                    variant="secondary"
                    size="xs"
                    disabled={
                      cancelling || typeof api.cancelInstall !== 'function'
                    }
                    onClick={() => void cancelInstall()}
                  >
                    <X size={14} aria-hidden="true" />
                    {cancelling ? t('install.cancelling') : t('install.cancel')}
                  </Button>
                </span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--color-overlay)]">
                {progressPercent !== null ? (
                  <div
                    className="h-full rounded-full bg-[var(--color-accent-solid)] transition-[width] duration-150"
                    style={{ width: `${progressPercent}%` }}
                  />
                ) : (
                  <div className="h-full w-1/3 animate-pulse rounded-full bg-[var(--color-accent-solid)]" />
                )}
              </div>
              {progressDetail && (
                <p className="mt-1.5 text-xs text-[var(--color-muted)]">
                  {progressDetail}
                </p>
              )}
            </div>
          )}
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm text-[var(--color-muted)]">
              {t('package.selected', { count: selectedSkills.length })}
            </span>
            <div className="flex items-center gap-2">
              {installedPackage?.updateAvailable && (
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setUpdateDialogOpen(true)}
                >
                  <RefreshCw size={16} aria-hidden="true" />
                  {t('skills.updatePackage')}
                </Button>
              )}
              <Button
                variant="primary"
                disabled={
                  busy ||
                  selectedTargets.length === 0 ||
                  selectedSkills.length === 0 ||
                  (risky && !confirmed)
                }
                onClick={startInstall}
              >
                {busy ? (
                  <Loader2
                    size={16}
                    aria-hidden="true"
                    className="animate-spin"
                  />
                ) : (
                  <Download size={16} aria-hidden="true" />
                )}
                {busy ? t('install.installing') : t('package.installSelected')}
              </Button>
            </div>
          </div>
        </footer>
      )}

      {failure && (
        <InstallFailureDialog
          failure={failure}
          onRetry={() => {
            setFailure(null);
            startInstall();
          }}
          onAction={(action) => {
            setFailure(null);
            if (action === 'install.action.localInstall') {
              navigate('/skills/add');
            } else if (action === 'install.action.openSettings') {
              requestOpenSettings();
            } else if (action === 'install.action.changeDir') {
              navigate('/agents');
            } else if (action === 'install.action.mirror') {
              navigate('/settings');
            } else if (action === 'install.action.otherSource') {
              startInstall();
            }
          }}
          onClose={() => setFailure(null)}
        />
      )}
      <ContentDetailsDialog
        open={contentInfoOpen}
        content={content ?? null}
        skills={skills}
        onClose={() => setContentInfoOpen(false)}
      />
      <ContentConfirmDialog
        open={contentDialogOpen}
        content={content ?? null}
        busy={busy}
        onConfirm={() => {
          setContentAcknowledged(true);
          setContentDialogOpen(false);
          void install(true);
        }}
        onCancel={() => setContentDialogOpen(false)}
      />
      <ConfirmDialog
        open={updateDialogOpen}
        title={t('skills.updatePackage')}
        description={t('skills.updateConfirmBody', { name: entry.name })}
        confirmLabel={t('skills.updatePackage')}
        cancelLabel={t('common.cancel')}
        busy={busy}
        onConfirm={() => void updatePackage()}
        onCancel={() => setUpdateDialogOpen(false)}
      />
      <UpdateReportDialog
        open={Boolean(updateReport)}
        reports={updateReport ? [updateReport] : []}
        onClose={() => setUpdateReport(null)}
        targetNames={Object.fromEntries(
          targets.map((target) => [target.id, target.name]),
        )}
      />
      <ConfirmDialog
        open={hooksDialogOpen}
        title={t('components.hookConfirmTitle')}
        description={t('components.hookConfirmBody', {
          events: hookEvents.join(', '),
        })}
        confirmLabel={t('components.hookConfirm')}
        cancelLabel={t('detail.close')}
        busy={componentsBusy}
        onConfirm={() => void runComponentInstall(true)}
        onCancel={() => setHooksDialogOpen(false)}
      />
    </div>
  );
}
