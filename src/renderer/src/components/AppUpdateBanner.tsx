import { Download } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { useAppUpdate } from '../hooks/useAppUpdate';
import { useI18n } from '../i18n';
import { Button } from './Button';
import { ConfirmDialog } from './ConfirmDialog';

export function AppUpdateBanner() {
  const { t } = useI18n();
  const { status, installing, install } = useAppUpdate({ auto: true });
  const [dismissed, setDismissed] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  if (!status?.available || dismissed) return null;
  const version = status.version ?? '';

  const runInstall = async () => {
    setConfirmOpen(false);
    try {
      await install();
    } catch (error) {
      toast.error(
        t('update.installFailed', { error: (error as Error).message }),
      );
    }
  };

  return (
    <>
      <div
        role="status"
        className="mb-4 flex flex-wrap items-center gap-3 rounded-[var(--radius-card)] border border-[var(--color-accent)] bg-[var(--color-accent-soft)] px-4 py-3 text-sm"
      >
        <Download
          size={16}
          aria-hidden="true"
          className="shrink-0 text-[var(--color-accent)]"
        />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{t('update.banner.title', { version })}</p>
          <p className="text-xs text-[var(--color-muted)]">
            {t('update.banner.description')}
          </p>
        </div>
        <Button
          variant="primary"
          size="sm"
          disabled={installing}
          onClick={() => setConfirmOpen(true)}
        >
          {installing ? t('update.installing') : t('update.banner.install')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={installing}
          onClick={() => setDismissed(true)}
        >
          {t('update.banner.later')}
        </Button>
      </div>
      <ConfirmDialog
        open={confirmOpen}
        title={t('update.confirmTitle')}
        description={t('update.confirmBody', { version })}
        confirmLabel={t('update.confirm')}
        cancelLabel={t('common.cancel')}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => void runInstall()}
      />
    </>
  );
}
