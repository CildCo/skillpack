// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../../../src/renderer/src/components/AppShell';
import { renderWithI18n } from './render';

describe('AppShell', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('shows navigation and the active page', () => {
    renderWithI18n(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route element={<AppShell onOpenSettings={() => undefined} />}>
            <Route index element={<div>dashboard page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
      'en',
    );
    expect(screen.getByText('skillpack')).toBeInTheDocument();
    expect(screen.getByText('Installed')).toBeInTheDocument();
    expect(screen.getByText('dashboard page')).toBeInTheDocument();
  });

  it('shows the Discover navigation item', () => {
    renderWithI18n(
      <MemoryRouter initialEntries={['/discover']}>
        <Routes>
          <Route element={<AppShell onOpenSettings={() => undefined} />}>
            <Route path="discover" element={<div>discover page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
      'en',
    );
    expect(screen.getByRole('link', { name: 'Discover' })).toBeInTheDocument();
  });

  it('collapses the sidebar and persists the state', () => {
    renderWithI18n(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route element={<AppShell onOpenSettings={() => undefined} />}>
            <Route index element={<div>dashboard page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
      'en',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(localStorage.getItem('skillpack.sidebarCollapsed')).toBe('1');
    expect(
      screen.getByRole('button', { name: 'Expand sidebar' }),
    ).toHaveAttribute('aria-pressed', 'true');
    const link = screen.getByRole('link', { name: 'Installed' });
    expect(link).toHaveAttribute('title', 'Installed');
  });

  it('starts collapsed when the preference is set', () => {
    localStorage.setItem('skillpack.sidebarCollapsed', '1');
    renderWithI18n(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route element={<AppShell onOpenSettings={() => undefined} />}>
            <Route index element={<div>dashboard page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
      'en',
    );
    expect(
      screen.getByRole('button', { name: 'Expand sidebar' }),
    ).toBeInTheDocument();
  });

  it('opens settings from the sidebar footer', () => {
    const onOpenSettings = vi.fn();
    renderWithI18n(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route element={<AppShell onOpenSettings={onOpenSettings} />}>
            <Route index element={<div>dashboard page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
      'en',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });
});
