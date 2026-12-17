import type { ActivityEntry } from '@shared/ipc';
import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { formatDateTime, useI18n } from '../i18n';
import { describeActivity } from '../lib/activity-text';
import { Badge } from './Badge';
import { Button } from './Button';

export function RecentActivity() {
  const { locale, t } = useI18n();
  const [entries, setEntries] = useState<ActivityEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (typeof api.recentActivity !== 'function') {
      setEntries([]);
      setError(t('settings.activity.unavailable'));
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    api
      .recentActivity({ limit: 40 })
      .then((rows) =>
        setEntries(rows.filter((row) => row.event !== 'renderer.route.change')),
      )
      .catch((next: Error) => setError(next.message))
      .finally(() => setLoading(false));
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-3 px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-[var(--color-muted)]">
          {t('settings.activity.description')}
        </p>
        <Button variant="secondary" size="sm" onClick={load} disabled={loading}>
          <RefreshCw size={14} aria-hidden="true" />
          {t('settings.activity.refresh')}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-[var(--color-warning)]">
          {t('settings.activity.loadFailed')}: {error}
        </p>
      ) : loading && entries.length === 0 ? (
        <p className="text-sm text-[var(--color-muted)]">
          {t('common.loading')}
        </p>
      ) : entries.length === 0 ? (
        <p className="text-sm text-[var(--color-muted)]">
          {t('settings.activity.empty')}
        </p>
      ) : (
        <ul className="space-y-2">
          {entries.map((entry) => {
            const description = describeActivity(entry, t);
            return (
              <li
                key={`${entry.time}-${entry.event}-${entry.actionId ?? ''}-${description.title}`}
                className="rounded-[var(--radius-control)] border border-[var(--color-border)] bg-[var(--color-panel)] px-3 py-2 text-sm"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    tone={
                      entry.level === 'error'
                        ? 'high'
                        : entry.level === 'warn'
                          ? 'medium'
                          : 'neutral'
                    }
                  >
                    {entry.level}
                  </Badge>
                  <span className="min-w-0 flex-1">{description.title}</span>
                  <span className="shrink-0 text-xs text-[var(--color-muted)]">
                    {formatDateTime(entry.time, locale)}
                  </span>
                </div>
                {description.detail && (
                  <p className="mt-1 break-all text-xs text-[var(--color-muted)]">
                    {description.detail}
                  </p>
                )}
                <p className="mt-1 break-all font-mono text-[11px] text-[var(--color-muted)]">
                  {entry.event}
                  {entry.actionId ? ` · ${entry.actionId}` : ''}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
