// @vitest-environment jsdom
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RegistryEntry } from '../../../src/core/types.js';
import { resetInstalledStore } from '../../../src/renderer/src/installed-store';
import { PackagePage } from '../../../src/renderer/src/pages/PackagePage';
import { clearRegistryIndex } from '../../../src/renderer/src/registry-store';
import { onOpenSettingsRequest } from '../../../src/renderer/src/settings-events';
import { clearRegistryTranslations } from '../../../src/renderer/src/translation-store';
import { renderWithI18n } from './render';

const contentSummary = {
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
  summary: { review: 0, notice: 0, info: 0 },
};
const contentProfile = {
  ...contentSummary,
  findings: [],
  scannedAt: 'x',
  scannerVersion: 1,
};

beforeEach(() => {
  clearRegistryIndex();
  clearRegistryTranslations();
  resetInstalledStore();
});

const entry = {
  id: 'demo-package',
  name: 'demo-package',
  description: 'A demo package',
  source: {
    repo: 'o/r',
    path: '',
    ref: 'main',
    commit: 'a'.repeat(40),
    url: 'https://github.com/o/r',
    archiveUrl: '',
  },
  license: 'MIT',
  stars: 10,
  lastCommit: '2026-12-10T00:00:00Z',
  categories: [],
  compatibility: { claude: { support: 'native', tested: true } },
  content: contentProfile,
  hash: 'b'.repeat(64),
  readmeExcerpt: '',
  tier: 'verified',
  kind: 'package',
  hosts: ['claude'],
  files: [],
  components: { commands: 1, agents: 1, hooks: 1 },
  skills: [
    {
      id: 'alpha',
      name: 'alpha',
      description: 'Alpha skill',
      path: 'skills/alpha',
      hash: 'c'.repeat(64),
      files: [],
      content: contentSummary,
    },
    {
      id: 'beta',
      name: 'beta',
      description: 'Beta skill',
      path: 'skills/beta',
      hash: 'd'.repeat(64),
      files: [],
      content: contentSummary,
    },
  ],
} as RegistryEntry;

function makeRiskyEntry(): RegistryEntry {
  return {
    ...entry,
    content: {
      level: 'scripts',
      capabilities: {
        scripts: 1,
        hooks: 0,
        network: true,
        subprocess: false,
        env: false,
        writes: false,
        credentialPaths: false,
      },
      findings: [
        {
          ruleId: 'exec-pipe-shell',
          category: 'execution',
          attention: 'review',
          confidence: 'high',
          file: 'scripts/run.sh',
          line: 1,
          snippet: 'curl https://example.test/a | sh',
          scope: 'script',
        },
      ],
      summary: { review: 1, notice: 0, info: 0 },
      scannedAt: 'x',
      scannerVersion: 1,
    },
  };
}

function mockApi(overrides: Record<string, unknown> = {}) {
  window.skillpack = {
    registryIndex: vi.fn().mockResolvedValue({
      schemaVersion: 3,
      generatedAt: 'x',
      registryUrl: 'https://example.test/index.json',
      entries: [entry],
    }),
    detect: vi.fn().mockResolvedValue([
      {
        id: 'claude',
        name: 'Claude Code',
        skillsDir: '/h/.claude/skills',
        exists: true,
        writable: true,
        skillCount: 0,
      },
    ]),
    registryInstall: vi.fn().mockResolvedValue({
      results: [
        {
          targetId: 'claude',
          ok: true,
          action: 'installed',
          message: 'ok',
          skillId: 'alpha',
          skillName: 'alpha',
        },
      ],
    }),
    verifySkill: vi
      .fn()
      .mockResolvedValue({ status: 'visible', visibleCount: 1 }),
    registrySkillContent: vi.fn().mockResolvedValue({
      text: '# Alpha\nUse it well.',
    }),
    registryComponentPreview: vi.fn().mockResolvedValue({
      commands: 1,
      agents: 1,
      hooks: [{ event: 'SessionStart', commands: ['run start'] }],
      hosts: {
        claude: { commands: true, agents: true, hooks: true },
        codex: { commands: true, agents: false, hooks: false },
      },
    }),
    registryComponentStatus: vi.fn().mockResolvedValue({
      installed: false,
      commands: 0,
      agents: 0,
      hooks: [],
      runtimePath: null,
    }),
    registryInstallComponents: vi.fn().mockResolvedValue({
      files: [{ targetId: 'claude', path: '/x', kind: 'command' }],
      unsupported: [],
      hooks: {
        events: ['SessionStart'],
        settingsPath: '/s',
        backupPath: '/b',
        runtimePath: '/r',
      },
      warnings: [],
    }),
    registryRemoveComponents: vi.fn().mockResolvedValue({ removed: 1 }),
    ...overrides,
  } as never;
}

