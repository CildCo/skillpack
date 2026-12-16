import * as Dialog from '@radix-ui/react-dialog';
import type { UpdatePackageResult, UpdateSkillResult } from '@shared/ipc';
import { CheckCircle2, CircleAlert, X } from 'lucide-react';
import { type MessageKey, useI18n } from '../i18n';
import { Badge } from './Badge';
import { Button } from './Button';
import { ReloadReminder } from './ReloadReminder';

function statusKey(status: UpdateSkillResult['status']): MessageKey {
  switch (status) {
    case 'updated':
      return 'skills.updateResultUpdated';
    case 'skipped':
      return 'skills.updateResultSkipped';
    case 'upstream-missing':
      return 'skills.updateResultUpstreamMissing';
    default:
      return 'skills.updateResultFailed';
  }
}

export function UpdateReportDialog({
  open,
  reports,
  onClose,
  targetNames,
}: {
  open: boolean;
  reports: UpdatePackageResult[];
  onClose: () => void;
  targetNames?: Record<string, string>;
}) {
  const { t } = useI18n();
  const updatedTargetIds = [
    ...new Set(
      reports.flatMap((report) =>
        report.skills
          .filter((skill) => skill.status === 'updated')
          .flatMap((skill) =>
            skill.targets
              .filter((target) => target.ok)
              .map((target) => target.targetId),
          ),
      ),
    ),
  ];
  const componentsChanged = reports.some((report) =>
    Boolean(report.components?.updated || report.components?.hooksUpdated),
  );
  const showReminder = reports.some(
    (report) => report.updated > 0 || Boolean(report.components?.updated),
  );
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-[min(640px,94vw)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[var(--radius-card)] bg-[var(--color-panel)] p-6 shadow-[var(--shadow-card)]">
          <div className="flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="text-lg font-semibold">
                {t('skills.updateReportTitle')}
              </Dialog.Title>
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
          <div className="mt-4 space-y-3">
            {reports.map((report) => (
              <div
                key={report.packageId}
                className="rounded-[var(--radius-control)] border border-[var(--color-border)] p-3 text-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{report.name}</span>
                  <Badge tone={report.ok ? 'low' : 'high'}>
                    {report.ok
                      ? t('skills.updateDone')
                      : t('skills.updateFailed')}
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-[var(--color-muted)]">
                  {t('skills.updateResultUpdated')} {report.updated} ·{' '}
                  {t('skills.updateResultSkipped')} {report.skipped} ·{' '}
                  {t('skills.updateResultFailed')} {report.failed}
                </p>
                {report.skills.length > 0 && (
                  <ul className="mt-2 space-y-1.5 text-xs">
                    {report.skills.map((skill) => (
                      <li
                        key={`${report.packageId}:${skill.skillId ?? skill.name}`}
                        className="rounded-md border border-[var(--color-border)] px-2.5 py-2"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          {skill.status === 'updated' ? (
                            <CheckCircle2
                              size={14}
                              aria-hidden="true"
                              className="text-[var(--color-success)]"
                            />
                          ) : (
                            <CircleAlert
                              size={14}
                              aria-hidden="true"
                              className={
                                skill.status === 'skipped'
                                  ? 'text-[var(--color-muted)]'
                                  : 'text-[var(--color-danger)]'
                              }
                            />
                          )}
                          <span className="font-medium">{skill.name}</span>
                          <Badge
                            tone={
                              skill.status === 'updated'
                                ? 'low'
                                : skill.status === 'skipped'
                                  ? 'neutral'
                                  : 'high'
                            }
                          >
                            {t(statusKey(skill.status))}
                          </Badge>
                        </div>
                        {skill.message && (
                          <p className="mt-1 text-[var(--color-muted)]">
                            {skill.message}
                          </p>
                        )}
                        {skill.targets.length > 0 && (
                          <ul className="mt-1 space-y-1">
                            {skill.targets.map((target) => (
                              <li
                                key={`${skill.name}:${target.targetId}`}
                                className="flex items-start gap-2"
                              >
                                {target.ok ? (
                                  <CheckCircle2
                                    size={12}
                                    aria-hidden="true"
                                    className="mt-0.5 shrink-0 text-[var(--color-success)]"
                                  />
                                ) : (
                                  <CircleAlert
                                    size={12}
                                    aria-hidden="true"
                                    className="mt-0.5 shrink-0 text-[var(--color-danger)]"
                                  />
                                )}
                                <span className="min-w-0">
                                  <span className="font-medium">
                                    {target.targetId}
                                  </span>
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
                      </li>
                    ))}
                  </ul>
                )}
                {report.components?.updated && (
                  <p className="mt-2 text-xs text-[var(--color-muted)]">
                    {t('skills.updateComponents')} · {report.components.files}
                  </p>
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
              </div>
            ))}
          </div>
          {showReminder && (
            <ReloadReminder
              className="mt-4"
              targetIds={updatedTargetIds}
              targetNames={targetNames}
              includeHooks={componentsChanged}
            />
          )}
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
