import * as Dialog from '@radix-ui/react-dialog';
import type {
  DiscoveryResult,
  SkillpackConfig,
  TargetCandidate,
} from '@shared/ipc';
import {
  applyCandidateSelections,
  customTargetId,
} from '@shared/target-selection';
import { FolderOpen, RefreshCw, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../api';
import { countKey, useI18n } from '../i18n';
import { invalidateInstalledData } from '../installed-store';
import { Button } from './Button';

type ScanScope = 'home' | 'folder';

export function TargetScanDialog({
  open,
  onClose,
  onAdded,
}: {
  open: boolean;
  onClose: () => void;
  onAdded: () => void;
}) {
  const { locale, t } = useI18n();
  const scanTokenRef = useRef(0);
  const [scope, setScope] = useState<ScanScope>('home');
  const [home, setHome] = useState<string | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [adding, setAdding] = useState(false);
  const [config, setConfig] = useState<SkillpackConfig | null>(null);
  const [result, setResult] = useState<DiscoveryResult | null>(null);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [customIds, setCustomIds] = useState<Record<string, string>>({});

  useEffect(() => {
    scanTokenRef.current += 1;
    setScanning(false);
    if (!open) return;
    setScope('home');
    setHome(null);
    setFolder(null);
    setResult(null);
    setSelected({});
    setCustomIds({});
    void api
      .getConfig()
      .then((next) => setConfig(next as SkillpackConfig))
      .catch((error: Error) => toast.error(error.message));
    void Promise.resolve()
      .then(() => (typeof api.appInfo === 'function' ? api.appInfo() : null))
      .then((info) => {
        if (info) setHome((info as { home: string }).home);
      })
      .catch(() => undefined);
  }, [open]);

  const chooseFolder = async () => {
    const next = await api.pickFolder();
    if (next) setFolder(next);
  };

  const startScan = async () => {
    if (!config) return;
    const token = ++scanTokenRef.current;
    setScanning(true);
    setResult(null);
    setSelected({});
    setCustomIds({});
    try {
      const next = (await api.discoverTargets({
        includeHome: scope === 'home',
        folder: scope === 'folder' ? folder : null,
      })) as DiscoveryResult;
      if (token !== scanTokenRef.current) return;
      const taken = new Set(Object.keys(config.targets));
      const nextIds: Record<string, string> = {};
      for (const candidate of next.candidates) {
        const id = customTargetId(candidate.path, taken);
        nextIds[candidate.path] = id;
        taken.add(id);
      }
      setCustomIds(nextIds);
      setResult(next);
    } catch (error) {
      if (token === scanTokenRef.current) {
        toast.error(`${t('agents.scanFailed')}: ${(error as Error).message}`);
      }
    } finally {
      if (token === scanTokenRef.current) setScanning(false);
    }
  };

  const effective = new Map<
    string,
    { targetId: string; agentId: string | null; name?: string }
  >();
  const usedAgents = new Set<string>();
  for (const candidate of result?.candidates ?? []) {
    if (!selected[candidate.path]) continue;
    if (
      candidate.suggestedAgentId &&
      !usedAgents.has(candidate.suggestedAgentId)
    ) {
      usedAgents.add(candidate.suggestedAgentId);
      effective.set(candidate.path, {
        targetId: candidate.suggestedAgentId,
        agentId: candidate.suggestedAgentId,
      });
    } else {
      effective.set(candidate.path, {
        targetId: customIds[candidate.path] ?? '',
        agentId: null,
        name: candidate.suggestedLabel,
      });
    }
  }

  const toggle = (candidate: TargetCandidate) => {
    setSelected((current) => ({
      ...current,
      [candidate.path]: !current[candidate.path],
    }));
  };

  const selectAll = () => {
    const next: Record<string, boolean> = {};
    for (const candidate of result?.candidates ?? []) {
      if (!candidate.configured) next[candidate.path] = true;
    }
    setSelected(next);
  };

  const addSelected = async () => {
    if (!config || effective.size === 0) return;
    setAdding(true);
    try {
      const next = applyCandidateSelections(
        config,
        [...effective.entries()].map(([path, value]) => ({
          path,
          targetId: value.targetId,
          agentId: value.agentId,
          name: value.name,
        })),
      );
      await api.setConfig(next);
      invalidateInstalledData();
      onAdded();
      onClose();
    } catch (error) {
      toast.error(`${t('agents.addFailed')}: ${(error as Error).message}`);
    } finally {
      setAdding(false);
    }
  };

  const scanReady =
    Boolean(config) && !scanning && (scope === 'home' || Boolean(folder));
  const candidateCount = result?.candidates.length ?? 0;

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && !adding) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 flex max-h-[85vh] w-[min(660px,92vw)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-[var(--radius-card)] bg-[var(--color-panel)] p-6 shadow-[var(--shadow-card)]">
          <div className="flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="text-xl font-semibold">
                {t('agents.discoverTitle')}
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-sm text-[var(--color-muted)]">
                {t('agents.discoverBody')}
              </Dialog.Description>
              <p className="mt-1 text-xs text-[var(--color-muted)]">
                {t('agents.customDirNote')}
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="shrink-0"
              aria-label={t('common.close')}
              title={t('common.close')}
              onClick={onClose}
              disabled={adding}
            >
              <X size={16} />
            </Button>
          </div>

          <fieldset className="mt-4 rounded-lg border border-[var(--color-border)] p-3">
            <legend className="sr-only">{t('agents.scanScope')}</legend>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="text-xs text-[var(--color-muted)]">
                {t('agents.scanScope')}
              </span>
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="scan-scope"
                  checked={scope === 'home'}
                  onChange={() => setScope('home')}
                />
                {t('agents.scanHome')}
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="scan-scope"
                  checked={scope === 'folder'}
                  onChange={() => setScope('folder')}
                />
                {t('agents.scanFolderScope')}
              </label>
              <Button
                className="ml-auto"
                onClick={() => void startScan()}
                disabled={!scanReady}
              >
                {scanning
                  ? t('agents.scanning')
                  : result
                    ? t('agents.scanAgain')
                    : t('agents.startScan')}
              </Button>
            </div>
            {scope === 'home' ? (
              <p className="mt-2 truncate font-mono text-xs text-[var(--color-muted)]">
                {home ?? t('agents.scanHome')}
              </p>
            ) : (
              <div className="mt-2 flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="shrink-0"
                  onClick={() => void chooseFolder()}
                >
                  {t('agents.addFolder')}
                </Button>
                <span className="truncate font-mono text-xs text-[var(--color-muted)]">
                  {folder ?? t('agents.scanFolderHint')}
                </span>
              </div>
            )}
          </fieldset>

          <div className="mt-4 flex min-h-[200px] flex-1 flex-col">
            {!result && !scanning && (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-[var(--color-border)] p-8 text-center text-sm text-[var(--color-muted)]">
                <FolderOpen size={22} />
                <p>{t('agents.scanIdle')}</p>
              </div>
            )}

            {scanning && (
              <div className="flex flex-1 items-center justify-center gap-2 text-sm text-[var(--color-muted)]">
                <RefreshCw size={16} className="animate-spin" />
                {t('agents.scanning')}
              </div>
            )}

            {result && !scanning && (
              <>
                {candidateCount > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm text-[var(--color-muted)]">
                      {t(countKey('agents.scanFound', locale, candidateCount), {
                        count: candidateCount,
                      })}
                    </span>
                    <div className="flex gap-1">
                      <Button variant="ghost" size="sm" onClick={selectAll}>
                        {t('agents.scanSelectAll')}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setSelected({})}
                      >
                        {t('agents.scanClear')}
                      </Button>
                    </div>
                  </div>
                )}
                {result.truncated && (
                  <p className="mt-2 text-xs text-[var(--color-danger)]">
                    {t('agents.scanTruncated')}
                  </p>
                )}
                {candidateCount === 0 ? (
                  <div className="flex flex-1 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-[var(--color-border)] p-8 text-center">
                    <p className="text-sm text-[var(--color-muted)]">
                      {t('agents.scanEmpty')}
                    </p>
                    <p className="text-xs text-[var(--color-muted)]">
                      {t('agents.scanEmptyHint')}
                    </p>
                  </div>
                ) : (
                  <div className="mt-2 min-h-0 flex-1 space-y-2 overflow-auto">
                    {result.candidates.map((candidate) => (
                      <label
                        key={candidate.path}
                        className={`flex items-start gap-3 rounded-lg border border-[var(--color-border)] p-3 text-sm ${
                          candidate.configured
                            ? 'opacity-60'
                            : 'cursor-pointer hover:bg-[var(--color-overlay)]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          aria-label={candidate.path}
                          checked={Boolean(selected[candidate.path])}
                          disabled={candidate.configured}
                          onChange={() => toggle(candidate)}
                          className="mt-1"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">
                              {candidate.suggestedLabel}
                            </span>
                            {candidate.configured && (
                              <span className="text-xs text-[var(--color-muted)]">
                                {candidate.isKnownDefault
                                  ? t('agents.alreadyDetected')
                                  : t('agents.configuredTarget')}
                              </span>
                            )}
                            {!candidate.configured &&
                              !candidate.suggestedAgentId && (
                                <span className="text-xs text-[var(--color-muted)]">
                                  {t('agents.customTarget')}
                                </span>
                              )}
                          </div>
                          <p className="mt-0.5 truncate font-mono text-xs text-[var(--color-muted)]">
                            {candidate.path}
                          </p>
                          <p className="mt-1 text-xs text-[var(--color-muted)]">
                            {candidate.skillCount === 0
                              ? t('agents.emptyDir')
                              : t(
                                  countKey(
                                    'agents.skillCount',
                                    locale,
                                    candidate.skillCount,
                                  ),
                                  { count: candidate.skillCount },
                                )}
                            {' · '}
                            {candidate.writable
                              ? t('agents.writable')
                              : t('agents.readOnly')}
                          </p>
                        </div>
                      </label>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm text-[var(--color-muted)]">
              {t('agents.scanSelected', { count: effective.size })}
            </span>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={onClose} disabled={adding}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                onClick={() => void addSelected()}
                disabled={adding || effective.size === 0}
              >
                {t('agents.addSelected')}
              </Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
