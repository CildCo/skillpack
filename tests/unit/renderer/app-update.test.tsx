// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AppUpdateBanner } from '../../../src/renderer/src/components/AppUpdateBanner';
import { AppUpdateSettings } from '../../../src/renderer/src/components/AppUpdateSettings';
import { renderWithI18n } from './render';

describe('app update UI', () => {
  it('shows a startup update banner and installs after confirmation', async () => {
    const appUpdateCheck = vi.fn().mockResolvedValue({
      currentVersion: '0.4.1',
      available: true,
      version: '0.5.0',
      notes: 'Update notes',
      date: '2026-12-18T00:00:00Z',
    });
    const appUpdateInstall = vi.fn().mockResolvedValue(undefined);
    window.skillpack = { appUpdateCheck, appUpdateInstall } as never;
    renderWithI18n(<AppUpdateBanner />, 'en');
    expect(
      await screen.findByText(
        'Update available: v0.5.0',
        {},
        { timeout: 4000 },
      ),
    ).toBeInTheDocument();
    expect(appUpdateCheck).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Install update' }));
    expect(await screen.findByText('Install update?')).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Install and restart' }),
    );
    await waitFor(() => expect(appUpdateInstall).toHaveBeenCalledTimes(1));
  });

  it('checks for updates and installs from Settings About', async () => {
    const appUpdateCheck = vi
      .fn()
      .mockResolvedValueOnce({ currentVersion: '0.4.1', available: false })
      .mockResolvedValueOnce({
        currentVersion: '0.4.1',
        available: true,
        version: '0.5.0',
      });
    const appUpdateInstall = vi.fn().mockResolvedValue(undefined);
    window.skillpack = { appUpdateCheck, appUpdateInstall } as never;
    renderWithI18n(<AppUpdateSettings />, 'en');
    fireEvent.click(screen.getByRole('button', { name: 'Check for updates' }));
    expect(
      await screen.findByText('You are using the latest version.'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Check for updates' }));
    expect(
      await screen.findByText('Version 0.5.0 is available.'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Install update' }));
    expect(await screen.findByText('Install update?')).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Install and restart' }),
    );
    await waitFor(() => expect(appUpdateInstall).toHaveBeenCalledTimes(1));
  });
});
