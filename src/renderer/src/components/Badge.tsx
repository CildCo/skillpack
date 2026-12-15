import type { ReactNode } from 'react';

export function Badge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'high' | 'medium' | 'low';
}) {
  const tones = {
    neutral: 'bg-[var(--color-overlay)] text-[var(--color-muted)]',
    high: 'bg-[var(--color-danger-soft)] text-[var(--color-danger-soft-ink)]',
    medium:
      'bg-[var(--color-warning-soft)] text-[var(--color-warning-soft-ink)]',
    low: 'bg-[var(--color-success-soft)] text-[var(--color-success-soft-ink)]',
  };
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${tones[tone]}`}
    >
      {children}
    </span>
  );
}
