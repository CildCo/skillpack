// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppErrorBoundary } from '../../../src/renderer/src/components/AppErrorBoundary';
import { I18nProvider } from '../../../src/renderer/src/i18n';

function Boom(): never {
  throw new Error('boom');
}

describe('AppErrorBoundary', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows a fallback instead of a blank page and logs the error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const logRenderer = vi.fn().mockResolvedValue(undefined);
    window.skillpack = { logRenderer, copyText: vi.fn() } as never;

    render(
      <I18nProvider initialLocale="en">
        <AppErrorBoundary>
          <Boom />
        </AppErrorBoundary>
      </I18nProvider>,
    );

    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
    expect(screen.getByText('boom')).toBeInTheDocument();
    await waitFor(() =>
      expect(logRenderer).toHaveBeenCalledWith(
        expect.objectContaining({
          level: 'error',
          event: 'render.error',
          data: expect.objectContaining({ message: 'boom' }),
        }),
      ),
    );
  });
});
