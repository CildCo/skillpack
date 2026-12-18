import { useState } from 'react';
import { toast } from 'sonner';
import { useAppUpdate } from '../hooks/useAppUpdate';
import { useI18n } from '../i18n';
import { Button } from './Button';
import { ConfirmDialog } from './ConfirmDialog';
import { SettingsRow } from './SettingsRow';

export function AppUpdateSettings() {
  const { t } = useI18n();
  const { status, checking, installing, checked, error, check, install } =
    useAppUpdate();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const version = status?.version ?? '';

  const runInstall = async () => {
    setConfirmOpen(false);
    try {
      await install();
    } catch (nextError) {
      toast.error(
        t('update.installFailed', { error: (nextError as Error).message }),
      );
    }
  };

  let message = '';
  if (error) message = t('update.checkFailed', { error });
  else if (checked && status)
    message = status.available
      ? t('update.available', { version })
      : t('update.upToDate');

  return (
    <>
      <SettingsRow
        title={t('update.settingsTitle')}
        description={t('update.settingsDescription')}
      >
        <div className="flex flex-col items-end gap-1.5">
          <div className="flex flex-wrap items-center justify-end gap-2">
            {status?.available && (
              <Button
                variant="primary"
                size="sm"
                disabled={installing || checking}
                onClick={() => setConfirmOpen(true)}
              >
                {installing
                  ? t('update.installing')
                  : t('update.banner.install')}
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              disabled={checking || installing}
              onClick={() => void check()}
            >
              {checking ? t('update.checking') : t('update.checkNow')}
            </Button>
          </div>
          {message && (
            <p
              role={error ? 'alert' : 'status'}
              className={`max-w-xs text-right text-xs ${
                error
                  ? 'text-[var(--color-danger)]'
                  : 'text-[var(--color-muted)]'
              }`}
            >
              {message}
            </p>
          )}
        </div>
      </SettingsRow>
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
