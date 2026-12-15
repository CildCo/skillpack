import type { AppInfo, TargetPathSource, TargetStatus } from '@shared/ipc';
import { isAbsoluteTargetPath } from '@shared/target-selection';
import {
  FolderOpen,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../api';
import { AddTargetDialog } from '../components/AddTargetDialog';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { TargetScanDialog } from '../components/TargetScanDialog';
import { useConsumeQueryParam } from '../hooks/useConsumeQueryParam';
import { countKey, type MessageKey, useI18n } from '../i18n';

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

export function Agents() {
  const { locale, t } = useI18n();
  const [targets, setTargets] = useState<TargetStatus[]>([]);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<TargetStatus | null>(null);

  const load = useCallback(async () => {
    const next = (await api.detect()) as TargetStatus[];
    setTargets(next);
  }, []);

  useEffect(() => {
    void load().catch((error: Error) => toast.error(error.message));
    void Promise.resolve()
      .then(() => api.appInfo())
      .then((info) => setAppInfo(info as AppInfo))
      .catch(() => undefined);
  }, [load]);

  useConsumeQueryParam('scan', () => setScanOpen(true));

  const refresh = async () => {
    setRefreshing(true);
    try {
      const next = (await api.detect()) as TargetStatus[];
      setTargets(next);
      const count = next.filter((target) => target.exists).length;
      toast.success(t(countKey('agents.rescanned', locale, count), { count }));
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setRefreshing(false);
    }
  };

  const beginEdit = (target: TargetStatus) => {
    setEditingId(target.id);
    setDraft(target.skillsDir);
  };

  const savePath = async (target: TargetStatus) => {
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
      await load();
      toast.success(t('agents.pathSaved'));
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const resetPath = async (target: TargetStatus) => {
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
      await load();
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
      await load();
      toast.success(t('agents.targetRemoved'));
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{t('nav.agents')}</h1>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            disabled={refreshing}
            onClick={() => void refresh()}
          >
            <RefreshCw
              size={16}
              aria-hidden="true"
              className={refreshing ? 'animate-spin' : undefined}
            />
            {refreshing ? t('agents.rescanning') : t('agents.rescan')}
          </Button>
          <Button variant="primary" onClick={() => setAddOpen(true)}>
            <Plus size={16} aria-hidden="true" />
            {t('agents.addTitle')}
          </Button>
        </div>
      </div>

      {appInfo?.homeOverride && (
        <Card className="border border-[var(--color-warning)]/30 bg-[var(--color-warning-soft)]">
          <p className="font-medium">{t('agents.customHomeTitle')}</p>
          <p className="mt-1 text-sm text-[var(--color-muted)]">
            {t('agents.customHomeBody', {
              path: appInfo.home,
              realHome: appInfo.realHome,
            })}
          </p>
        </Card>
      )}

      <div className="space-y-2">
        {targets.map((target) => (
          <Card
            key={target.id}
            className="flex flex-wrap items-center justify-between gap-3 py-3"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{target.name}</span>
                {target.pathSource && (
                  <Badge
                    tone={
                      target.pathSource === 'env'
                        ? 'low'
                        : target.pathSource === 'custom'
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
              {editingId === target.id ? (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <input
                    aria-label={t('agents.editPathLabel')}
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    className="h-9 min-w-0 flex-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-2 font-mono text-xs"
                  />
                  <Button
                    variant="primary"
                    disabled={saving}
                    onClick={() => void savePath(target)}
                  >
                    <Save size={16} aria-hidden="true" />
                    {t('agents.savePath')}
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={saving}
                    onClick={() => void browse()}
                  >
                    <FolderOpen size={14} aria-hidden="true" />
                    {t('agents.browse')}
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={saving}
                    onClick={() => setEditingId(null)}
                  >
                    <X size={14} aria-hidden="true" />
                    {t('agents.cancelPath')}
                  </Button>
                </div>
              ) : (
                <p className="mt-1 truncate font-mono text-xs text-[var(--color-muted)]">
                  {target.skillsDir}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-[var(--color-muted)]">
                {target.exists
                  ? t(
                      countKey('agents.skillCount', locale, target.skillCount),
                      { count: target.skillCount },
                    )
                  : t('agents.notDetected')}
              </span>
              {target.exists && (
                <Button
                  variant="ghost"
                  onClick={() => void api.openPath(target.skillsDir)}
                >
                  <FolderOpen size={14} aria-hidden="true" /> {t('agents.open')}
                </Button>
              )}
              {editingId !== target.id && (
                <Button variant="ghost" onClick={() => beginEdit(target)}>
                  <Pencil size={14} aria-hidden="true" /> {t('agents.editPath')}
                </Button>
              )}
              {target.known && target.pathSource === 'custom' && (
                <Button
                  variant="ghost"
                  disabled={saving}
                  onClick={() => void resetPath(target)}
                >
                  <RotateCcw size={14} aria-hidden="true" />
                  {t('agents.resetPath')}
                </Button>
              )}
              {!target.known && (
                <Button
                  variant="ghost"
                  disabled={saving}
                  onClick={() => setRemoveTarget(target)}
                >
                  <Trash2 size={14} aria-hidden="true" />
                  {t('agents.removeTarget')}
                </Button>
              )}
            </div>
          </Card>
        ))}
      </div>

      <AddTargetDialog
        open={addOpen}
        targets={targets}
        onOpenChange={setAddOpen}
        onAdded={() => void load()}
        onScan={() => {
          setAddOpen(false);
          setScanOpen(true);
        }}
      />

      <TargetScanDialog
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onAdded={() => void load()}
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
