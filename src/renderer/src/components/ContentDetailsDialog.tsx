import * as Dialog from '@radix-ui/react-dialog';
import type { ContentProfile } from '@shared/ipc';
import { X } from 'lucide-react';
import { useI18n } from '../i18n';
import { Button } from './Button';
import { ContentProfileView } from './ContentProfileView';

export function ContentDetailsDialog({
  open,
  content,
  skills,
  onClose,
}: {
  open: boolean;
  content: ContentProfile | null;
  skills?: Array<{ id: string; name: string }>;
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
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-[min(560px,94vw)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[var(--radius-card)] bg-[var(--color-panel)] p-6 shadow-[var(--shadow-card)]">
          <Dialog.Title className="text-lg font-semibold">
            {t('content.sectionTitle')}
          </Dialog.Title>
          <Dialog.Description className="mt-2 text-sm text-[var(--color-muted)]">
            {t('content.subtitle')}
          </Dialog.Description>
          <div className="mt-4">
            {content ? (
              <ContentProfileView content={content} skills={skills} />
            ) : (
              <p className="text-sm text-[var(--color-muted)]">
                {t('content.legacy')}
              </p>
            )}
          </div>
          <div className="mt-5 flex justify-end">
            <Button variant="secondary" onClick={onClose}>
              <X size={16} aria-hidden="true" />
              {t('detail.close')}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
