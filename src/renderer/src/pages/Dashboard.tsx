import type { RegistryStatus } from '@shared/ipc';
import {
  packageHasReviewFindings,
  packageHasUncheckedSkills,
} from '@shared/package-audit';
import {
  CheckCircle2,
  Circle,
  Compass,
  FolderSearch,
  Plus,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { api } from '../api';
import { AsyncButton } from '../components/AsyncButton';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { PageHeader } from '../components/PageHeader';
import { Skeleton } from '../components/Skeleton';
import { countKey, formatDateTime, useI18n } from '../i18n';
import { useInstalledData } from '../installed-store';
import {
  clearRegistryIndex,
  clearRegistryStatus,
  getCachedRegistryStatus,
  loadRegistryStatus,
} from '../registry-store';
import { clearRegistryTranslations } from '../translation-store';

const CHECKLIST_KEY = 'skillpack.dashboard.checklistDismissed';

const actionClass =
  'inline-flex h-9 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-panel)] px-3 text-sm font-medium text-[var(--color-ink)] shadow-[0_1px_2px_rgb(15_30_25/0.04)] transition hover:bg-[var(--color-overlay)] active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] [&_svg]:shrink-0';

interface RecentEntry {
  key: string;
  kind: 'package' | 'local';
  name: string;
  installedAt: string;
  skillCount?: number;
}

function ChecklistRow({ done, label }: { done: boolean; label: string }) {
  return (
    <li className="flex items-center gap-2 text-sm">
      {done ? (
        <CheckCircle2
          size={16}
          aria-hidden="true"
          className="text-[var(--color-accent)]"
        />
      ) : (
        <Circle
          size={16}
          aria-hidden="true"
          className="text-[var(--color-muted)]"
        />
      )}
      <span
        className={done ? 'text-[var(--color-muted)] line-through' : undefined}
      >
        {label}
      </span>
    </li>
  );
}

export function Dashboard() {
  const { locale, t } = useI18n();
  const {
    data: installedData,
    error: installedError,
    reload: reloadInstalled,
  } = useInstalledData();
  const [status, setStatus] = useState<RegistryStatus | null>(() =>
    getCachedRegistryStatus(),
  );
  const [statusError, setStatusError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [dismissed, setDismissed] = useState(
    () => localStorage.getItem(CHECKLIST_KEY) === '1',
  );

  const loadStatus = useCallback(async (force = false) => {
    setStatusError(null);
    try {
      setStatus(await loadRegistryStatus({ force }));
    } catch (nextError) {
      setStatusError((nextError as Error).message);
    }
  }, []);

  useEffect(() => {
    void reloadInstalled();
    void loadStatus();
  }, [reloadInstalled, loadStatus]);

  const load = useCallback(async () => {
    await Promise.all([reloadInstalled(true), loadStatus(true)]);
  }, [reloadInstalled, loadStatus]);

  const dismissChecklist = () => {
    localStorage.setItem(CHECKLIST_KEY, '1');
    setDismissed(true);
  };

  const refreshRegistry = async () => {
    setRefreshing(true);
    try {
      await api.registryRefresh();
      clearRegistryIndex();
      clearRegistryStatus();
      clearRegistryTranslations();
      toast.success(t('dashboard.refreshDone'));
      await load();
    } catch (nextError) {
      toast.error(
        t('dashboard.refreshFailed', {
          message: (nextError as Error).message,
        }),
      );
    } finally {
      setRefreshing(false);
    }
  };

  const error = statusError ?? installedError;

  if (error) {
    return (
      <div className="space-y-6">
        <PageHeader title={t('dashboard.title')} />
        <Card>
          <p className="text-[var(--color-danger)]">
            {t('dashboard.loadFailed')}
          </p>
          <p className="mt-1 text-sm text-[var(--color-muted)]">{error}</p>
          <Button className="mt-4" onClick={() => void load()}>
            <RefreshCw size={16} aria-hidden="true" />
            {t('dashboard.retry')}
          </Button>
        </Card>
      </div>
    );
  }

  const targets = installedData?.targets ?? null;
  const overview = installedData?.overview ?? null;

  if (!targets || !overview || !status) {
    return <Skeleton className="h-40 w-full" />;
  }

  const packages = overview.packages;
  const localSkills = overview.localSkills;
  const itemCount = packages.length + localSkills.length;
  const totalSkills =
    packages.reduce((count, pkg) => count + pkg.skills.length, 0) +
    localSkills.length;
  const detected = targets.filter((target) => target.exists);
  const writable = detected.filter((target) => target.writable);
  const drift =
    packages.filter((pkg) => pkg.status === 'drift').length +
    localSkills.filter((skill) => skill.status === 'drift').length;
  const risky =
    packages.filter(packageHasReviewFindings).length +
    localSkills.filter((skill) => (skill.content?.summary.review ?? 0) > 0)
      .length;
  const unaudited =
    packages.filter(packageHasUncheckedSkills).length +
    localSkills.filter((skill) => !skill.content).length;
  const updates = packages.filter((pkg) => pkg.updateAvailable).length;
  const recent: RecentEntry[] = [
    ...packages.map((pkg) => ({
      key: `pkg:${pkg.id}`,
      kind: 'package' as const,
      name: pkg.name,
      installedAt: pkg.installedAt,
      skillCount: pkg.skills.length,
    })),
    ...localSkills.map((skill) => ({
      key: `local:${skill.name}`,
      kind: 'local' as const,
      name: skill.name,
      installedAt: skill.installedAt,
    })),
  ]
    .sort((left, right) => right.installedAt.localeCompare(left.installedAt))
    .slice(0, 5);

  const checklistDone = {
    agents: writable.length > 0,
    skills: itemCount > 0,
    registry: status.configured || status.entryCount > 0,
  };
  const showChecklist =
    !dismissed &&
    !(checklistDone.agents && checklistDone.skills && checklistDone.registry);

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('dashboard.title')}
        description={t('dashboard.subtitle')}
      />

      <section aria-labelledby="dashboard-start" className="space-y-3">
        <h2 id="dashboard-start" className="text-lg font-medium">
          {t('dashboard.start')}
        </h2>
        <div className="flex flex-wrap gap-2">
          <Link to="/skills/add" className={actionClass}>
            <Plus size={16} aria-hidden="true" />
            {t('dashboard.addSkill')}
          </Link>
          <Link to="/discover" className={actionClass}>
            <Compass size={16} aria-hidden="true" />
            {t('dashboard.findSkills')}
          </Link>
          <Link to="/agents?scan=1" className={actionClass}>
            <FolderSearch size={16} aria-hidden="true" />
            {t('dashboard.findDirectories')}
          </Link>
          <Link to="/audit?all=1" className={actionClass}>
            <ShieldCheck size={16} aria-hidden="true" />
            {t('dashboard.auditAll')}
          </Link>
          <AsyncButton
            variant="secondary"
            busy={refreshing}
            onClick={() => void refreshRegistry()}
          >
            <RefreshCw size={16} aria-hidden="true" />
            {t('dashboard.refreshRegistry')}
          </AsyncButton>
        </div>
      </section>

      {showChecklist && (
        <Card>
          <div className="flex items-start justify-between gap-4">
            <h2 className="text-lg font-medium">
              {t('dashboard.checklistTitle')}
            </h2>
            <button
              type="button"
              aria-label={t('dashboard.dismissChecklist')}
              onClick={dismissChecklist}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--color-muted)] hover:bg-[var(--color-overlay)] hover:text-[var(--color-ink)]"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          <ul className="mt-3 space-y-2">
            <ChecklistRow
              done={checklistDone.agents}
              label={t('dashboard.checklistAgents')}
            />
            <ChecklistRow
              done={checklistDone.skills}
              label={t('dashboard.checklistSkills')}
            />
            <ChecklistRow
              done={checklistDone.registry}
              label={t('dashboard.checklistRegistry')}
            />
          </ul>
        </Card>
      )}

      <section aria-labelledby="dashboard-attention" className="space-y-3">
        <h2 id="dashboard-attention" className="text-lg font-medium">
          {t('dashboard.attentionTitle')}
        </h2>
        {drift + risky + updates + (status.updateAvailable ? 1 : 0) === 0 ? (
          <p className="text-sm text-[var(--color-muted)]">
            {t('dashboard.noAttention')}
          </p>
        ) : (
          <ul className="space-y-2">
            {drift > 0 && (
              <li>
                <Link
                  to="/skills?status=drift"
                  className="flex items-center justify-between rounded-lg border border-[var(--color-border)] px-3 py-2 text-sm hover:bg-[var(--color-overlay)]"
                >
                  {t(countKey('dashboard.attentionDrift', locale, drift), {
                    count: drift,
                  })}
                  <span aria-hidden="true">→</span>
                </Link>
              </li>
            )}
            {risky > 0 && (
              <li>
                <Link
                  to="/audit?attention=review"
                  className="flex items-center justify-between rounded-lg border border-[var(--color-border)] px-3 py-2 text-sm hover:bg-[var(--color-overlay)]"
                >
                  {t(countKey('dashboard.attentionAudit', locale, risky), {
                    count: risky,
                  })}
                  <span aria-hidden="true">→</span>
                </Link>
              </li>
            )}
            {updates > 0 && (
              <li>
                <Link
                  to="/skills?status=updates"
                  className="flex items-center justify-between rounded-lg border border-[var(--color-border)] px-3 py-2 text-sm hover:bg-[var(--color-overlay)]"
                >
                  {t(
                    countKey(
                      'dashboard.attentionSkillUpdates',
                      locale,
                      updates,
                    ),
                    { count: updates },
                  )}
                  <span aria-hidden="true">→</span>
                </Link>
              </li>
            )}
            {status.updateAvailable && (
              <li>
                <Link
                  to="/discover"
                  className="flex items-center justify-between rounded-lg border border-[var(--color-border)] px-3 py-2 text-sm hover:bg-[var(--color-overlay)]"
                >
                  {t('dashboard.attentionUpdate')}
                  <span aria-hidden="true">→</span>
                </Link>
              </li>
            )}
          </ul>
        )}
      </section>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        <Card>
          <p className="text-sm text-[var(--color-muted)]">
            {t('dashboard.detectedAgents')}
          </p>
          <p className="mt-2 text-3xl font-semibold">{detected.length}</p>
        </Card>
        <Card>
          <p className="text-sm text-[var(--color-muted)]">
            {t('dashboard.installedPackages')}
          </p>
          <p className="mt-2 text-3xl font-semibold">{packages.length}</p>
          <p className="mt-1 text-xs text-[var(--color-muted)]">
            {t('dashboard.installedSummary', {
              skills: totalSkills,
              local: localSkills.length,
            })}
          </p>
        </Card>
        <Card>
          <p className="text-sm text-[var(--color-muted)]">
            {t('dashboard.needsSync')}
          </p>
          <p className="mt-2 text-3xl font-semibold">{drift}</p>
        </Card>
        <Card>
          <p className="text-sm text-[var(--color-muted)]">
            {t('dashboard.auditRisks')}
          </p>
          <p className="mt-2 text-3xl font-semibold">{risky}</p>
          {unaudited > 0 && (
            <p className="mt-1 text-xs text-[var(--color-muted)]">
              {t(countKey('dashboard.unaudited', locale, unaudited), {
                count: unaudited,
              })}
            </p>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-medium">
              {t('dashboard.recentTitle')}
            </h2>
            <Link
              to="/skills"
              className="text-sm text-[var(--color-accent)] hover:underline"
            >
              {t('dashboard.viewAll')}
            </Link>
          </div>
          {recent.length === 0 ? (
            <p className="text-sm text-[var(--color-muted)]">
              {t('dashboard.recentEmpty')}
            </p>
          ) : (
            <ul className="space-y-1">
              {recent.map((entry) => (
                <li key={entry.key}>
                  <Link
                    to="/skills"
                    className="flex items-center justify-between rounded-lg px-2 py-1.5 text-sm hover:bg-[var(--color-overlay)]"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-medium">
                        {entry.name}
                      </span>
                      <span className="block text-xs text-[var(--color-muted)]">
                        {entry.kind === 'package'
                          ? t(
                              countKey(
                                'dashboard.skillCount',
                                locale,
                                entry.skillCount ?? 0,
                              ),
                              { count: entry.skillCount ?? 0 },
                            )
                          : t('dashboard.localSkill')}
                      </span>
                    </span>
                    <span className="ml-3 shrink-0 text-xs text-[var(--color-muted)]">
                      {formatDateTime(entry.installedAt, locale)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-medium">{t('nav.agents')}</h2>
            <Link
              to="/agents"
              className="text-sm text-[var(--color-accent)] hover:underline"
            >
              {t('dashboard.openAgents')}
            </Link>
          </div>
          <div className="space-y-2">
            {detected.map((target) => (
              <div
                key={target.id}
                className="flex items-center justify-between rounded-lg border border-[var(--color-border)] px-3 py-2"
              >
                <div className="min-w-0">
                  <span className="font-medium">{target.name}</span>
                  <span className="ml-2 text-xs text-[var(--color-muted)]">
                    {target.skillsDir}
                  </span>
                </div>
                <Badge>
                  {t(
                    countKey('dashboard.skillCount', locale, target.skillCount),
                    { count: target.skillCount },
                  )}
                </Badge>
              </div>
            ))}
            {detected.length === 0 && (
              <p className="text-sm text-[var(--color-muted)]">
                {t('dashboard.noAgents')}
              </p>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
