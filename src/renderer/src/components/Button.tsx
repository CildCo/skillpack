import type { ButtonHTMLAttributes } from 'react';

type Variant =
  | 'primary'
  | 'secondary'
  | 'soft'
  | 'ghost'
  | 'danger'
  | 'danger-outline';
type Size = 'md' | 'sm' | 'xs' | 'icon' | 'icon-sm';

export function Button({
  variant = 'secondary',
  size = 'md',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: Size;
}) {
  const variants: Record<Variant, string> = {
    primary:
      'bg-[var(--color-accent-solid)] text-[var(--color-on-accent)] shadow-[0_1px_2px_rgb(15_30_25/0.08)] hover:brightness-105 active:translate-y-px',
    secondary:
      'border border-[var(--color-border-strong)] bg-[var(--color-panel)] text-[var(--color-ink)] shadow-[0_1px_2px_rgb(15_30_25/0.04)] hover:bg-[var(--color-overlay)] active:translate-y-px',
    soft: 'bg-[var(--color-accent-soft)] text-[var(--color-accent-soft-ink)] hover:bg-[var(--color-accent-soft-hover)] active:translate-y-px',
    ghost:
      'text-[var(--color-muted)] hover:text-[var(--color-ink)] hover:bg-[var(--color-overlay)]',
    danger:
      'bg-[var(--color-danger)] text-[var(--color-on-danger)] shadow-[0_1px_2px_rgb(15_30_25/0.08)] hover:brightness-105 active:translate-y-px',
    'danger-outline':
      'border border-[var(--color-border-strong)] bg-[var(--color-panel)] text-[var(--color-danger)] shadow-[0_1px_2px_rgb(15_30_25/0.04)] hover:border-[var(--color-danger)] hover:bg-[var(--color-danger-soft)] active:translate-y-px',
  };
  const sizes: Record<Size, string> = {
    md: 'h-9 px-3 text-sm',
    sm: 'h-8 px-2.5 text-sm',
    xs: 'h-7 px-2 text-xs',
    icon: 'h-8 w-8 p-0 text-sm',
    'icon-sm': 'h-7 w-7 p-0 text-sm',
  };
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg font-medium transition active:duration-75 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] [&_svg]:shrink-0 ${variants[variant]} ${sizes[size]} ${className}`}
    />
  );
}
