import type { RegistryEntry } from '@shared/ipc';
import type { MessageKey } from '../i18n';
import { countKey, useI18n } from '../i18n';
import { licenseLabel, licenseNote } from '../i18n/license';
import { Badge } from './Badge';
import { Card } from './Card';

export function RegistryCard({
  entry,
  onOpen,
  onOpenSkills,
}: {
  entry: RegistryEntry;
  onOpen: (entry: RegistryEntry) => void;
  onOpenSkills: (entry: RegistryEntry) => void;
}) {
  const { locale, t } = useI18n();
  const skills = entry.skills ?? [];
  const components = entry.components ?? {
    commands: 0,
    agents: 0,
    hooks: 0,
  };
  const componentCount =
    components.commands + components.agents + components.hooks;
  const level = entry.content?.level;
  const license = licenseLabel(entry.license, t);
  const licenseNoteText = licenseNote(entry.license, t);
  return (
    <Card className="flex min-h-[132px] flex-col overflow-hidden border border-transparent transition duration-150 hover:-translate-y-0.5 hover:border-[var(--color-accent)]/40 hover:shadow-lg focus-within:ring-2 focus-within:ring-[var(--color-accent)]/50 active:translate-y-0 motion-reduce:transform-none">
      <button
        type="button"
        data-testid="registry-card"
        className="flex w-full flex-1 flex-col text-left focus-visible:outline-none"
        onClick={() => onOpen(entry)}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="truncate font-medium">{entry.name}</span>
          <div className="flex shrink-0 items-center gap-1">
            {level && level !== 'docs' && (
              <Badge tone="medium">
                {t(`content.level.${level}` as MessageKey)}
              </Badge>
            )}
            <span
              title={
                entry.tier === 'blocked'
                  ? undefined
                  : t(`tier.${entry.tier}.note` as MessageKey)
              }
            >
              <Badge tone={entry.tier === 'verified' ? 'low' : 'neutral'}>
                {t(`tier.${entry.tier}` as MessageKey)}
              </Badge>
            </span>
          </div>
        </div>
        <p className="mt-1 line-clamp-2 text-sm text-[var(--color-muted)]">
          {entry.description}
        </p>
        <p className="mt-auto truncate text-xs text-[var(--color-muted)]">
          {entry.source.repo} ·{' '}
          {skills.length === 0 && componentCount > 0
            ? t('components.summary', {
                commands: components.commands,
                agents: components.agents,
                hooks: components.hooks,
              })
            : t(countKey('card.skills', locale, skills.length), {
                count: skills.length,
              })}{' '}
          ·{' '}
          {t(countKey('card.stars', locale, entry.stars), {
            count: entry.stars,
          })}{' '}
          · <span title={licenseNoteText}>{license}</span>
        </p>
      </button>
      <div className="-mx-5 -mb-5 mt-3 border-t border-[var(--color-border)] px-5 py-2">
        {skills.length > 0 ? (
          <button
            type="button"
            className="text-xs text-[var(--color-accent)] hover:underline focus-visible:outline-none"
            onClick={() => onOpenSkills(entry)}
          >
            {t('card.viewSkills', { count: skills.length })}
          </button>
        ) : componentCount > 0 ? (
          <button
            type="button"
            className="text-xs text-[var(--color-accent)] hover:underline focus-visible:outline-none"
            onClick={() => onOpen(entry)}
          >
            {t('card.viewComponents', { count: componentCount })}
          </button>
        ) : (
          <span className="text-xs text-[var(--color-muted)]">
            {t('card.noSkills')}
          </span>
        )}
      </div>
    </Card>
  );
}
