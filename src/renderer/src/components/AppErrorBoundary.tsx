import { Component, type ReactNode } from 'react';
import { toast } from 'sonner';
import { api } from '../api';
import { useI18n } from '../i18n';
import { Button } from './Button';

function ErrorFallback({ error }: { error: Error }) {
  const { t } = useI18n();
  const details = `${error.message}\n${error.stack ?? ''}`;
  return (
    <div
      role="alert"
      className="mx-auto max-w-xl space-y-4 rounded-[var(--radius-card)] bg-[var(--color-panel)] p-6 shadow-[var(--shadow-card)]"
    >
      <h1 className="text-lg font-semibold">{t('error.title')}</h1>
      <p className="text-sm text-[var(--color-muted)]">{t('error.body')}</p>
      <pre className="max-h-40 overflow-auto rounded-lg border border-[var(--color-border)] bg-[var(--color-overlay)] p-3 font-mono text-xs whitespace-pre-wrap">
        {error.message}
      </pre>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => window.location.reload()}>
          {t('error.reload')}
        </Button>
        <Button
          variant="secondary"
          onClick={() =>
            void api
              .copyText({ text: details })
              .then(() => toast.success(t('error.copied')))
              .catch((copyError: Error) => toast.error(copyError.message))
          }
        >
          {t('error.copyDetails')}
        </Button>
      </div>
    </div>
  );
}

export class AppErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(
    error: Error,
    info: { componentStack?: string | null },
  ): void {
    void api
      .logRenderer({
        level: 'error',
        event: 'render.error',
        data: {
          message: error.message.slice(0, 1500),
          stack: (error.stack ?? '').slice(0, 1500),
          component: (info.componentStack ?? '').slice(0, 1500),
        },
      })
      .catch(() => undefined);
  }

  render() {
    if (this.state.error) {
      return <ErrorFallback error={this.state.error} />;
    }
    return this.props.children;
  }
}
