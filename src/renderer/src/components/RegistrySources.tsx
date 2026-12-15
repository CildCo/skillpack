import * as Dialog from '@radix-ui/react-dialog';
import type { IndexMeta } from '@shared/ipc';
import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../api';
import { countKey, useI18n } from '../i18n';
import { Button } from './Button';

export function RegistrySources({ onClose }: { onClose: () => void }) {
  const { locale, t } = useI18n();
  const [meta, setMeta] = useState<IndexMeta | null>(null);

  useEffect(() => {
    api
      .registryMeta()
      .then((next) => setMeta(next as IndexMeta | null))
      .catch((error: Error) => toast.error(error.message));
  }, []);

  const repos = meta?.sources.filter((source) => source.type !== 'marketplace');
  const marketplaces = meta?.sources.filter(
    (source) => source.type === 'marketplace',
  );

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[min(640px,92vw)] -translate-x-1/2 -translate-y-1/2 rounded-[var(--radius-card)] bg-[var(--color-panel)] p-6 shadow-[var(--shadow-card)]">
          <div className="flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="text-xl font-semibold">
                {t('sources.title')}
              </Dialog.Title>
              <Dialog.Description className="sr-only">
                {t('sources.description')}
              </Dialog.Description>
            </div>
            <Button variant="secondary" onClick={onClose}>
              <X size={16} aria-hidden="true" />
              {t('common.close')}
            </Button>
          </div>
          {!meta ? (
            <p className="mt-4 text-sm text-[var(--color-muted)]">
              {t('sources.noMeta')}
            </p>
          ) : (
            <div className="mt-4 space-y-4">
              <section className="space-y-2">
                <h3 className="text-sm font-medium">{t('sources.repos')}</h3>
                {repos?.map((source) => (
                  <div
                    key={source.id}
                    className="flex items-center justify-between text-sm"
                  >
                    <span className="font-mono text-xs">{source.id}</span>
                    <span className="text-[var(--color-muted)]">
                      {t(countKey('sources.count', locale, source.count), {
                        count: source.count,
                      })}
                    </span>
                  </div>
                ))}
                {(repos?.length ?? 0) === 0 && (
                  <p className="text-sm text-[var(--color-muted)]">
                    {t('sources.noRepos')}
                  </p>
                )}
              </section>
              <section className="space-y-2">
                <h3 className="text-sm font-medium">
                  {t('sources.marketplaces')}
                </h3>
                {marketplaces?.map((source) => (
                  <div
                    key={source.id}
                    className="flex items-center justify-between text-sm"
                  >
                    <span>
                      {source.url ? new URL(source.url).hostname : source.id}
                    </span>
                    {source.url && (
                      <Button
                        variant="ghost"
                        onClick={() =>
                          void api.openExternal(source.url as string)
                        }
                      >
                        {t('sources.open')}
                      </Button>
                    )}
                  </div>
                ))}
                {(marketplaces?.length ?? 0) === 0 && (
                  <p className="text-sm text-[var(--color-muted)]">
                    {t('sources.noMarketplaces')}
                  </p>
                )}
              </section>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
