// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { InstallFailureDialog } from '../../../src/renderer/src/components/InstallFailureDialog';
import { renderWithI18n } from './render';

describe('InstallFailureDialog', () => {
  it('shows the network reason and retry action', () => {
    renderWithI18n(
      <InstallFailureDialog
        failure={{
          code: 'network',
          skillName: 'demo',
          sourceUrl: 'https://github.com/a/b/tree/c/d',
        }}
        onRetry={vi.fn()}
        onClose={vi.fn()}
      />,
      'en',
    );
    expect(screen.getByText(/cannot reach/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Copy address' }),
    ).toBeInTheDocument();
  });

  it('copies the pinned source address', async () => {
    const copyText = vi.fn().mockResolvedValue(undefined);
    window.skillpack = { copyText } as never;
    renderWithI18n(
      <InstallFailureDialog
        failure={{
          code: 'missing-source',
          skillName: 'demo',
          sourceUrl: 'https://github.com/a/b/tree/c/d',
        }}
        onRetry={vi.fn()}
        onClose={vi.fn()}
      />,
      'en',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Copy address' }));
    expect(copyText).toHaveBeenCalledWith({
      text: 'https://github.com/a/b/tree/c/d',
    });
  });
});
