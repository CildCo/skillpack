// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RecentActivity } from '../../../src/renderer/src/components/RecentActivity';
import { renderWithI18n } from './render';

function mockActivity(rows: unknown[]) {
  window.skillpack = {
    recentActivity: vi.fn().mockResolvedValue(rows),
  } as never;
}

describe('RecentActivity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders friendly summaries, highlights errors, and filters route noise', async () => {
    const recentActivity = vi.fn().mockResolvedValue([
      {
        time: '2026-12-17T00:00:03Z',
        level: 'error',
        event: 'ipc.error',
        actionId: 'abc12345',
        data: {
          channel: 'registry:install',
          code: 'CONTENT_BLOCKED',
          error: {
            name: 'Error',
            message: 'content check blocked the installation',
          },
        },
      },
      {
        time: '2026-12-17T00:00:02.5Z',
        level: 'warn',
        event: 'agents.probe.issue',
        data: {
          agentId: 'claude',
          errorKind: 'timeout',
          error: 'version check timed out',
        },
      },
      {
        time: '2026-12-17T00:00:02Z',
        level: 'info',
        event: 'registry.refresh',
        actionId: 'def67890',
        data: { entries: 3 },
      },
      {
        time: '2026-12-17T00:00:01Z',
        level: 'info',
        event: 'renderer.route.change',
        data: { path: '/discover' },
      },
    ]);
    window.skillpack = { recentActivity } as never;
    renderWithI18n(<RecentActivity />, 'en');
    expect(await screen.findByText(/Registry refresh/)).toBeInTheDocument();
    expect(screen.getByText(/3 entries/)).toBeInTheDocument();
    expect(
      screen.getByText(
        'Agent issue on claude: timeout version check timed out',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/content check blocked the installation/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/renderer.route.change/)).not.toBeInTheDocument();
    expect(screen.getByText(/CONTENT_BLOCKED/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(recentActivity).toHaveBeenCalledTimes(2));
  });

  it('shows the error reason for failed content checks', async () => {
    mockActivity([
      {
        time: '2026-12-17T00:00:04Z',
        level: 'warn',
        event: 'content.checked',
        actionId: 'feed1234',
        data: {
          name: 'local-risky',
          review: 0,
          notice: 0,
          error: { name: 'Error', message: 'permission denied' },
        },
      },
    ]);
    renderWithI18n(<RecentActivity />, 'en');
    expect(
      await screen.findByText(
        'Content check failed: local-risky (permission denied)',
      ),
    ).toBeInTheDocument();
  });

  it('shows empty and error states', async () => {
    mockActivity([]);
    const { unmount } = renderWithI18n(<RecentActivity />, 'en');
    expect(await screen.findByText(/No recent activity/)).toBeInTheDocument();
    unmount();
    window.skillpack = {
      recentActivity: vi.fn().mockRejectedValue(new Error('boom')),
    } as never;
    renderWithI18n(<RecentActivity />, 'en');
    expect(
      await screen.findByText(/could not be loaded|boom/i),
    ).toBeInTheDocument();
  });
});
