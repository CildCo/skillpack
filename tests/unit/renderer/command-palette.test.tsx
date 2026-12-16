// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandPalette } from '../../../src/renderer/src/components/CommandPalette';
import { clearRegistryStatus } from '../../../src/renderer/src/registry-store';
import { renderWithI18n } from './render';

beforeEach(() => {
  clearRegistryStatus();
});

function LocationProbe() {
  const location = useLocation();
  return (
    <div data-testid="location">
      {location.pathname}
      {location.search}
    </div>
  );
}

function mockApi(overrides: Record<string, unknown> = {}) {
  window.skillpack = {
    registryStatus: vi.fn().mockResolvedValue({
      configured: true,
      sourceUrl: 'https://example.test/index.json',
      fetchedAt: null,
      entryCount: 10,
      fromCache: true,
      lastCheckedAt: null,
      updateAvailable: false,
      remoteEntryCount: null,
    }),
    registryRefresh: vi.fn().mockResolvedValue({}),
    ...overrides,
  } as never;
}

function renderPalette(onClose = vi.fn(), onOpenSettings = vi.fn()) {
  renderWithI18n(
    <MemoryRouter>
      <CommandPalette open onClose={onClose} onOpenSettings={onOpenSettings} />
      <LocationProbe />
    </MemoryRouter>,
    'en',
  );
  return onClose;
}

describe('CommandPalette', () => {
  it('filters commands and closes on escape', async () => {
    mockApi();
    const onClose = renderPalette();
    await waitFor(() =>
      expect(
        screen.queryByText('Configure the store first'),
      ).not.toBeInTheDocument(),
    );
    fireEvent.change(screen.getByPlaceholderText('Search pages or actions'), {
      target: { value: 'Settings' },
    });
    expect(screen.getByText('Settings')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('sorts by fuzzy score', async () => {
    mockApi();
    renderPalette();
    fireEvent.change(screen.getByPlaceholderText('Search pages or actions'), {
      target: { value: 'installed' },
    });
    const options = screen.getAllByRole('option');
    expect(options[0]).toHaveTextContent('Installed');
  });

  it('executes the active command with Enter', async () => {
    mockApi();
    const onClose = renderPalette();
    fireEvent.change(screen.getByPlaceholderText('Search pages or actions'), {
      target: { value: 'add skill' },
    });
    fireEvent.keyDown(screen.getByPlaceholderText('Search pages or actions'), {
      key: 'Enter',
    });
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/skills/add'),
    );
    expect(onClose).toHaveBeenCalled();
  });

  it('moves the active option with arrow keys', async () => {
    mockApi();
    const onClose = renderPalette();
    const input = screen.getByPlaceholderText('Search pages or actions');
    fireEvent.change(input, { target: { value: 'a' } });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(screen.getByTestId('location')).not.toHaveTextContent(''),
    );
    expect(onClose).toHaveBeenCalled();
  });

  it('shows an empty state when nothing matches', async () => {
    mockApi();
    renderPalette();
    fireEvent.change(screen.getByPlaceholderText('Search pages or actions'), {
      target: { value: 'zzzz' },
    });
    expect(screen.getByText('No matching commands')).toBeInTheDocument();
  });

  it('disables refresh when the registry is not configured', async () => {
    const registryRefresh = vi.fn().mockResolvedValue({});
    mockApi({
      registryStatus: vi.fn().mockResolvedValue({
        configured: false,
        sourceUrl: null,
        fetchedAt: null,
        entryCount: 0,
        fromCache: false,
        lastCheckedAt: null,
        updateAvailable: false,
        remoteEntryCount: null,
      }),
      registryRefresh,
    });
    renderPalette();
    await screen.findByText('Configure the store first');
    fireEvent.change(screen.getByPlaceholderText('Search pages or actions'), {
      target: { value: 'refresh' },
    });
    const option = screen.getByRole('option', { name: /Refresh store/ });
    expect(option).toBeDisabled();
    fireEvent.click(option);
    expect(registryRefresh).not.toHaveBeenCalled();
  });

  it('navigates action commands with their query parameters', async () => {
    mockApi();
    renderPalette();
    fireEvent.change(screen.getByPlaceholderText('Search pages or actions'), {
      target: { value: 'directories' },
    });
    fireEvent.keyDown(screen.getByPlaceholderText('Search pages or actions'), {
      key: 'Enter',
    });
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(
        '/agents?scan=1',
      ),
    );
  });

  it('opens settings instead of navigating', async () => {
    mockApi();
    const onOpenSettings = vi.fn();
    const onClose = renderPalette(vi.fn(), onOpenSettings);
    fireEvent.change(screen.getByPlaceholderText('Search pages or actions'), {
      target: { value: 'settings' },
    });
    fireEvent.keyDown(screen.getByPlaceholderText('Search pages or actions'), {
      key: 'Enter',
    });
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/$/);
  });
});
