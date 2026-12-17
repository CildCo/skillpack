import * as Dialog from '@radix-ui/react-dialog';
import type { ContentProfile } from '@shared/ipc';
import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { Button } from './Button';
import { ContentProfileView } from './ContentProfileView';

export function ContentConfirmDialog({
  open,
  content,
  busy,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  content: ContentProfile | null;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [ack, setAck] = useState(false);

  useEffect(() => {
    if (open) setAck(false);
  }, [open, content?.contentHash]);

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onCancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-[min(520px,92vw)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[var(--radius-card)] bg-[var(--color-panel)] p-6 shadow-[var(--shadow-card)]">
          <Dialog.Title className="text-lg font-semibold">
            {t('content.confirmTitle')}
          </Dialog.Title>
          <Dialog.Description className="mt-2 text-sm text-[var(--color-muted)]">
            {t('content.confirmBody')}
          </Dialog.Description>

          {content && (
            <div className="mt-4">
              <ContentProfileView
                content={content}
                findingsLimit={3}
                showSnippets={false}
                showSummary={false}
              />
            </div>
          )}

          <label className="mt-4 flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={ack}
              onChange={(event) => setAck(event.target.checked)}
            />
            <span>{t('content.confirmCheckbox')}</span>
          </label>

          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" onClick={onCancel} disabled={busy}>
              {t('content.confirmCancel')}
            </Button>
            <Button
              variant="primary"
              onClick={onConfirm}
              disabled={busy || !ack}
            >
              {t('content.confirmContinue')}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
