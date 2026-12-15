import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useI18n } from '../i18n';

export function DetailPanel({
  open,
  title,
  description,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-[var(--color-scrim)]" />
        <Dialog.Content className="fixed right-0 top-0 z-50 flex h-full w-[min(520px,92vw)] flex-col border-l border-[var(--color-border)] bg-[var(--color-panel)] shadow-[var(--shadow-card)] focus:outline-none">
          <div className="flex items-start justify-between gap-4 border-b border-[var(--color-border)] px-6 py-5">
            <div className="min-w-0">
              <Dialog.Title className="truncate text-lg font-semibold">
                {title}
              </Dialog.Title>
              {description && (
                <Dialog.Description className="mt-1 text-sm text-[var(--color-muted)]">
                  {description}
                </Dialog.Description>
              )}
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
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
            {children}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
