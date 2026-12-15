import type { ComponentProps } from 'react';
import { Button } from './Button';

export function AsyncButton({
  busy = false,
  disabled,
  children,
  ...props
}: ComponentProps<typeof Button> & {
  busy?: boolean;
}) {
  return (
    <Button
      {...props}
      disabled={disabled || busy}
      aria-busy={busy ? 'true' : undefined}
    >
      {busy && (
        <span
          aria-hidden="true"
          className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      )}
      {children}
    </Button>
  );
}
