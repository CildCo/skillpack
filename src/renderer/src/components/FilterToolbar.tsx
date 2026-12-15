import type { ReactNode } from 'react';

export function FilterToolbar({
  children,
  actions,
  selection,
}: {
  children: ReactNode;
  actions?: ReactNode;
  selection?: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          {children}
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        )}
      </div>
      {selection && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-overlay)] px-3 py-2 text-sm">
          {selection}
        </div>
      )}
    </div>
  );
}
