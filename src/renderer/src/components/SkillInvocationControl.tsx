import { type InvocationKind, invocationOptions } from '@shared/invocation';
import { Check, Copy } from 'lucide-react';
import { type MessageKey, useI18n } from '../i18n';

const KIND_KEYS: Record<InvocationKind, MessageKey> = {
  slash: 'skills.invocationKind.slash',
  mention: 'skills.invocationKind.mention',
  prompt: 'skills.invocationKind.prompt',
  name: 'skills.invocationKind.name',
};

export function SkillInvocationControl({
  skillName,
  targetIds,
  targetName,
  copied,
  onCopy,
}: {
  skillName: string;
  targetIds: string[];
  targetName: (targetId: string) => string;
  copied: string | null;
  onCopy: (command: string) => void | Promise<void>;
}) {
  const { locale, t } = useI18n();
  const options = invocationOptions(targetIds, skillName, locale);
  const primary = options[0] ?? {
    command: skillName,
    kind: 'name' as const,
    targetIds: [],
  };
  const others = options.slice(1);

  return (
    <div className="flex h-7 items-center justify-end gap-1.5 whitespace-nowrap">
      <code
        className="inline-flex h-7 max-w-[180px] min-w-0 items-center rounded-md bg-[var(--color-overlay)] px-2 font-mono text-xs"
        title={t(KIND_KEYS[primary.kind])}
      >
        <span className="truncate">{primary.command}</span>
      </code>
      <span
        className="flex h-7 w-7 shrink-0 items-center justify-center"
        aria-hidden="true"
      >
        {copied === primary.command ? (
          <Check size={15} className="text-[var(--color-success)]" />
        ) : (
          <Copy size={15} className="text-[var(--color-muted)]" />
        )}
      </span>
      {primary.kind !== 'slash' && (
        <span className="inline-flex h-7 items-center text-[11px] text-[var(--color-muted)]">
          {t(KIND_KEYS[primary.kind])}
        </span>
      )}
      {others.length > 0 && (
        <details
          className="relative flex h-7 items-center"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <summary className="inline-flex h-7 cursor-pointer list-none items-center rounded-md px-1.5 text-xs text-[var(--color-muted)] hover:bg-[var(--color-overlay)] [&::-webkit-details-marker]:hidden">
            {t('skills.otherAgents')} ▾
          </summary>
          <div className="absolute right-0 top-full z-30 mt-1 w-72 rounded-lg border border-[var(--color-border)] bg-[var(--color-panel)] p-1 shadow-[var(--shadow-card)]">
            {others.map((option) => {
              const targets = option.targetIds.map(targetName).join(', ');
              return (
                <button
                  key={option.command}
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    const details = event.currentTarget.closest('details');
                    if (details) (details as HTMLDetailsElement).open = false;
                    void onCopy(option.command);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-[var(--color-overlay)]"
                >
                  <span className="min-w-0 truncate">
                    {targets || skillName}
                  </span>
                  <code className="shrink-0 font-mono">{option.command}</code>
                </button>
              );
            })}
          </div>
        </details>
      )}
    </div>
  );
}
