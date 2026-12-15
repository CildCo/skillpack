import * as Dialog from '@radix-ui/react-dialog';
import type { RemoveTargetResult } from '@shared/ipc';
import { CheckCircle2, CircleAlert, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { Badge } from './Badge';
import { Button } from './Button';

export interface RemovalReport {
  name: string;
  ok: boolean;
  targets: RemoveTargetResult[];
  warnings: string[];
  cacheCleaned: string[];
  error?: string;
}

export function RemovalReportDialog({
  open,
  reports,
  onClose,
}: {
  open: boolean;
  reports: RemovalReport[];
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
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-[min(620px,94vw)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[var(--radius-card)] bg-[var(--color-panel)] p-6 shadow-[var(--shadow-card)]">
          <div className="flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="text-lg font-semibold">
                {t('skills.removeResultsTitle')}
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-sm text-[var(--color-muted)]">
                {t('skills.removeResultsBody')}
              </Dialog.Description>
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('common.close')}
              title={t('common.close')}
              onClick={onClose}
            >
              <X size={16} aria-hidden="true" />
            </Button>
          </div>
          <ul className="mt-4 space-y-3">
            {reports.map((report) => (
              <li
                key={report.name}
                className="rounded-[var(--radius-control)] border border-[var(--color-border)] p-3 text-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{report.name}</span>
                  <Badge tone={report.ok ? 'low' : 'high'}>
                    {report.ok
                      ? t('skills.removeResultOk')
                      : t('skills.removeResultIssues')}
                  </Badge>
                </div>
                {report.error && (
                  <p className="mt-2 text-xs text-[var(--color-danger)]">
                    {report.error}
                  </p>
                )}
                {report.targets.length > 0 && (
                  <ul className="mt-2 space-y-1.5 text-xs">
                    {report.targets.map((target) => (
                      <li
                        key={`${report.name}:${target.targetId}:${target.path ?? ''}`}
                        className="flex items-start gap-2"
                      >
                        {target.ok ? (
                          <CheckCircle2
                            size={14}
                            aria-hidden="true"
                            className="mt-0.5 shrink-0 text-[var(--color-success)]"
                          />
                        ) : (
                          <CircleAlert
                            size={14}
                            aria-hidden="true"
                            className="mt-0.5 shrink-0 text-[var(--color-danger)]"
                          />
                        )}
                        <span className="min-w-0">
                          <span className="font-medium">{target.targetId}</span>
                          {target.installName &&
                            target.installName !== report.name && (
                              <span className="text-[var(--color-muted)]">
                                {' '}
                                ({target.installName})
                              </span>
                            )}
                          : {target.message}
                          {target.path && (
                            <span className="mt-0.5 block break-all font-mono text-[11px] text-[var(--color-muted)]">
                              {target.path}
                            </span>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {report.warnings.length > 0 && (
                  <ul className="mt-2 space-y-1 text-xs text-[var(--color-warning)]">
                    {report.warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                )}
                {report.cacheCleaned.length > 0 && (
                  <p className="mt-2 text-xs text-[var(--color-muted)]">
                    {t('skills.removeCacheCleaned', {
                      count: report.cacheCleaned.length,
                    })}
                  </p>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-5 flex justify-end">
            <Button variant="primary" onClick={onClose}>
              {t('common.close')}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
