import {
  type ContentFailOn,
  contentWouldBlock,
  requiresContentConfirmation,
} from '@shared/content-policy';
import type {
  ContentProfile,
  InstalledSkill,
  InstallResult,
  SkillSource,
  TargetStatus,
} from '@shared/ipc';
import { ArrowLeft, Download, FolderOpen, Plus, RefreshCw } from 'lucide-react';
import { type DragEvent, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { api } from '../api';
import { AsyncButton } from '../components/AsyncButton';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { PageHeader } from '../components/PageHeader';
import { ReloadReminder } from '../components/ReloadReminder';
import { countKey, type MessageKey, useI18n } from '../i18n';
import { invalidateInstalledData } from '../installed-store';
import { onConfigChanged, requestOpenSettings } from '../settings-events';

const RECENT_KEY = 'skillpack.recentSkillFolders';

function localPathKey(value: string): string {
  return value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

type Step = 'select' | 'review' | 'results';

const STEP_KEYS: Record<Step, MessageKey> = {
  select: 'add.stepSelect',
  review: 'add.stepReview',
  results: 'add.stepResults',
};

function readRecent(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

export function AddSkill() {
  const { locale, t } = useI18n();
  const [step, setStep] = useState<Step>('select');
  const [source, setSource] = useState<SkillSource | null>(null);
  const [content, setContent] = useState<ContentProfile | null>(null);
  const [contentAcknowledged, setContentAcknowledged] = useState(false);
  const [installed, setInstalled] = useState<InstalledSkill[]>([]);
  const [targets, setTargets] = useState<TargetStatus[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [replaceConfirmed, setReplaceConfirmed] = useState(false);
  const [results, setResults] = useState<InstallResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failOn, setFailOn] = useState<ContentFailOn>('none');
  const [recent, setRecent] = useState<string[]>(readRecent);
  const [busy, setBusy] = useState(false);
  const [showAllFindings, setShowAllFindings] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void api
        .getConfig()
        .then((config) => {
          if (cancelled) return;
          const value = (config as { content?: { failOn?: ContentFailOn } })
            .content?.failOn;
          setFailOn(value ?? 'none');
        })
        .catch(() => undefined);
    };
    load();
    const off = onConfigChanged(load);
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  const remember = (path: string) => {
    const next = [path, ...recent.filter((item) => item !== path)].slice(0, 5);
    setRecent(next);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  };

  const inspectPath = async (path: string) => {
    setError(null);
    try {
      const [nextSource, nextContent, nextTargets, nextInstalled] =
        await Promise.all([
          api.inspect(path),
          api.audit(path),
          api.detect(),
          api.list(),
        ]);
      const inspected = nextSource as SkillSource;
      const detected = (nextTargets as TargetStatus[]).filter(
        (target) => target.exists && target.writable,
      );
      const existing = (nextInstalled as InstalledSkill[]).find(
        (item) => item.name === inspected.name,
      );
      const sameSource = Boolean(
        existing &&
          localPathKey(existing.sourcePath) === localPathKey(inspected.path),
      );
      const alreadyThere = new Set(sameSource ? existing?.targets : []);
      setSource(inspected);
      setContent(nextContent as ContentProfile);
      setContentAcknowledged(false);
      setTargets(detected);
      setInstalled(nextInstalled as InstalledSkill[]);
      setReplaceConfirmed(false);
      setShowAllFindings(false);
      setSelected(
        detected
          .filter((target) => !alreadyThere.has(target.id))
          .map((target) => target.id),
      );
      remember(path);
      setStep('review');
    } catch (nextError) {
      setError(
        `${t('add.inspectFailed')} ${(nextError as Error).message}`.trim(),
      );
    }
  };

  const choose = async () => {
    const path = await api.pickFolder();
    if (path) await inspectPath(path);
  };

  const onDrop = async (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    const file = event.dataTransfer.files[0];
    if (!file) return;
    await inspectPath(api.pathForFile(file));
  };

  const inspectRef = useRef(inspectPath);
  inspectRef.current = inspectPath;
  const stepRef = useRef(step);
  stepRef.current = step;

  useEffect(() => {
    const subscribe = (
      api as unknown as {
        onFileDrop?: (callback: (paths: string[]) => void) => () => void;
      }
    ).onFileDrop;
    if (typeof subscribe !== 'function') return;
    return subscribe((paths) => {
      const path = paths[0];
      if (path && stepRef.current === 'select') {
        void inspectRef.current(path);
      }
    });
  }, []);

  const same = installed.find((item) => item.name === source?.name);
  const sameFromSource = Boolean(
    same &&
      source &&
      localPathKey(same.sourcePath) === localPathKey(source.path),
  );
  const sameHash = sameFromSource && same?.hash === source?.hash;
  const different = Boolean(sameFromSource && same && !sameHash);
  const targetLabel = (targetId: string) =>
    targets.find((target) => target.id === targetId)?.name ?? targetId;
  const blocked = content ? contentWouldBlock(content, failOn) : false;
  const needsConfirmation = requiresContentConfirmation(content);
  const writable = targets.filter((target) => target.writable);
  const canInstall =
    !busy &&
    !blocked &&
    selected.length > 0 &&
    (!needsConfirmation || contentAcknowledged) &&
    !(different && !replaceConfirmed);

  const install = async (targetIds = selected) => {
    if (!source) return;
    setBusy(true);
    try {
      const next = (await api.add({
        sourcePath: source.path,
        targetIds,
        force: different ? true : undefined,
        confirmContent: contentAcknowledged || undefined,
      })) as InstallResult[];
      setResults(next);
      setStep('results');
      invalidateInstalledData();
      const succeeded = next.filter(
        (result) => result.ok && result.action !== 'skipped',
      ).length;
      toast.success(
        t(countKey('add.installed', locale, succeeded), { count: succeeded }),
      );
    } catch (nextError) {
      toast.error((nextError as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setStep('select');
    setSource(null);
    setContent(null);
    setContentAcknowledged(false);
    setInstalled([]);
    setTargets([]);
    setSelected([]);
    setReplaceConfirmed(false);
    setShowAllFindings(false);
    setResults(null);
    setError(null);
  };

  const failedTargets = (results ?? [])
    .filter((result) => !result.ok)
    .map((result) => result.targetId);

  const installedResults = (results ?? []).filter(
    (result) => result.ok && result.action !== 'skipped',
  );

  const outcomeCounts = {
    installed: installedResults.length,
    skipped: (results ?? []).filter(
      (result) => result.ok && result.action === 'skipped',
    ).length,
    failed: (results ?? []).filter((result) => !result.ok).length,
  };

  return (
    <div className="space-y-4">
      <PageHeader title={t('add.title')} />

      <ol className="flex flex-wrap gap-2 text-sm">
        {(['select', 'review', 'results'] as const).map((item) => (
          <li
            key={item}
            aria-current={step === item ? 'step' : undefined}
            className={
              step === item
                ? 'rounded-full bg-[var(--color-accent)]/15 px-3 py-1 font-medium text-[var(--color-accent)]'
                : 'rounded-full px-3 py-1 text-[var(--color-muted)]'
            }
          >
            {t(STEP_KEYS[item])}
          </li>
        ))}
      </ol>

      {error && (
        <p role="alert" className="text-sm text-[var(--color-danger)]">
          {error}
        </p>
      )}

      {step === 'select' && (
        <Card>
          <fieldset
            aria-label={t('add.dropLabel')}
            onDragOver={(event) => event.preventDefault()}
            onDrop={onDrop}
            className="rounded-lg border border-dashed border-[var(--color-border-strong)] p-10 text-center"
          >
            <p className="text-sm text-[var(--color-muted)]">
              {t('add.dropHint')}
            </p>
            <Button
              variant="primary"
              className="mt-3"
              onClick={() => void choose()}
            >
              <FolderOpen size={16} aria-hidden="true" />
              {t('add.chooseFolder')}
            </Button>
          </fieldset>
          {recent.length > 0 && (
            <div className="mt-4">
              <h2 className="text-sm font-medium">{t('add.recent')}</h2>
              <div className="mt-2 flex flex-wrap gap-2">
                {recent.map((path) => (
                  <Button
                    key={path}
                    variant="ghost"
                    onClick={() => void inspectPath(path)}
                  >
                    {path}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </Card>
      )}

      {step === 'review' && source && (
        <Card className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold">{t('add.stepReview')}</h2>
            <p className="mt-1 font-medium">{source.name}</p>
            <p className="text-sm text-[var(--color-muted)]">
              {source.description}
            </p>
            <p className="mt-1 font-mono text-xs text-[var(--color-muted)]">
              {source.path}
            </p>
          </div>

          {content && (
            <section>
              <h3 className="text-sm font-medium">
                {t('content.sectionTitle')}
              </h3>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <Badge tone={content.level === 'docs' ? 'neutral' : 'medium'}>
                  {t(`content.level.${content.level}` as MessageKey)}
                </Badge>
                <span className="text-xs text-[var(--color-muted)]">
                  {content.level === 'hooks'
                    ? t('content.summary.hooks')
                    : content.level === 'scripts'
                      ? t('content.summary.scripts', {
                          count: content.capabilities.scripts,
                        })
                      : t('content.summary.docs')}
                </span>
              </div>
              {content.findings.length > 0 && (
                <>
                  <ul className="mt-2 space-y-2">
                    {(showAllFindings
                      ? content.findings
                      : content.findings.slice(0, 5)
                    ).map((finding) => (
                      <li
                        key={`${finding.ruleId}:${finding.file}:${finding.line}`}
                        className="rounded-lg border border-[var(--color-border)] p-2 text-sm"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone="medium">
                            {t(
                              `content.attention.${finding.attention}` as MessageKey,
                            )}
                          </Badge>
                          <span className="text-xs text-[var(--color-muted)]">
                            {t(
                              `content.confidence.${finding.confidence}` as MessageKey,
                            )}
                          </span>
                          <span className="font-medium">
                            {t(
                              `content.rule.${finding.ruleId}.title` as MessageKey,
                            )}
                          </span>
                        </div>
                        <p className="mt-1 font-mono text-xs text-[var(--color-muted)]">
                          {finding.file}:{finding.line}
                        </p>
                        <p className="mt-1 text-sm">
                          {t(
                            `content.rule.${finding.ruleId}.message` as MessageKey,
                          )}
                        </p>
                        <p className="mt-1 text-xs text-[var(--color-muted)]">
                          {t(
                            `content.rule.${finding.ruleId}.suggestion` as MessageKey,
                          )}
                        </p>
                      </li>
                    ))}
                  </ul>
                  {content.findings.length > 5 && (
                    <Button
                      variant="ghost"
                      className="mt-1"
                      onClick={() => setShowAllFindings((current) => !current)}
                    >
                      {showAllFindings
                        ? t('add.showFewerFindings')
                        : t('add.showAllFindings', {
                            count: content.findings.length,
                          })}
                    </Button>
                  )}
                </>
              )}
              {needsConfirmation && !blocked && (
                <label className="mt-3 flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={contentAcknowledged}
                    onChange={(event) =>
                      setContentAcknowledged(event.target.checked)
                    }
                  />
                  <span>{t('content.confirmCheckbox')}</span>
                </label>
              )}
              {blocked && (
                <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-[var(--color-warning)]">
                  {t('add.auditBlocked')}
                  <button
                    type="button"
                    className="text-[var(--color-accent)] hover:underline"
                    onClick={() => requestOpenSettings()}
                  >
                    {t('add.auditSettings')}
                  </button>
                </p>
              )}
              <p className="mt-2 text-xs text-[var(--color-muted)]">
                {t('content.disclaimer')}
              </p>
            </section>
          )}

          {same && (
            <p className="text-sm text-[var(--color-muted)]">
              {sameFromSource
                ? sameHash
                  ? t('add.alreadyInstalled', {
                      targets: same.targets.map(targetLabel).join(', '),
                    })
                  : t('add.replaceTitle')
                : t('add.sameNameOtherSource')}
            </p>
          )}

          {different && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={replaceConfirmed}
                onChange={(event) => {
                  setReplaceConfirmed(event.target.checked);
                  if (!event.target.checked) {
                    setSelected((current) =>
                      current.filter((id) => !same?.targets.includes(id)),
                    );
                  }
                }}
              />
              {t('add.replaceCheckbox')}
            </label>
          )}

          {writable.length === 0 ? (
            <div className="space-y-2 text-sm">
              <p className="text-[var(--color-muted)]">{t('add.noWritable')}</p>
              <Link
                to="/agents"
                className="text-[var(--color-accent)] hover:underline"
              >
                {t('add.configureAgents')}
              </Link>
            </div>
          ) : (
            <section>
              <h3 className="text-sm font-medium">{t('add.targetTitle')}</h3>
              <div className="mt-2 space-y-1">
                {writable.map((target) => {
                  const holdsSame =
                    sameHash && same?.targets.includes(target.id);
                  const holdsOther =
                    different && same?.targets.includes(target.id);
                  const disabled = Boolean(
                    holdsSame || (holdsOther && !replaceConfirmed),
                  );
                  return (
                    <label
                      key={target.id}
                      className="flex items-center gap-2 text-sm"
                    >
                      <input
                        type="checkbox"
                        checked={selected.includes(target.id)}
                        disabled={disabled}
                        onChange={() =>
                          setSelected((current) =>
                            current.includes(target.id)
                              ? current.filter((id) => id !== target.id)
                              : [...current, target.id],
                          )
                        }
                      />
                      {target.name}
                    </label>
                  );
                })}
              </div>
            </section>
          )}

          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" onClick={reset}>
              <ArrowLeft size={16} aria-hidden="true" />
              {t('add.back')}
            </Button>
            <AsyncButton
              variant="primary"
              busy={busy}
              disabled={!canInstall}
              onClick={() => void install()}
            >
              <Download size={16} aria-hidden="true" />
              {t('common.install')}
            </AsyncButton>
          </div>
        </Card>
      )}

      {step === 'results' && results && (
        <Card className="space-y-4">
          <h2 className="text-lg font-semibold">{t('add.stepResults')}</h2>
          <p className="text-sm text-[var(--color-muted)]">
            {t('add.resultSummary', outcomeCounts)}
          </p>
          <ul className="space-y-2">
            {results.map((result) => {
              const label = result.ok
                ? result.action === 'skipped'
                  ? t('add.resultSkipped')
                  : t('add.resultOk')
                : t('add.resultFailed');
              return (
                <li
                  key={result.targetId}
                  className="rounded-lg border border-[var(--color-border)] px-3 py-2 text-sm"
                >
                  <span className="font-medium">{result.targetId}</span>
                  <span
                    className={
                      result.ok
                        ? 'ml-2 text-[var(--color-success)]'
                        : 'ml-2 text-[var(--color-danger)]'
                    }
                  >
                    {label}
                  </span>
                  <span className="ml-2 text-[var(--color-muted)]">
                    {result.message}
                  </span>
                </li>
              );
            })}
          </ul>
          {installedResults.length > 0 && (
            <ReloadReminder
              targetIds={installedResults.map((result) => result.targetId)}
              targetNames={Object.fromEntries(
                targets.map((target) => [target.id, target.name]),
              )}
              includeHooks={content?.level === 'hooks'}
            />
          )}
          <div className="flex flex-wrap gap-2">
            {failedTargets.length > 0 && (
              <AsyncButton
                variant="primary"
                busy={busy}
                onClick={() => void install(failedTargets)}
              >
                <RefreshCw size={16} aria-hidden="true" />
                {t('add.retryFailed')}
              </AsyncButton>
            )}
            <Button variant="secondary" onClick={reset}>
              <Plus size={16} aria-hidden="true" />
              {t('add.addAnother')}
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
