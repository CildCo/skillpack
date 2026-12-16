// @vitest-environment jsdom
import type {
  AppLanguage,
  InstalledOverview,
  InstalledPackage,
  InstalledSkill,
} from '@shared/ipc';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Dashboard } from '../../../src/renderer/src/pages/Dashboard';
import { resetInstalledStore } from '../../../src/renderer/src/installed-store';
import { clearRegistryStatus } from '../../../src/renderer/src/registry-store';
import { renderWithI18n } from './render';

const target = (overrides: Record<string, unknown> = {}) => ({
  id: 'claude',
  name: 'Claude Code',
  skillsDir: '/h/.claude/skills',
  exists: true,
  writable: true,
  skillCount: 2,
  ...overrides,
});

const skill = (overrides: Record<string, unknown> = {}): InstalledSkill =>
  ({
    name: 'demo',
    sourcePath: '/src/demo',
    source: { kind: 'local', path: '/src/demo' },
    hash: 'abc',
    targets: ['claude'],
    installedAt: '2026-12-01T00:00:00.000Z',
    status: 'ok',
    ...overrides,
  }) as InstalledSkill;

const content = (review = 0) => ({
  level: 'docs' as const,
  capabilities: {
    scripts: 0,
    hooks: 0,
    network: false,
    subprocess: false,
    env: false,
    writes: false,
    credentialPaths: false,
  },
  findings: [],
  summary: { review, notice: 0, info: 0 },
  scannedAt: 'x',
  scannerVersion: 1,
});

const pkg = (overrides: Record<string, unknown> = {}): InstalledPackage => {
  const skills = (overrides.skills as InstalledSkill[] | undefined) ?? [
    skill(),
  ];
  return {
    id: 'pkg-one',
    name: 'Package One',
    source: {},
    skills,
    totalSkills: skills.length,
    targets: ['claude'],
    status: 'ok',
    installedAt: '2026-12-01T00:00:00.000Z',
    indexed: true,
    ...overrides,
  } as InstalledPackage;
};

const overview = (
  packages: InstalledPackage[] = [pkg()],
  localSkills: InstalledSkill[] = [],
): InstalledOverview => ({ packages, localSkills });

function mockApi({
  targets = [target()],
  packages = [pkg()],
  localSkills = [],
  registry = { configured: true, entryCount: 3, updateAvailable: false },
  listPackages = vi.fn().mockResolvedValue(overview(packages, localSkills)),
}: {
  targets?: unknown[];
  packages?: InstalledPackage[];
  localSkills?: InstalledSkill[];
  registry?: Record<string, unknown>;
  listPackages?: ReturnType<typeof vi.fn>;
} = {}) {
  window.skillpack = {
    detect: vi.fn().mockResolvedValue(targets),
    listPackages,
    registryStatus: vi.fn().mockResolvedValue(registry),
    registryRefresh: vi.fn().mockResolvedValue({}),
    doctor: vi.fn().mockResolvedValue([]),
  } as never;
  return { listPackages };
}

function renderDashboard(locale: AppLanguage = 'en') {
  return renderWithI18n(
    <MemoryRouter>
      <Dashboard />
    </MemoryRouter>,
    locale,
  );
}

