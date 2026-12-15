import * as Dialog from '@radix-ui/react-dialog';
import type { TargetStatus } from '@shared/ipc';
import { Check, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useI18n } from '../i18n';
import { Button } from './Button';

export function TargetPickerDialog({
  open,
  targets,
  selected,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  targets: TargetStatus[];
  selected: string[];
  onOpenChange: (open: boolean) => void;
  onConfirm: (targets: string[]) => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(selected);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    setDraft(selected);
    setQuery('');
  }, [open, selected]);

  const label = (target: TargetStatus) =>
    target.id === 'agents' ? t('package.sharedDirName') : target.name;

  const visible = useMemo(() => {
    const text = query.trim().toLowerCase();
    if (!text) return targets;
    return targets.filter((target) => {
      const name =
        target.id === 'agents' ? t('package.sharedDirName') : target.name;
      return name.toLowerCase().includes(text);
    });
  }, [query, targets, t]);

  const detected = visible.filter((target) => target.id !== 'agents');
  const shared = visible.filter((target) => target.id === 'agents');

  const toggle = (id: string) =>
    setDraft((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    );

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-[min(480px,92vw)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[var(--radius-card)] bg-[var(--color-panel)] p-6 shadow-[var(--shadow-card)]">
          <Dialog.Title className="text-lg font-semibold">
            {t('package.targetPickerTitle')}
          </Dialog.Title>
          <Dialog.Description className="mt-1 text-sm text-[var(--color-muted)]">
            {t('package.targetPickerBody')}
          </Dialog.Description>

          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('package.targetSearch')}
            aria-label={t('package.targetSearch')}
            className="mt-4 h-9 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-3 text-sm"
          />

          {detected.length > 0 && (
            <fieldset className="mt-4">
              <legend className="text-xs font-medium text-[var(--color-muted)]">
                {t('package.targetsDetectedGroup')}
              </legend>
              <div className="mt-1 space-y-1">
                {detected.map((target) => (
                  <label
                    key={target.id}
                    className="flex items-center gap-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      checked={draft.includes(target.id)}
                      onChange={() => toggle(target.id)}
                    />
                    {label(target)}
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {shared.length > 0 && (
            <fieldset className="mt-4">
              <legend className="text-xs font-medium text-[var(--color-muted)]">
                {t('package.targetsSharedGroup')}
              </legend>
              <div className="mt-1 space-y-1">
                {shared.map((target) => (
                  <label
                    key={target.id}
                    className="flex items-start gap-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={draft.includes(target.id)}
                      onChange={() => toggle(target.id)}
                    />
                    <span>
                      {label(target)}
                      <span className="mt-0.5 block text-xs text-[var(--color-muted)]">
                        {t('package.sharedDirHint')}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {visible.length === 0 && (
            <p className="mt-4 text-sm text-[var(--color-muted)]">
              {t('package.noTargetMatch')}
            </p>
          )}

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1">
              <Button
                variant="ghost"
                onClick={() => setDraft(targets.map((target) => target.id))}
              >
                {t('package.selectAll')}
              </Button>
              <Button variant="ghost" onClick={() => setDraft([])}>
                {t('package.clearAll')}
              </Button>
            </div>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                <X size={16} aria-hidden="true" />
                {t('common.cancel')}
              </Button>
              <Button variant="primary" onClick={() => onConfirm(draft)}>
                <Check size={16} aria-hidden="true" />
                {t('package.done')}
              </Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
