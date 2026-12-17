// @vitest-environment jsdom
import type { InstalledOverview, InstalledSkill } from '@shared/ipc';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../../../src/renderer/src/components/AppShell';
import { reloadFavorites } from '../../../src/renderer/src/favorites-store';
import { resetInstalledStore } from '../../../src/renderer/src/installed-store';
import { Favorites } from '../../../src/renderer/src/pages/Favorites';
import { Skills } from '../../../src/renderer/src/pages/Skills';
import { renderWithI18n } from './render';

function skill(
  name: string,
  description = `${name} description`,
): InstalledSkill {
  return {
    name,
    sourcePath: `/src/${name}`,
    source: { kind: 'local', path: `/src/${name}` },
    hash: 'h',
    targets: ['claude'],
    installedAt: '2026-12-01T00:00:00.000Z',
    status: 'ok',
    description,
  } as InstalledSkill;
}

function overview(): InstalledOverview {
  return {
    packages: [
      {
        id: 'pkg-one',
        name: 'Package One',
        source: {},
        skills: [
          skill('alpha', 'Alpha description'),
          skill('beta', 'Beta description'),
        ],
        totalSkills: 2,
        targets: ['claude'],
        status: 'ok',
        installedAt: '2026-12-01T00:00:00.000Z',
        indexed: true,
      },
    ],
    localSkills: [skill('local-one', 'Local description')],
  };
}

function mockApi({
  favorites = [] as Array<{
    skillName: string;
    note?: string;
    addedAt?: string;
  }>,
  installed = overview(),
} = {}) {
  const api = {
    listPackages: vi.fn().mockResolvedValue(installed),
    detect: vi.fn().mockResolvedValue([
      {
        id: 'claude',
        name: 'Claude Code',
        skillsDir: '/h/.claude/skills',
        exists: true,
        writable: true,
        skillCount: 3,
      },
    ]),
    getFavorites: vi.fn().mockResolvedValue(favorites),
    setFavorites: vi.fn().mockImplementation(async ({ items }) => items),
    copyText: vi.fn().mockResolvedValue(undefined),
    registryTranslations: vi
      .fn()
      .mockResolvedValue({ entries: {}, skills: {} }),
  };
  window.skillpack = api as never;
  return api;
}

function renderFavorites(locale: 'en' | 'zh-CN' = 'en') {
  return renderWithI18n(
    <MemoryRouter initialEntries={['/favorites']}>
      <Routes>
        <Route path="/favorites" element={<Favorites />} />
        <Route path="/skills" element={<div>installed page</div>} />
      </Routes>
    </MemoryRouter>,
    locale,
  );
}

