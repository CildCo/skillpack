import {
  reloadCommandForTargets,
  reloadGuidanceFor,
} from '@shared/agent-reload';
import { RefreshCw } from 'lucide-react';
import { useI18n } from '../i18n';

export function ReloadReminder({
  targetIds,
  targetNames,
  includeHooks = false,
  className = '',
}: {
  targetIds?: string[];
  targetNames?: Record<string, string>;
  includeHooks?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const ids = [...new Set(targetIds ?? [])];
  const labels = ids.map(
    (id) => targetNames?.[id] ?? reloadGuidanceFor(id)?.name ?? id,
  );
  const command = reloadCommandForTargets(ids);
  return (
    <div
      role="note"
      className={`rounded-lg border border-[var(--color-border)] bg-[var(--color-overlay)] px-3 py-2.5 text-xs ${className}`}
    >
      <p className="flex items-center gap-1.5 font-medium text-[var(--color-ink)]">
        <RefreshCw size={13} aria-hidden="true" />
        {t('reload.noticeTitle')}
      </p>
      <p className="mt-1 leading-5 text-[var(--color-muted)]">
        {t('reload.noticeBody')}
      </p>
      {labels.length > 0 && (
        <p className="mt-1 leading-5 text-[var(--color-muted)]">
          {t('reload.targets', { targets: labels.join(', ') })}
        </p>
      )}
      {command && (
        <p className="mt-1 leading-5 text-[var(--color-muted)]">
          {t('reload.claudeHint', { command })}
        </p>
      )}
      {includeHooks && (
        <p className="mt-1 leading-5 text-[var(--color-muted)]">
          {t('reload.hooksNote')}
        </p>
      )}
    </div>
  );
}