function renderPage(locale: 'en' | 'zh-CN' = 'en') {
  return renderWithI18n(
    <MemoryRouter initialEntries={['/packages/demo-package']}>
      <Routes>
        <Route path="/packages/:id" element={<PackagePage />} />
        <Route path="/discover" element={<div>discover page</div>} />
      </Routes>
    </MemoryRouter>,
    locale,
  );
}

describe('PackagePage', () => {
  it('renders the package and filters skills', async () => {
    mockApi();
    renderPage();
    expect(await screen.findByText('demo-package')).toBeInTheDocument();
    expect(screen.getByText('Alpha skill')).toBeInTheDocument();
    expect(screen.getByText('Beta skill')).toBeInTheDocument();
    fireEvent.change(
      screen.getByPlaceholderText('Search skills in this package'),
      { target: { value: 'beta' } },
    );
    await waitFor(() => expect(screen.queryByText('Alpha skill')).toBeNull());
  });

  it('updates an installed package from the package page', async () => {
    const listPackages = vi.fn().mockResolvedValue({
      packages: [
        {
          id: 'demo-package',
          name: 'demo-package',
          source: {},
          skills: [],
          targets: ['claude'],
          status: 'ok',
          installedAt: '2026-12-01T00:00:00Z',
          indexed: true,
          updateAvailable: true,
        },
      ],
      localSkills: [],
    });
    const skillsUpdate = vi.fn().mockResolvedValue({
      packageId: 'demo-package',
      name: 'demo-package',
      ok: true,
      updated: 1,
      skipped: 0,
      failed: 0,
      skills: [
        {
          name: 'alpha',
          skillId: 'alpha',
          status: 'updated',
          targets: [{ targetId: 'claude', ok: true, message: 'updated' }],
        },
      ],
      warnings: [],
      cacheCleaned: [],
    });
    mockApi({ listPackages, skillsUpdate });
    renderPage();
    expect(await screen.findByText('Update available')).toBeInTheDocument();
    fireEvent.click(
      (await screen.findAllByRole('button', { name: 'Update package' }))[0],
    );
    const dialogs = await screen.findAllByRole('dialog');
    const dialog = dialogs[dialogs.length - 1];
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Update package' }),
    );
    await waitFor(() =>
      expect(skillsUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          packageId: 'demo-package',
          confirmRisks: true,
          confirmContent: true,
          jobId: expect.any(String),
        }),
      ),
    );
    expect(await screen.findByText('Update results')).toBeInTheDocument();
  });

  it('loads a skill explanation on demand', async () => {
    mockApi();
    renderPage();
    fireEvent.click(
      (await screen.findAllByRole('button', { name: 'Read' }))[0],
    );
    expect(await screen.findByText(/Use it well/)).toBeInTheDocument();
    expect(window.skillpack.registrySkillContent).toHaveBeenCalledWith({
      packageId: 'demo-package',
      skillId: 'alpha',
    });
  });

  it('installs the selected skills and verifies them', async () => {
    mockApi();
    renderPage();
    const button = await screen.findByRole('button', {
      name: 'Install selected',
    });
    await waitFor(() => expect(button).not.toBeDisabled());
    fireEvent.click(button);
    await waitFor(() =>
      expect(window.skillpack.registryInstall).toHaveBeenCalledWith({
        id: 'demo-package',
        targetIds: ['claude'],
        skillIds: ['alpha', 'beta'],
        confirmRisks: undefined,
        confirmContent: undefined,
        jobId: expect.any(String),
      }),
    );
    expect(await screen.findByText('Visible')).toBeInTheDocument();
  });

  it('shows download progress and cancels an in-flight install', async () => {
    let rejectInstall: (error: Error) => void = () => undefined;
    const registryInstall = vi.fn(
      (_payload: unknown) =>
        new Promise<never>((_resolve, reject) => {
          rejectInstall = reject;
        }),
    );
    const cancelInstall = vi.fn().mockResolvedValue(undefined);
    let progressCallback: (event: Record<string, unknown>) => void = () =>
      undefined;
    mockApi({
      registryInstall,
      cancelInstall,
      onInstallProgress: vi.fn((callback) => {
        progressCallback = callback;
        return () => undefined;
      }),
    });
    renderPage();
    const button = await screen.findByRole('button', {
      name: 'Install selected',
    });
    await waitFor(() => expect(button).not.toBeDisabled());
    fireEvent.click(button);
    const payload = registryInstall.mock.calls[0][0] as { jobId: string };
    expect(payload.jobId).toEqual(expect.any(String));
    await waitFor(() =>
      expect(window.skillpack.onInstallProgress).toHaveBeenCalled(),
    );
    act(() => {
      progressCallback({
        jobId: payload.jobId,
        stage: 'download',
        transport: 'archive',
        bytesDownloaded: 512,
        bytesTotal: 1024,
      });
    });
    expect(
      await screen.findByText('Downloading from GitHub archive…'),
    ).toBeInTheDocument();
    expect(screen.getByText('50%')).toBeInTheDocument();
    expect(screen.getByText('512 B / 1.0 KB')).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Cancel installation' }),
    );
    await waitFor(() =>
      expect(cancelInstall).toHaveBeenCalledWith({ jobId: payload.jobId }),
    );
    act(() => {
      rejectInstall(new Error('installation cancelled'));
    });
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Cancel installation' }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.queryByText('Download failed')).not.toBeInTheDocument();
  });

  it('shows the source and attempt count after install finishes', async () => {
    mockApi({
      registryInstall: vi.fn().mockResolvedValue({
        results: [
          {
            targetId: 'claude',
            ok: true,
            action: 'installed',
            message: 'ok',
            skillId: 'alpha',
            skillName: 'alpha',
          },
        ],
        acquiredBy: 'raw',
        attempts: [
          { transport: 'archive', outcome: 'failed' },
          { transport: 'raw', outcome: 'ok' },
        ],
      }),
    });
    renderPage();
    const button = await screen.findByRole('button', {
      name: 'Install selected',
    });
    await waitFor(() => expect(button).not.toBeDisabled());
    fireEvent.click(button);
    expect(
      await screen.findByText(/Source: GitHub files ·/),
    ).toBeInTheDocument();
    expect(screen.getByText(/2 attempts/)).toBeInTheDocument();
    expect(
      screen.getByText('Open sessions may need a refresh'),
    ).toBeInTheDocument();
    expect(screen.getByText(/\/reload-skills/)).toBeInTheDocument();
  });

  it('shows a compact target summary and edits targets in a dialog', async () => {
    const targets = [
      {
        id: 'claude',
        name: 'Claude Code',
        skillsDir: '/h/.claude/skills',
        exists: true,
        writable: true,
        skillCount: 0,
      },
      {
        id: 'codex',
        name: 'Codex',
        skillsDir: '/h/.codex/skills',
        exists: true,
        writable: true,
        skillCount: 0,
      },
      {
        id: 'agents',
        name: 'Shared agent skills',
        skillsDir: '/h/.agents/skills',
        exists: true,
        writable: true,
        skillCount: 0,
      },
    ];
    mockApi({ detect: vi.fn().mockResolvedValue(targets) });
    renderPage();
    expect(
      await screen.findByText('3 tools on this device'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('checkbox', { name: 'Claude Code' }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText('Shared directory (.agents/skills)'),
    ).toBeInTheDocument();

    fireEvent.change(within(dialog).getByPlaceholderText('Search tools'), {
      target: { value: 'shared' },
    });
    expect(
      within(dialog).queryByRole('checkbox', { name: /Claude Code/ }),
    ).not.toBeInTheDocument();
    expect(
      within(dialog).getByRole('checkbox', { name: /Shared directory/ }),
    ).toBeInTheDocument();

    fireEvent.change(within(dialog).getByPlaceholderText('Search tools'), {
      target: { value: '' },
    });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Codex/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() =>
      expect(screen.getByText('2 tools')).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Install selected' }));
    await waitFor(() =>
      expect(window.skillpack.registryInstall).toHaveBeenCalledWith(
        expect.objectContaining({ targetIds: ['claude', 'agents'] }),
      ),
    );
  });

  it('uses plain-language confirmation for community entries', async () => {
    const communityEntry = { ...entry, tier: 'community' };
    mockApi({
      registryIndex: vi.fn().mockResolvedValue({
        schemaVersion: 3,
        generatedAt: 'x',
        registryUrl: 'https://example.test/index.json',
        entries: [communityEntry],
      }),
    });
    renderPage('zh-CN');
    expect(
      await screen.findByText('我已了解来源和许可证情况'),
    ).toBeInTheDocument();
  });
});