describe('Dashboard', () => {
  beforeEach(() => {
    localStorage.clear();
    resetInstalledStore();
    clearRegistryStatus();
  });

  it('renders detected agents and package summary', async () => {
    mockApi({
      targets: [target({ skillCount: 5 })],
      packages: [
        pkg({
          id: 'pkg-one',
          name: 'Package One',
          skills: [skill({ name: 'a' }), skill({ name: 'b' })],
        }),
      ],
      localSkills: [skill({ name: 'local-one' })],
    });
    renderDashboard('zh-CN');
    expect(await screen.findByText('Claude Code')).toBeInTheDocument();
    expect(screen.getByText('5 个 skill')).toBeInTheDocument();
    expect(screen.getByText('已安装包')).toBeInTheDocument();
    expect(screen.getByText('共 3 个技能 · 1 个本地技能')).toBeInTheDocument();
  });

  it('renders the dashboard heading in English', async () => {
    mockApi({ targets: [], packages: [], localSkills: [] });
    renderDashboard();
    expect(
      await screen.findByRole('heading', { name: 'Overview' }),
    ).toBeInTheDocument();
  });

  it('offers start actions with deep links', async () => {
    mockApi({ packages: [], localSkills: [] });
    renderDashboard();
    await screen.findByText('Start');
    expect(screen.getByRole('link', { name: 'Add skill' })).toHaveAttribute(
      'href',
      '/skills/add',
    );
    expect(
      screen.getByRole('link', { name: 'Discover skills' }),
    ).toHaveAttribute('href', '/discover');
    expect(
      screen.getByRole('link', { name: 'Find Agent directories' }),
    ).toHaveAttribute('href', '/agents?scan=1');
    expect(screen.getByRole('link', { name: 'Check all' })).toHaveAttribute(
      'href',
      '/audit?all=1',
    );
    expect(screen.getByRole('button', { name: 'Refresh store' })).toBeEnabled();
  });

  it('shows the setup checklist until dismissed', async () => {
    mockApi({
      targets: [],
      packages: [],
      localSkills: [],
      registry: { configured: false, entryCount: 0, updateAvailable: false },
    });
    renderDashboard();
    await screen.findByText('Setup checklist');
    expect(
      screen.getByText('Detect a writable Agent directory'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss checklist' }));
    expect(screen.queryByText('Setup checklist')).not.toBeInTheDocument();
    expect(localStorage.getItem('skillpack.dashboard.checklistDismissed')).toBe(
      '1',
    );
  });

  it('lists attention items with package-level links', async () => {
    mockApi({
      packages: [
        pkg({
          id: 'pkg-a',
          name: 'a',
          status: 'drift',
          skills: [skill({ name: 'a', status: 'drift', content: content(1) })],
        }),
        pkg({
          id: 'pkg-b',
          name: 'b',
          skills: [skill({ name: 'b', status: 'ok', content: content(1) })],
        }),
      ],
      registry: { configured: true, entryCount: 3, updateAvailable: true },
    });
    renderDashboard();
    await screen.findByText('Needs attention');
    expect(
      screen.getByRole('link', { name: '1 package or skill needs sync' }),
    ).toHaveAttribute('href', '/skills?status=drift');
    expect(
      screen.getByRole('link', {
        name: '2 packages or skills with check results',
      }),
    ).toHaveAttribute('href', '/audit?attention=review');
    expect(
      screen.getByRole('link', { name: 'A new store index is available' }),
    ).toHaveAttribute('href', '/discover');
  });

  it('links packages with available updates to the Installed filter', async () => {
    mockApi({
      packages: [
        pkg({ id: 'pkg-u', name: 'updatable', updateAvailable: true }),
      ],
    });
    renderDashboard();
    await screen.findByText('Needs attention');
    expect(
      screen.getByRole('link', { name: '1 package has an update' }),
    ).toHaveAttribute('href', '/skills?status=updates');
  });

  it('shows the five most recently installed packages and local skills', async () => {
    mockApi({
      packages: Array.from({ length: 6 }, (_, index) =>
        pkg({
          id: `pkg-${index}`,
          name: `p${index}`,
          installedAt: `2026-12-0${index + 1}T00:00:00.000Z`,
        }),
      ),
      localSkills: [],
    });
    renderDashboard();
    await screen.findByText('Recently installed');
    expect(screen.getByText('p5')).toBeInTheDocument();
    expect(screen.queryByText('p0')).not.toBeInTheDocument();
  });

  it('lists a multi-skill package once and local skills separately', async () => {
    mockApi({
      targets: [],
      packages: [
        pkg({
          id: 'pkg-one',
          name: 'Bundle',
          skills: [skill({ name: 'a' }), skill({ name: 'b' })],
          installedAt: '2026-12-05T00:00:00.000Z',
        }),
      ],
      localSkills: [
        skill({ name: 'local-demo', installedAt: '2026-12-04T00:00:00.000Z' }),
      ],
    });
    renderDashboard();
    await screen.findByText('Recently installed');
    expect(screen.getByText('Bundle')).toBeInTheDocument();
    expect(screen.getByText('2 skills')).toBeInTheDocument();
    expect(screen.getByText('local-demo')).toBeInTheDocument();
    expect(screen.getByText('Local skill')).toBeInTheDocument();
    expect(screen.queryByText('a')).not.toBeInTheDocument();
    expect(screen.queryByText('b')).not.toBeInTheDocument();
  });

  it('shows an error with retry, and retries the load', async () => {
    const listPackages = vi
      .fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue(overview([], [skill({ name: 'demo' })]));
    mockApi({ listPackages });
    renderDashboard();
    expect(
      await screen.findByText(/Could not load the overview/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(listPackages).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('demo')).toBeInTheDocument();
  });

  it('counts only package check results, and labels unchecked packages', async () => {
    mockApi({
      packages: [
        pkg({
          id: 'pkg-risky',
          name: 'Risky bundle',
          skills: [
            skill({ name: 'risky-1', content: content(1) }),
            skill({ name: 'risky-2', content: content(1) }),
            skill({ name: 'never-checked' }),
          ],
        }),
      ],
    });
    renderDashboard();
    const label = await screen.findByText('Check results');
    const card = label.parentElement;
    expect(card?.textContent).toContain('1');
    expect(card?.textContent).toContain('1 not checked');
  });
});
