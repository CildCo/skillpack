import * as Dialog from '@radix-ui/react-dialog';
import { Save, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useI18n } from '../i18n';
import { Button } from './Button';

export function FavoriteNoteDialog({
  open,
  skillName,
  initialNote,
  onClose,
  onSave,
}: {
  open: boolean;
  skillName: string;
  initialNote: string;
  onClose: () => void;
  onSave: (note: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const [note, setNote] = useState(initialNote);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setNote(initialNote);
      setSaving(false);
    }
  }, [open, initialNote]);

  const save = async () => {
    setSaving(true);
    try {
      await onSave(note);
      onClose();
    } catch (error) {
      toast.error(
        t('favorites.saveFailed', { message: (error as Error).message }),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && !saving) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-[min(440px,92vw)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[var(--radius-card)] bg-[var(--color-panel)] p-6 shadow-[var(--shadow-card)]">
          <Dialog.Title className="text-lg font-semibold">
            {t('favorites.noteTitle', { name: skillName })}
          </Dialog.Title>
          <Dialog.Description className="mt-2 text-sm text-[var(--color-muted)]">
            {t('favorites.noteHint')}
          </Dialog.Description>
          <textarea
            aria-label={t('favorites.noteTitle', { name: skillName })}
            value={note}
            maxLength={300}
            rows={4}
            onChange={(event) => setNote(event.target.value)}
            placeholder={t('favorites.notePlaceholder')}
            className="mt-3 w-full resize-y rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3 py-2 text-sm"
          />
          <p className="mt-1 text-right text-xs text-[var(--color-muted)]">
            {note.length}/300
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose} disabled={saving}>
              <X size={16} aria-hidden="true" />
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              onClick={() => void save()}
              disabled={saving}
            >
              <Save size={16} aria-hidden="true" />
              {t('favorites.noteSave')}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