describe('Favorites page', () => {
  beforeEach(() => {
    localStorage.clear();
    resetInstalledStore();
  });

  it('shows a sidebar navigation entry with count instead of skill rows', async () => {
    mockApi({ favorites: [{ skillName: 'alpha' }, { skillName: 'beta' }] });
    await reloadFavorites();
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
    const link = screen.getByRole('link', { name: 'Favorites' });
    expect(link).toHaveAttribute('href', '/favorites');
    expect(link.textContent).toContain('2');
    expect(
      screen.queryByRole('button', { name: 'Copy favorite alpha: /alpha' }),
    ).not.toBeInTheDocument();
  });

  it('shows cards with note, description, targets and copies command', async () => {
    const api = mockApi({
      favorites: [
        { skillName: 'alpha', note: 'Use for pages' },
        { skillName: 'beta' },
      ],
    });
    await reloadFavorites();
    renderFavorites();
    expect(await screen.findByText('alpha')).toBeInTheDocument();
    expect(screen.getByText('Use for pages')).toBeInTheDocument();
    expect(screen.getByText('Beta description')).toBeInTheDocument();
    expect(screen.getByText('Alpha description')).toBeInTheDocument();
    expect(screen.getAllByText('Claude Code').length).toBeGreaterThan(0);
    fireEvent.click(
      screen.getByRole('button', { name: 'Copy favorite alpha: /alpha' }),
    );
    await waitFor(() =>
      expect(api.copyText).toHaveBeenCalledWith({ text: '/alpha' }),
    );
  });

  it('edits a note and removes a favorite from the page', async () => {
    const api = mockApi({
      favorites: [
        { skillName: 'alpha', note: 'Old note' },
        { skillName: 'beta' },
      ],
    });
    await reloadFavorites();
    renderFavorites();
    await screen.findByText('Old note');
    fireEvent.click(
      screen.getByRole('button', { name: 'Edit note for alpha' }),
    );
    const dialog = await screen.findByRole('dialog');
    const textarea = within(dialog).getByLabelText('Note for alpha');
    fireEvent.change(textarea, { target: { value: 'New note' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save note' }));
    await waitFor(() => expect(api.setFavorites).toHaveBeenCalled());
    expect(await screen.findByText('New note')).toBeInTheDocument();
    await waitFor(() =>
      expect(api.setFavorites).toHaveBeenCalledWith({
        items: [
          {
            skillName: 'alpha',
            note: 'New note',
            addedAt: expect.any(String),
          },
          { skillName: 'beta', addedAt: expect.any(String) },
        ],
      }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove beta from favorites' }),
    );
    await waitFor(() =>
      expect(api.setFavorites).toHaveBeenLastCalledWith({
        items: [
          {
            skillName: 'alpha',
            note: 'New note',
            addedAt: expect.any(String),
          },
        ],
      }),
    );
    expect(
      screen.queryByRole('button', { name: 'Copy favorite beta: /beta' }),
    ).not.toBeInTheDocument();
  });

  it('filters favorites and shows empty states', async () => {
    mockApi({ favorites: [{ skillName: 'alpha' }, { skillName: 'beta' }] });
    await reloadFavorites();
    renderFavorites();
    await screen.findByText('alpha');
    expect(screen.getByText('2 favorites')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Search favorites'), {
      target: { value: 'beta' },
    });
    expect(screen.queryByText('alpha')).not.toBeInTheDocument();
    expect(screen.getByText('beta')).toBeInTheDocument();
    expect(screen.getByText('1 favorite')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Search favorites'), {
      target: { value: 'nothing' },
    });
    expect(screen.getByText('No matching favorites')).toBeInTheDocument();
    expect(screen.getByText('0 favorites')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Clear search' })[0]);
    expect(await screen.findByText('alpha')).toBeInTheDocument();
  });

  it('shows the empty state and missing notice', async () => {
    mockApi({ favorites: [{ skillName: 'ghost', note: 'Ghost note' }] });
    await reloadFavorites();
    renderFavorites();
    expect(
      await screen.findByText('1 favorite skill is not installed right now.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('No installed favorite skills'),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Manage favorites' })[0],
    );
    const dialog = await screen.findByRole('dialog');
    expect(
      await within(dialog).findByText('Unavailable favorites'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('ghost')).toBeInTheDocument();
  });

  it('manages favorites, notes, order and unavailable skills from the page', async () => {
    const api = mockApi({
      favorites: [
        { skillName: 'alpha', note: 'Alpha note' },
        { skillName: 'beta', note: '' },
        { skillName: 'ghost', note: 'Missing note' },
      ],
    });
    await reloadFavorites();
    renderFavorites();
    await screen.findByText('alpha');
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Manage favorites' })[0],
    );
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('button', { name: 'Move beta up' });

    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Move beta up' }),
    );
    await waitFor(() =>
      expect(api.setFavorites).toHaveBeenLastCalledWith({
        items: [
          { skillName: 'beta', addedAt: expect.any(String) },
          {
            skillName: 'alpha',
            note: 'Alpha note',
            addedAt: expect.any(String),
          },
          {
            skillName: 'ghost',
            note: 'Missing note',
            addedAt: expect.any(String),
          },
        ],
      }),
    );

    fireEvent.click(
      within(dialog).getByRole('button', {
        name: 'Remove ghost from favorites',
      }),
    );
    await waitFor(() =>
      expect(api.setFavorites).toHaveBeenLastCalledWith({
        items: [
          { skillName: 'beta', addedAt: expect.any(String) },
          {
            skillName: 'alpha',
            note: 'Alpha note',
            addedAt: expect.any(String),
          },
        ],
      }),
    );
    expect(within(dialog).queryByText('ghost')).not.toBeInTheDocument();
  });

  it('adds and removes favorites from the Installed page', async () => {
    const api = mockApi();
    await reloadFavorites();
    renderWithI18n(
      <MemoryRouter initialEntries={['/skills']}>
        <Skills />
      </MemoryRouter>,
      'en',
    );
    expect(await screen.findByText('Package One')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Expand Package One' }));
    expect(await screen.findByText('alpha')).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Add alpha to favorites' }),
    );
    await waitFor(() =>
      expect(api.setFavorites).toHaveBeenCalledWith({
        items: [{ skillName: 'alpha', addedAt: expect.any(String) }],
      }),
    );
    expect(
      await screen.findByRole('button', {
        name: 'Remove alpha from favorites',
      }),
    ).toBeInTheDocument();
  });

  it('throttles window focus reloads within five seconds', async () => {
    let now = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      const api = mockApi({ favorites: [{ skillName: 'alpha' }] });
      await reloadFavorites();
      renderFavorites();
      await screen.findByText('alpha');
      const initialCalls = api.listPackages.mock.calls.length;
      window.dispatchEvent(new Event('focus'));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(api.listPackages.mock.calls.length).toBe(initialCalls);
      now += 6_000;
      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('focus'));
      await waitFor(() =>
        expect(api.listPackages.mock.calls.length).toBe(initialCalls + 1),
      );
    } finally {
      nowSpy.mockRestore();
    }
  });
});
