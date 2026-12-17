import * as Dialog from '@radix-ui/react-dialog';
import type { InstallFailureCode } from '@shared/failures';
import { toast } from 'sonner';
import { api } from '../api';
import { type MessageKey, useI18n } from '../i18n';
import { Button } from './Button';

export interface InstallFailure {
  code: InstallFailureCode;
  skillName: string;
  sourceUrl: string;
  detail?: string;
}

type ActionKey = MessageKey;

const COPY: Record<
  InstallFailureCode,
  {
    title?: MessageKey;
    reason: MessageKey;
    primary: MessageKey;
    secondary: ActionKey;
    hideSource?: boolean;
  }
> = {
  'content-blocked': {
    title: 'install.blockedTitle',
    reason: 'install.reason.contentBlocked',
    primary: 'install.action.openSettings',
    secondary: 'install.action.close',
    hideSource: true,
  },
  network: {
    reason: 'install.reason.network',
    primary: 'install.action.retry',
    secondary: 'install.action.diagnose',
  },
  'missing-source': {
    reason: 'install.reason.missingSource',
    primary: 'install.action.viewSource',
    secondary: 'install.action.localInstall',
  },
  'hash-mismatch': {
    reason: 'install.reason.hashMismatch',
    primary: 'install.action.otherSource',
    secondary: 'install.action.details',
  },
  'no-space': {
    reason: 'install.reason.noSpace',
    primary: 'install.action.cleanSpace',
    secondary: 'install.action.changeDir',
  },
  'no-permission': {
    reason: 'install.reason.noPermission',
    primary: 'install.action.changeDir',
    secondary: 'install.action.details',
  },
  'index-update': {
    reason: 'install.reason.indexUpdate',
    primary: 'install.action.retry',
    secondary: 'install.action.mirror',
  },
  unknown: {
    reason: 'install.reason.unknown',
    primary: 'install.action.retry',
    secondary: 'install.action.details',
  },
};

export function InstallFailureDialog({
  open = true,
  failure,
  onRetry,
  onAction,
  onClose,
}: {
  open?: boolean;
  failure: InstallFailure;
  onRetry: () => void;
  onAction?: (action: MessageKey) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const copy = COPY[failure.code] ?? COPY.unknown;
  const selfContained = (action: MessageKey) =>
    action === 'install.action.retry' ||
    action === 'install.action.viewSource' ||
    action === 'install.action.close';
  const dispatch = (action: MessageKey) => {
    if (action === 'install.action.retry') {
      onRetry();
      return;
    }
    if (action === 'install.action.viewSource') {
      window.open(failure.sourceUrl, '_blank', 'noreferrer');
      return;
    }
    if (action === 'install.action.close') {
      onClose();
      return;
    }
    onAction?.(action);
  };
  const runPrimary = () => dispatch(copy.primary);
  const runSecondary = () => dispatch(copy.secondary);

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-[min(480px,92vw)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[var(--radius-card)] bg-[var(--color-panel)] p-6 shadow-[var(--shadow-card)]">
          <Dialog.Title className="text-lg font-semibold">
            {t(copy.title ?? 'install.failed')}
          </Dialog.Title>
          <Dialog.Description className="mt-2 text-sm text-[var(--color-muted)]">
            {failure.skillName} {t(copy.reason)}
          </Dialog.Description>
          {!copy.hideSource && (
            <>
              <p className="mt-3 break-all rounded-[var(--radius-control)] bg-[var(--color-surface)] px-3 py-2 text-xs text-[var(--color-muted)]">
                {failure.sourceUrl}
              </p>
              {failure.detail && (
                <details className="mt-2 text-xs text-[var(--color-muted)]">
                  <summary className="cursor-pointer select-none">
                    {t('install.action.details')}
                  </summary>
                  <p className="mt-1 break-all rounded-[var(--radius-control)] bg-[var(--color-surface)] px-3 py-2 font-mono">
                    {failure.detail}
                  </p>
                </details>
              )}
            </>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              {t('install.action.close')}
            </Button>
            {!copy.hideSource && (
              <Button
                variant="ghost"
                onClick={() => {
                  api
                    .copyText({ text: failure.sourceUrl })
                    .then(() => toast.success(t('install.copied')))
                    .catch((error: Error) => toast.error(error.message));
                }}
              >
                {t('install.action.copy')}
              </Button>
            )}
            {copy.secondary !== 'install.action.close' && (
              <Button
                variant="ghost"
                onClick={runSecondary}
                disabled={!selfContained(copy.secondary) && !onAction}
              >
                {t(copy.secondary)}
              </Button>
            )}
            <Button
              onClick={runPrimary}
              disabled={!selfContained(copy.primary) && !onAction}
            >
              {t(copy.primary)}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
