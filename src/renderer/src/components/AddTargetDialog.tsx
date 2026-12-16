import * as Dialog from '@radix-ui/react-dialog';
import type { TargetStatus } from '@shared/ipc';
import { customTargetId, isAbsoluteTargetPath } from '@shared/target-selection';
import { useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../api';
import { useI18n } from '../i18n';
import { invalidateInstalledData } from '../installed-store';
import { Button } from './Button';

interface ConfigShape {
  version: 1;
  theme: 'system' | 'light' | 'dark';
  audit: { failOn: 'none' | 'high' | 'medium' | 'low' };
  targets: Record<
    string,
    { name?: string; skillsDir?: string; enabled: boolean }
  >;
}

function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? '';
}

function normalizeDir(value: string): string {
  return value.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

export function AddTargetDialog({
  open,
  targets,
  onOpenChange,
  onAdded,
  onScan,
}: {
  open: boolean;
  targets: TargetStatus[];
  onOpenChange: (open: boolean) => void;
  onAdded: () => void;
  onScan: () => void;
}) {
  const { t } = useI18n();
  const nameId = useId();
  const pathId = useId();
  const [name, setName] = useState('');
  const [path, setPath] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName('');
    setPath('');
    setError(null);
  }, [open]);

  const browse = async () => {
    const folder = await api.pickFolder();
    if (!folder) return;
    setPath(folder);
    setError(null);
    setName((current) => current.trim() || folderName(folder));
  };

  const submit = async () => {
    const value = path.trim();
    if (!value || !isAbsoluteTargetPath(value)) {
      setError(t('agents.pathInvalid'));
      return;
    }
    const normalized = normalizeDir(value);
    if (
      targets.some((target) => normalizeDir(target.skillsDir) === normalized)
    ) {
      setError(t('agents.duplicateTarget'));
      return;
    }
    setSaving(true);
    try {
      const config = (await api.getConfig()) as ConfigShape;
      const taken = new Set([
        ...Object.keys(config.targets),
        ...targets.map((target) => target.id),
      ]);
      const id = customTargetId(value, taken);
      const displayName = name.trim() || folderName(value) || value;
      await api.setConfig({
        ...config,
        targets: {
          ...config.targets,
          [id]: { name: displayName, skillsDir: value, enabled: true },
        },
      });
      invalidateInstalledData();
      toast.success(t('agents.added'));
      onAdded();
      onOpenChange(false);
    } catch (submitError) {
      toast.error((submitError as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return;
        onOpenChange(next);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-[min(480px,92vw)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[var(--radius-card)] bg-[var(--color-panel)] p-6 shadow-[var(--shadow-card)]">
          <Dialog.Title className="text-lg font-semibold">
            {t('agents.addTitle')}
          </Dialog.Title>
          <Dialog.Description className="mt-1 text-sm text-[var(--color-muted)]">
            {t('agents.addBody')}
          </Dialog.Description>

          <div className="mt-4 text-sm">
            <label className="text-[var(--color-muted)]" htmlFor={nameId}>
              {t('agents.nameLabel')}
            </label>
            <input
              id={nameId}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setError(null);
              }}
              placeholder={t('agents.namePlaceholder')}
              className="mt-1 h-9 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-3 text-sm"
            />
          </div>

          <div className="mt-3 text-sm">
            <label className="text-[var(--color-muted)]" htmlFor={pathId}>
              {t('agents.dirLabel')}
            </label>
            <div className="mt-1 flex gap-2">
              <input
                id={pathId}
                value={path}
                onChange={(event) => {
                  setPath(event.target.value);
                  setError(null);
                }}
                placeholder={t('agents.dirPlaceholder')}
                className="h-9 min-w-0 flex-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-3 font-mono text-xs"
              />
              <Button
                variant="secondary"
                disabled={saving}
                onClick={() => void browse()}
              >
                {t('agents.browse')}
              </Button>
            </div>
          </div>

          {error && (
            <p role="alert" className="mt-2 text-sm text-[var(--color-danger)]">
              {error}
            </p>
          )}

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
            <Button variant="ghost" disabled={saving} onClick={() => onScan()}>
              {t('agents.scanExisting')}
            </Button>
            <div className="flex gap-2">
              <Button
                variant="ghost"
                disabled={saving}
                onClick={() => onOpenChange(false)}
              >
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                disabled={saving}
                onClick={() => void submit()}
              >
                {t('agents.add')}
              </Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