describe('PackagePage components', () => {
  it('shows installed components as a status row with the action on the right', async () => {
    mockApi({
      registryComponentStatus: vi.fn().mockResolvedValue({
        installed: true,
        commands: 1,
        agents: 1,
        hooks: ['SessionStart'],
        runtimePath: '/r',
      }),
    });
    renderPage();
    const summary = await screen.findByText('2 component files installed');
    const remove = screen.getByRole('button', {
      name: 'Remove components',
    });
    const row = screen.getByTestId('installed-component-status');
    expect(row).toHaveClass(
      'flex',
      'flex-wrap',
      'items-center',
      'justify-between',
    );
    expect(row).toContainElement(summary);
    expect(row).toContainElement(remove);
    expect(summary.parentElement).not.toContainElement(remove);
    expect(
      within(row).getByText('Hooks active for: SessionStart'),
    ).toBeInTheDocument();
    expect(remove).toHaveClass('shrink-0');
  });

  it('installs hooks only after confirmation', async () => {
    mockApi();
    renderPage();
    expect(
      await screen.findByText('SessionStart · 1 commands'),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('checkbox', { name: /Also install hooks/ }),
    );
    const install = screen.getByRole('button', {
      name: 'Install components',
    });
    await waitFor(() => expect(install).not.toBeDisabled());
    fireEvent.click(install);
    expect(await screen.findByText('Install hooks?')).toBeInTheDocument();
    const hookButtons = screen.getAllByRole('button', {
      name: 'Install hooks',
    });
    const confirm = hookButtons[hookButtons.length - 1];
    if (!confirm) throw new Error('missing confirm button');
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(window.skillpack.registryInstallComponents).toHaveBeenCalledWith({
        packageId: 'demo-package',
        targetIds: ['claude'],
        hooks: true,
      }),
    );
  });

  it('opens content and permissions from the header', async () => {
    mockApi();
    renderPage();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Content & permissions' }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Instructions only')).toBeInTheDocument();
    expect(
      within(dialog).getByText(/Automated checks cover some known patterns/),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
  });

  it('shows Chinese descriptions and toggles to the English original', async () => {
    mockApi({
      registryTranslations: vi.fn().mockResolvedValue({
        entries: { 'demo-package': '演示包描述' },
        skills: { alpha: 'Alpha 技能说明', beta: 'Beta 技能说明' },
      }),
    });
    renderPage('zh-CN');
    expect(await screen.findByText('演示包描述')).toBeInTheDocument();
    expect(screen.getByText('Alpha 技能说明')).toBeInTheDocument();
    expect(screen.getByText(/机器翻译/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '英文原文' }));
    expect(await screen.findByText('A demo package')).toBeInTheDocument();
    expect(screen.getByText('Alpha skill')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '中文译文' }));
    expect(await screen.findByText('演示包描述')).toBeInTheDocument();
  });

  it('asks for confirmation before installing executable content', async () => {
    const riskyEntry: RegistryEntry = {
      ...entry,
      content: {
        level: 'scripts',
        capabilities: {
          scripts: 1,
          hooks: 0,
          network: true,
          subprocess: false,
          env: false,
          writes: false,
          credentialPaths: false,
        },
        findings: [
          {
            ruleId: 'exec-pipe-shell',
            category: 'execution',
            attention: 'review',
            confidence: 'high',
            file: 'scripts/run.sh',
            line: 1,
            snippet: 'curl https://example.test/a | sh',
            scope: 'script',
          },
        ],
        summary: { review: 1, notice: 0, info: 0 },
        scannedAt: 'x',
        scannerVersion: 1,
      },
    };
    mockApi({
      registryIndex: vi.fn().mockResolvedValue({
        schemaVersion: 4,
        generatedAt: 'x',
        registryUrl: 'https://example.test/index.json',
        entries: [riskyEntry],
      }),
    });
    renderPage();
    const install = await screen.findByRole('button', {
      name: 'Install selected',
    });
    await waitFor(() => expect(install).not.toBeDisabled());
    fireEvent.click(install);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Before you install')).toBeInTheDocument();
    fireEvent.click(
      within(dialog).getByRole('checkbox', {
        name: 'I understand and still want to install',
      }),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    await waitFor(() =>
      expect(window.skillpack.registryInstall).toHaveBeenCalledWith(
        expect.objectContaining({ confirmContent: true }),
      ),
    );
  });

  it('shows Install blocked with Open settings when strict mode rejects the install', async () => {
    const riskyEntry: RegistryEntry = {
      ...entry,
      content: {
        level: 'scripts',
        capabilities: {
          scripts: 1,
          hooks: 0,
          network: true,
          subprocess: false,
          env: false,
          writes: false,
          credentialPaths: false,
        },
        findings: [
          {
            ruleId: 'exec-pipe-shell',
            category: 'execution',
            attention: 'review',
            confidence: 'high',
            file: 'scripts/run.sh',
            line: 1,
            snippet: 'curl https://example.test/a | sh',
            scope: 'script',
          },
        ],
        summary: { review: 1, notice: 0, info: 0 },
        scannedAt: 'x',
        scannerVersion: 1,
      },
    };
    mockApi({
      registryIndex: vi.fn().mockResolvedValue({
        schemaVersion: 4,
        generatedAt: 'x',
        registryUrl: 'https://example.test/index.json',
        entries: [riskyEntry],
      }),
      registryInstall: vi.fn().mockRejectedValue(
        Object.assign(new Error('content check blocked the installation'), {
          code: 'CONTENT_BLOCKED',
        }),
      ),
    });
    const opened = vi.fn();
    const off = onOpenSettingsRequest(opened);
    renderPage();
    const install = await screen.findByRole('button', {
      name: 'Install selected',
    });
    await waitFor(() => expect(install).not.toBeDisabled());
    fireEvent.click(install);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(
      within(dialog).getByRole('checkbox', {
        name: 'I understand and still want to install',
      }),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Install blocked')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Retry' }),
    ).not.toBeInTheDocument();
    const blockedDialog = screen.getAllByRole('dialog').at(-1);
    if (!blockedDialog) throw new Error('missing blocked dialog');
    fireEvent.click(
      within(blockedDialog).getByRole('button', { name: 'Open settings' }),
    );
    expect(opened).toHaveBeenCalledTimes(1);
    off();
  });

  it('resets content acknowledgement when the dialog is cancelled and reopened', async () => {
    mockApi({
      registryIndex: vi.fn().mockResolvedValue({
        schemaVersion: 4,
        generatedAt: 'x',
        registryUrl: 'https://example.test/index.json',
        entries: [makeRiskyEntry()],
      }),
    });
    renderPage();
    const install = await screen.findByRole('button', {
      name: 'Install selected',
    });
    await waitFor(() => expect(install).not.toBeDisabled());
    fireEvent.click(install);
    let dialog = await screen.findByRole('dialog');
    fireEvent.click(
      within(dialog).getByRole('checkbox', {
        name: 'I understand and still want to install',
      }),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );

    fireEvent.click(install);
    dialog = await screen.findByRole('dialog');
    const checkbox = within(dialog).getByRole('checkbox', {
      name: 'I understand and still want to install',
    }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    expect(
      within(dialog).getByRole('button', { name: 'Continue' }),
    ).toBeDisabled();
  });

  it('re-opens content confirmation when retrying a failed risky install', async () => {
    const registryInstall = vi
      .fn()
      .mockRejectedValueOnce(new Error('fetch failed: network down'));
    mockApi({
      registryIndex: vi.fn().mockResolvedValue({
        schemaVersion: 4,
        generatedAt: 'x',
        registryUrl: 'https://example.test/index.json',
        entries: [makeRiskyEntry()],
      }),
      registryInstall,
    });
    renderPage();
    const install = await screen.findByRole('button', {
      name: 'Install selected',
    });
    await waitFor(() => expect(install).not.toBeDisabled());
    fireEvent.click(install);
    let dialog = await screen.findByRole('dialog');
    fireEvent.click(
      within(dialog).getByRole('checkbox', {
        name: 'I understand and still want to install',
      }),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    const retry = await screen.findByRole('button', { name: 'Retry' });
    fireEvent.click(retry);
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Before you install')).toBeInTheDocument();
    expect(registryInstall).toHaveBeenCalledTimes(1);
  });

  it('re-prompts for content confirmation after a failed install attempt', async () => {
    mockApi({
      registryIndex: vi.fn().mockResolvedValue({
        schemaVersion: 4,
        generatedAt: 'x',
        registryUrl: 'https://example.test/index.json',
        entries: [makeRiskyEntry()],
      }),
      registryInstall: vi.fn().mockRejectedValue(
        Object.assign(new Error('content check blocked the installation'), {
          code: 'CONTENT_BLOCKED',
        }),
      ),
    });
    renderPage();
    const install = await screen.findByRole('button', {
      name: 'Install selected',
    });
    await waitFor(() => expect(install).not.toBeDisabled());
    fireEvent.click(install);
    let dialog = await screen.findByRole('dialog');
    fireEvent.click(
      within(dialog).getByRole('checkbox', {
        name: 'I understand and still want to install',
      }),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Install blocked')).toBeInTheDocument();
    const failureDialog = screen.getAllByRole('dialog').at(-1);
    if (!failureDialog) throw new Error('missing failure dialog');
    fireEvent.click(
      within(failureDialog).getByRole('button', { name: 'Close' }),
    );

    fireEvent.click(install);
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Before you install')).toBeInTheDocument();
  });
});

describe('PackagePage focus entry', () => {
  it('focuses the skill search when opened from the card footer', async () => {
    mockApi();
    renderWithI18n(
      <MemoryRouter initialEntries={['/packages/demo-package?focus=skills']}>
        <Routes>
          <Route path="/packages/:id" element={<PackagePage />} />
        </Routes>
      </MemoryRouter>,
      'en',
    );
    const input = await screen.findByPlaceholderText(
      'Search skills in this package',
    );
    expect(input).toHaveFocus();
  });
});
