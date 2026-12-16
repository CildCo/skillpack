import * as Dialog from '@radix-ui/react-dialog';
import { scoreText } from '@shared/fuzzy';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { api } from '../api';
import { useI18n } from '../i18n';
import { invalidateInstalledData } from '../installed-store';
import {
  clearRegistryIndex,
  clearRegistryStatus,
  loadRegistryStatus,
} from '../registry-store';
import { clearRegistryTranslations } from '../translation-store';

interface Command {
  id: string;
  label: string;
  run: () => void | Promise<void>;
  disabled?: string;
}

export function CommandPalette({
  open,
  onClose,
  onOpenSettings,
}: {
  open: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
}) {
  const navigate = useNavigate();
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [registryConfigured, setRegistryConfigured] = useState<boolean | null>(
    null,
  );

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    void loadRegistryStatus()
      .then((status) =>
        setRegistryConfigured(
          (status as { configured?: boolean } | null)?.configured ?? null,
        ),
      )
      .catch(() => setRegistryConfigured(null));
  }, [open]);

  const commands = useMemo<Command[]>(() => {
    const go = (path: string) => () => navigate(path);
    return [
      { id: 'nav-dashboard', label: t('nav.dashboard'), run: go('/') },
      { id: 'nav-discover', label: t('nav.discover'), run: go('/discover') },
      { id: 'nav-skills', label: t('nav.skills'), run: go('/skills') },
      { id: 'nav-favorites', label: t('nav.favorites'), run: go('/favorites') },
      { id: 'nav-agents', label: t('nav.agents'), run: go('/agents') },
      { id: 'nav-audit', label: t('nav.audit'), run: go('/audit') },
      { id: 'nav-settings', label: t('nav.settings'), run: onOpenSettings },
      {
        id: 'action-add',
        label: t('command.addSkill'),
        run: go('/skills/add'),
      },
      {
        id: 'action-directories',
        label: t('command.findDirectories'),
        run: go('/agents?scan=1'),
      },
      {
        id: 'action-audit-all',
        label: t('command.auditAll'),
        run: go('/audit?all=1'),
      },
      {
        id: 'action-refresh',
        label: t('command.refreshStore'),
        run: async () => {
          try {
            await api.registryRefresh();
            clearRegistryIndex();
            clearRegistryStatus();
            clearRegistryTranslations();
            invalidateInstalledData();
            toast.success(t('command.refreshDone'));
          } catch (error) {
            toast.error((error as Error).message);
          }
        },
        disabled:
          registryConfigured === false
            ? t('command.registryNotConfigured')
            : undefined,
      },
    ];
  }, [navigate, onOpenSettings, t, registryConfigured]);

  const filtered = useMemo(() => {
    const needle = query.trim();
    return commands
      .map((command) => ({
        command,
        score: scoreText(needle, command.label),
      }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((item) => item.command);
  }, [commands, query]);

  const execute = (command: Command | undefined) => {
    if (!command || command.disabled) return;
    void command.run();
    onClose();
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]" />
        <Dialog.Content className="fixed left-1/2 top-24 z-50 w-full max-w-lg -translate-x-1/2 rounded-[var(--radius-card)] bg-[var(--color-panel)] p-3 shadow-[var(--shadow-card)]">
          <Dialog.Title className="sr-only">{t('command.title')}</Dialog.Title>
          <Dialog.Description className="sr-only">
            {t('command.search')}
          </Dialog.Description>
          <input
            aria-label={t('command.search')}
            aria-activedescendant={
              filtered[active] ? `command-${filtered[active].id}` : undefined
            }
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => {
              if (filtered.length === 0) return;
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setActive((current) =>
                  Math.min(current + 1, filtered.length - 1),
                );
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setActive((current) => Math.max(current - 1, 0));
              } else if (event.key === 'Enter') {
                event.preventDefault();
                execute(filtered[active]);
              }
            }}
            placeholder={t('command.search')}
            className="h-10 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] px-3 text-sm"
          />
          <div
            role="listbox"
            className="mt-2 max-h-80 space-y-1 overflow-y-auto"
          >
            {filtered.length === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-[var(--color-muted)]">
                {t('command.noResults')}
              </p>
            ) : (
              filtered.map((command, index) => (
                <button
                  type="button"
                  role="option"
                  id={`command-${command.id}`}
                  aria-selected={index === active}
                  key={command.id}
                  disabled={Boolean(command.disabled)}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => execute(command)}
                  className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm ${
                    index === active
                      ? 'bg-[var(--color-overlay)] font-medium'
                      : ''
                  } disabled:cursor-not-allowed disabled:opacity-50`}
                >
                  <span>{command.label}</span>
                  {command.disabled && (
                    <span className="text-xs text-[var(--color-muted)]">
                      {command.disabled}
                    </span>
                  )}
                </button>
              ))
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
