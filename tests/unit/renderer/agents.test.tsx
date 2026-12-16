// @vitest-environment jsdom
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Agents } from '../../../src/renderer/src/pages/Agents';
import { resetAgentsSessionCache } from '../../../src/renderer/src/pages/agentsSession';
import { renderWithI18n } from './render';

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

beforeEach(() => {
  resetAgentsSessionCache();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.info).mockClear();
});

describe('Agents', () => {
  it('lists detected targets and adds a custom directory from a dialog', async () => {
    window.skillpack = {
      detect: vi.fn().mockResolvedValue([
        {
          id: 'claude',
          name: 'Claude Code',
          skillsDir: '/h/.claude/skills',
          exists: true,
          writable: true,
          skillCount: 3,
        },
        {
          id: 'gemini',
          name: 'Gemini CLI',
          skillsDir: '/h/.gemini/skills',
          exists: false,
          writable: false,
          skillCount: 0,
        },
      ]),
      openPath: vi.fn(),
      getConfig: vi.fn().mockResolvedValue({
        version: 1,
        theme: 'system',
        audit: { failOn: 'none' },
        targets: {},
      }),
      setConfig: vi.fn().mockResolvedValue(undefined),
      pickFolder: vi.fn(),
      appInfo: vi.fn().mockResolvedValue({ homeOverride: false }),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Agents />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(await screen.findByText('Claude Code')).toBeInTheDocument();
    expect(screen.getByText('Gemini CLI')).toBeInTheDocument();
    expect(screen.queryByText('实验性')).not.toBeInTheDocument();
    expect(
      screen.queryByPlaceholderText('包含 SKILL.md 的目录'),
    ).not.toBeInTheDocument();

    fireEvent.click(
      await screen.findByRole('button', { name: '添加自定义目录' }),
    );
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('名称'), {
      target: { value: '我的工具' },
    });
    fireEvent.change(within(dialog).getByLabelText('技能目录'), {
      target: { value: 'C:/mytool/skills' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: '添加' }));
    await waitFor(() =>
      expect(window.skillpack.setConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          targets: expect.objectContaining({
            'custom-skills': expect.objectContaining({
              name: '我的工具',
              skillsDir: 'C:/mytool/skills',
              enabled: true,
            }),
          }),
        }),
      ),
    );
  });

  it('shows environment probe loading, versions, conflict details, and diagnosis feedback', async () => {
    let resolveProbe: (value: unknown) => void = () => undefined;
    let resolveLatest: (value: unknown) => void = () => undefined;
    const initialProbe = new Promise((resolve) => {
      resolveProbe = resolve;
    });
    const initialLatest = new Promise((resolve) => {
      resolveLatest = resolve;
    });
    const probeResult = {
      checkedAt: '2026-12-16T00:00:00Z',
      agents: [
        {
          id: 'claude',
          name: 'Claude Code',
          skillsDir: '/h/.claude/skills',
          pathSource: 'default',
          known: true,
          exists: true,
          writable: true,
          skillCount: 3,
          status: 'installed',
          currentVersion: '2.1.156',
          cliPath: '/bin/claude',
          cliRunnable: true,
          installations: [
            {
              path: '/bin/claude',
              version: '2.1.156',
              runnable: true,
              source: 'path',
              isPathDefault: true,
            },
            {
              path: '/npm/claude',
              version: '2.1.150',
              runnable: true,
              source: 'npm',
              isPathDefault: false,
            },
          ],
          conflictReasons: ['version-mismatch'],
        },
        {
          id: 'codex',
          name: 'Codex',
          skillsDir: '/h/.codex/skills',
          pathSource: 'default',
          known: true,
          exists: false,
          writable: false,
          skillCount: 0,
          status: 'not-installed',
          cliRunnable: false,
          installations: [],
          conflictReasons: [],
        },
      ],
    };
    const agentsProbe = vi
      .fn()
      .mockReturnValueOnce(initialProbe)
      .mockResolvedValue(probeResult);
    const agentsLatestVersions = vi
      .fn()
      .mockReturnValueOnce(initialLatest)
      .mockResolvedValue([
        { id: 'claude', latestVersion: '2.1.160', source: 'npm' },
        { id: 'codex', latestVersion: '1.0.0', source: 'npm' },
      ]);
    window.skillpack = {
      agentsProbe,
      agentsLatestVersions,
      detect: vi.fn(),
      openPath: vi.fn(),
      getConfig: vi.fn().mockResolvedValue({
        version: 1,
        theme: 'system',
        audit: { failOn: 'none' },
        targets: {},
      }),
      setConfig: vi.fn(),
      pickFolder: vi.fn(),
      appInfo: vi.fn().mockResolvedValue({ homeOverride: false }),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Agents />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(
      await screen.findByText('正在检测本机 Agent 环境…'),
    ).toBeInTheDocument();
    expect(agentsLatestVersions).toHaveBeenCalledWith({ force: false });

    resolveProbe(probeResult);
    expect(await screen.findByText('Claude Code')).toBeInTheDocument();
    expect(screen.getAllByText('v2.1.156').length).toBeGreaterThan(0);
    expect(screen.getByText('多处安装版本不一致')).toBeInTheDocument();
    expect(screen.getByText('2 处安装')).toBeInTheDocument();
    expect(screen.queryByText('/h/.codex/skills')).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: '需要留意' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '未安装' })).toBeInTheDocument();
    expect(screen.queryByText('/npm/claude')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '2 处安装' }));
    expect(await screen.findByText('/npm/claude')).toBeInTheDocument();
    expect(screen.getByText('/bin/claude')).toBeInTheDocument();

    resolveLatest([
      { id: 'claude', latestVersion: '2.1.160', source: 'npm' },
      { id: 'codex', latestVersion: '1.0.0', source: 'npm' },
    ]);
    expect(await screen.findByText('v2.1.160')).toBeInTheDocument();
    expect(screen.getByTitle('有新版本')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '诊断安装冲突' }));
    await waitFor(() => expect(agentsProbe).toHaveBeenCalledTimes(2));
    expect(toast.info).toHaveBeenCalledWith('1 个 Agent 需要留意');
  });

  it('does not mark an agent with an unknown current version as up to date', async () => {
    const agentsLatestVersions = vi
      .fn()
      .mockResolvedValue([
        { id: 'gemini', latestVersion: '0.74.0', source: 'npm' },
      ]);
    window.skillpack = {
      agentsProbe: vi.fn().mockResolvedValue({
        checkedAt: '2026-12-16T00:00:00Z',
        agents: [
          {
            id: 'gemini',
            name: 'Gemini CLI',
            skillsDir: '/h/.gemini/skills',
            pathSource: 'default',
            known: true,
            exists: true,
            writable: true,
            skillCount: 0,
            status: 'installed-broken',
            cliRunnable: false,
            cliError: 'version check timed out',
            installations: [
              {
                path: '/bin/gemini',
                runnable: false,
                source: 'path',
                isPathDefault: true,
                error: 'version check timed out',
              },
            ],
            conflictReasons: [],
          },
        ],
      }),
      agentsLatestVersions,
      detect: vi.fn(),
      openPath: vi.fn(),
      getConfig: vi.fn().mockResolvedValue({ targets: {} }),
      setConfig: vi.fn(),
      pickFolder: vi.fn(),
      appInfo: vi.fn().mockResolvedValue({ homeOverride: false }),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Agents />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(await screen.findByText('Gemini CLI')).toBeInTheDocument();
    expect(await screen.findByText('已找到，无法运行')).toBeInTheDocument();
    await waitFor(() => expect(agentsLatestVersions).toHaveBeenCalled());
    expect(screen.getByText('版本未知')).toBeInTheDocument();
    expect(screen.queryByText('已是最新')).not.toBeInTheDocument();
    expect(screen.queryByTitle('已是最新')).not.toBeInTheDocument();
  });

  it('reuses cached environment and latest versions within the session', async () => {
    const probeResult = {
      checkedAt: '2026-12-16T00:00:00Z',
      agents: [
        {
          id: 'claude',
          name: 'Claude Code',
          skillsDir: '/h/.claude/skills',
          pathSource: 'default',
          known: true,
          exists: true,
          writable: true,
          skillCount: 0,
          status: 'installed',
          currentVersion: '2.1.156',
          cliRunnable: true,
          installations: [
            {
              path: '/bin/claude',
              version: '2.1.156',
              runnable: true,
              source: 'path',
              isPathDefault: true,
            },
          ],
          conflictReasons: [],
        },
      ],
    };
    const agentsProbe = vi.fn().mockResolvedValue(probeResult);
    const agentsLatestVersions = vi
      .fn()
      .mockResolvedValue([
        { id: 'claude', latestVersion: '2.1.156', source: 'npm' },
      ]);
    window.skillpack = {
      agentsProbe,
      agentsLatestVersions,
      detect: vi.fn(),
      openPath: vi.fn(),
      getConfig: vi.fn().mockResolvedValue({ targets: {} }),
      setConfig: vi.fn(),
      pickFolder: vi.fn(),
      appInfo: vi.fn().mockResolvedValue({ homeOverride: false }),
    } as never;
    const first = renderWithI18n(
      <MemoryRouter>
        <Agents />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(await screen.findByText('Claude Code')).toBeInTheDocument();
    expect(await screen.findByTitle('已是最新')).toBeInTheDocument();
    expect(agentsProbe).toHaveBeenCalledTimes(1);
    expect(agentsLatestVersions).toHaveBeenCalledTimes(1);

    first.unmount();
    renderWithI18n(
      <MemoryRouter>
        <Agents />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(await screen.findByText('Claude Code')).toBeInTheDocument();
    expect(
      screen.queryByText('正在检测本机 Agent 环境…'),
    ).not.toBeInTheDocument();
    await waitFor(() => expect(agentsProbe).toHaveBeenCalledTimes(2));
    expect(agentsLatestVersions).toHaveBeenCalledTimes(1);
  });

  it('renders cached results immediately and applies background update events', async () => {
    const baseAgent = {
      id: 'claude',
      name: 'Claude Code',
      skillsDir: '/h/.claude/skills',
      pathSource: 'default',
      known: true,
      exists: true,
      writable: true,
      status: 'installed',
      currentVersion: '2.1.156',
      cliRunnable: true,
      installations: [],
      conflictReasons: [],
    };
    let notifyUpdate: ((value: unknown) => void) | null = null;
    const onAgentsUpdated = vi.fn((callback: (value: unknown) => void) => {
      notifyUpdate = callback;
      return () => undefined;
    });
    const agentsProbe = vi
      .fn()
      .mockResolvedValueOnce({
        checkedAt: '2026-12-16T00:00:00Z',
        agents: [{ ...baseAgent, skillCount: 1 }],
      })
      .mockResolvedValueOnce({
        checkedAt: '2026-12-16T00:00:00Z',
        refreshing: true,
        agents: [{ ...baseAgent, skillCount: 1 }],
      });
    window.skillpack = {
      agentsProbe,
      onAgentsUpdated,
      detect: vi.fn(),
      openPath: vi.fn(),
      getConfig: vi.fn().mockResolvedValue({ targets: {} }),
      setConfig: vi.fn(),
      pickFolder: vi.fn(),
      appInfo: vi.fn().mockResolvedValue({ homeOverride: false }),
    } as never;
    const first = renderWithI18n(
      <MemoryRouter>
        <Agents />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(await screen.findByText('Claude Code')).toBeInTheDocument();
    expect(screen.getByText('1 个 skill')).toBeInTheDocument();
    first.unmount();

    renderWithI18n(
      <MemoryRouter>
        <Agents />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(await screen.findByText('Claude Code')).toBeInTheDocument();
    expect(screen.getByText('1 个 skill')).toBeInTheDocument();
    expect(
      screen.queryByText('正在检测本机 Agent 环境…'),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: '正在检测…' }),
    ).toBeDisabled();

    act(() => {
      notifyUpdate?.({
        checkedAt: '2026-12-16T00:10:00Z',
        refreshing: false,
        agents: [{ ...baseAgent, skillCount: 2 }],
      });
    });
    expect(await screen.findByText('2 个 skill')).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: '刷新检测' }),
      ).not.toBeDisabled(),
    );
  });

  it('deduplicates overlapping probes when the page remounts quickly', async () => {
    let resolveProbe: (value: unknown) => void = () => undefined;
    const pending = new Promise((resolve) => {
      resolveProbe = resolve;
    });
    const agentsProbe = vi.fn().mockReturnValue(pending);
    window.skillpack = {
      agentsProbe,
      detect: vi.fn(),
      openPath: vi.fn(),
      getConfig: vi.fn().mockResolvedValue({ targets: {} }),
      setConfig: vi.fn(),
      pickFolder: vi.fn(),
      appInfo: vi.fn().mockResolvedValue({ homeOverride: false }),
    } as never;
    const first = renderWithI18n(
      <MemoryRouter>
        <Agents />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(
      await screen.findByText('正在检测本机 Agent 环境…'),
    ).toBeInTheDocument();
    first.unmount();
    renderWithI18n(
      <MemoryRouter>
        <Agents />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(
      await screen.findByText('正在检测本机 Agent 环境…'),
    ).toBeInTheDocument();
    expect(agentsProbe).toHaveBeenCalledTimes(1);

    resolveProbe({
      checkedAt: '2026-12-16T00:00:00Z',
      agents: [
        {
          id: 'claude',
          name: 'Claude Code',
          skillsDir: '/h/.claude/skills',
          pathSource: 'default',
          known: true,
          exists: true,
          writable: true,
          skillCount: 0,
          status: 'installed',
          currentVersion: '2.1.156',
          cliRunnable: true,
          installations: [],
          conflictReasons: [],
        },
      ],
    });
    expect(await screen.findByText('Claude Code')).toBeInTheDocument();
    expect(agentsProbe).toHaveBeenCalledTimes(1);
  });

  it('removes a custom directory after confirmation', async () => {
    const setConfig = vi.fn().mockResolvedValue(undefined);
    window.skillpack = {
      detect: vi.fn().mockResolvedValue([
        {
          id: 'my-tool',
          name: 'My Tool',
          skillsDir: 'C:/mytool/skills',
          pathSource: 'custom',
          known: false,
          exists: true,
          writable: true,
          skillCount: 1,
        },
      ]),
      openPath: vi.fn(),
      getConfig: vi.fn().mockResolvedValue({
        version: 1,
        theme: 'system',
        audit: { failOn: 'none' },
        targets: {
          'my-tool': {
            name: 'My Tool',
            skillsDir: 'C:/mytool/skills',
            enabled: true,
          },
        },
      }),
      setConfig,
      pickFolder: vi.fn(),
      appInfo: vi.fn().mockResolvedValue({ homeOverride: false }),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Agents />
      </MemoryRouter>,
      'en',
    );
    expect(await screen.findByText('My Tool')).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'More actions for My Tool' }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText('Remove custom directory?'),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(setConfig).toHaveBeenCalledWith(
        expect.objectContaining({ targets: {} }),
      ),
    );
  });

  it('shows progress and a result when refreshing detection', async () => {
    let resolveSecond: (value: unknown) => void = () => undefined;
    const second = new Promise((resolve) => {
      resolveSecond = resolve;
    });
    const target = {
      id: 'claude',
      name: 'Claude Code',
      skillsDir: 'C:/Users/demo/.claude/skills',
      pathSource: 'default',
      known: true,
      exists: true,
      writable: true,
      skillCount: 1,
    };
    const detect = vi
      .fn()
      .mockResolvedValueOnce([target])
      .mockReturnValueOnce(second);
    window.skillpack = {
      detect,
      openPath: vi.fn(),
      getConfig: vi.fn().mockResolvedValue({ targets: {} }),
      setConfig: vi.fn(),
      pickFolder: vi.fn(),
      appInfo: vi.fn().mockResolvedValue({ homeOverride: false }),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Agents />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(await screen.findByText('Claude Code')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '刷新检测' }));
    expect(
      await screen.findByRole('button', { name: '正在检测…' }),
    ).toBeDisabled();
    resolveSecond([target]);
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: '刷新检测' }),
      ).not.toBeDisabled(),
    );
    expect(detect).toHaveBeenCalledTimes(2);
    expect(toast.success).toHaveBeenCalledWith('已刷新：检测到 1 个可用目录');
  });

  it('opens the directory scan dialog from the add dialog', async () => {
    window.skillpack = {
      detect: vi.fn().mockResolvedValue([]),
      openPath: vi.fn(),
      getConfig: vi.fn().mockResolvedValue({
        version: 1,
        theme: 'system',
        audit: { failOn: 'none' },
        targets: {},
      }),
      setConfig: vi.fn(),
      pickFolder: vi.fn(),
      discoverTargets: vi.fn(),
      appInfo: vi.fn().mockResolvedValue({ homeOverride: false }),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Agents />
      </MemoryRouter>,
      'zh-CN',
    );
    fireEvent.click(
      await screen.findByRole('button', { name: '添加自定义目录' }),
    );
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(
      within(dialog).getByRole('button', { name: '扫描本机已有目录' }),
    );
    expect(await screen.findByText('扫描已有技能目录')).toBeInTheDocument();
  });

  it('opens the scan dialog from the scan query parameter', async () => {
    window.skillpack = {
      detect: vi.fn().mockResolvedValue([]),
      openPath: vi.fn(),
      getConfig: vi.fn().mockResolvedValue({
        version: 1,
        theme: 'system',
        audit: { failOn: 'none' },
        targets: {},
      }),
      setConfig: vi.fn(),
      pickFolder: vi.fn(),
      discoverTargets: vi.fn(),
    } as never;
    renderWithI18n(
      <MemoryRouter initialEntries={['/agents?scan=1']}>
        <Agents />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(await screen.findByText('扫描已有技能目录')).toBeInTheDocument();
  });

  it('edits a known target path and resets it to the default', async () => {
    const setConfig = vi.fn().mockResolvedValue(undefined);
    const detect = vi
      .fn()
      .mockResolvedValueOnce([
        {
          id: 'claude',
          name: 'Claude Code',
          skillsDir: 'C:/Users/demo/.claude/skills',
          pathSource: 'default',
          known: true,
          exists: true,
          writable: true,
          skillCount: 1,
        },
      ])
      .mockResolvedValue([
        {
          id: 'claude',
          name: 'Claude Code',
          skillsDir: 'D:/custom/skills',
          pathSource: 'custom',
          known: true,
          exists: true,
          writable: true,
          skillCount: 0,
        },
      ]);
    window.skillpack = {
      detect,
      getConfig: vi.fn().mockResolvedValue({
        version: 1,
        theme: 'system',
        audit: { failOn: 'none' },
        targets: {},
      }),
      setConfig,
      pickFolder: vi.fn(),
      openPath: vi.fn(),
      appInfo: vi.fn().mockResolvedValue({ homeOverride: false }),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Agents />
      </MemoryRouter>,
      'en',
    );
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'More actions for Claude Code',
      }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit path' }));
    fireEvent.change(screen.getByLabelText('Skills directory path'), {
      target: { value: 'D:/custom/skills' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(setConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          targets: expect.objectContaining({
            claude: expect.objectContaining({ skillsDir: 'D:/custom/skills' }),
          }),
        }),
      ),
    );
    expect((await screen.findAllByText('Custom path')).length).toBeGreaterThan(
      0,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'More actions for Claude Code' }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reset to default' }));
    await waitFor(() => {
      const last = setConfig.mock.calls.at(-1)?.[0] as {
        targets: Record<string, { skillsDir?: string }>;
      };
      expect(last.targets.claude?.skillsDir).toBeUndefined();
    });
  });

  it('rejects a relative path', async () => {
    const setConfig = vi.fn();
    window.skillpack = {
      detect: vi.fn().mockResolvedValue([
        {
          id: 'claude',
          name: 'Claude Code',
          skillsDir: 'C:/Users/demo/.claude/skills',
          pathSource: 'default',
          known: true,
          exists: true,
          writable: true,
          skillCount: 0,
        },
      ]),
      getConfig: vi.fn().mockResolvedValue({ targets: {} }),
      setConfig,
      pickFolder: vi.fn(),
      openPath: vi.fn(),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Agents />
      </MemoryRouter>,
      'en',
    );
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'More actions for Claude Code',
      }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit path' }));
    fireEvent.change(screen.getByLabelText('Skills directory path'), {
      target: { value: 'relative/skills' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(setConfig).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Skills directory path')).toBeInTheDocument();
  });

  it('warns when a custom data folder is in use', async () => {
    window.skillpack = {
      detect: vi.fn().mockResolvedValue([]),
      openPath: vi.fn(),
      getConfig: vi.fn().mockResolvedValue({ targets: {} }),
      setConfig: vi.fn(),
      pickFolder: vi.fn(),
      appInfo: vi.fn().mockResolvedValue({
        homeOverride: true,
        home: 'D:/demo-home',
        realHome: 'C:/Users/demo',
      }),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Agents />
      </MemoryRouter>,
      'en',
    );
    expect(
      await screen.findByText('Custom data folder in use'),
    ).toBeInTheDocument();
    expect(screen.getByText(/D:\/demo-home/)).toBeInTheDocument();
  });

  it('shows checking state and maps timeout errors to a clear message', async () => {
    window.skillpack = {
      agentsProbe: vi.fn().mockResolvedValue({
        checkedAt: '2026-12-16T00:00:00Z',
        refreshing: true,
        agents: [
          {
            id: 'claude',
            name: 'Claude Code',
            skillsDir: '/h/.claude/skills',
            pathSource: 'default',
            known: true,
            exists: true,
            writable: true,
            skillCount: 1,
            status: 'checking',
            cliRunnable: false,
            installations: [
              {
                path: '/bin/claude',
                runnable: false,
                source: 'path',
                isPathDefault: true,
                probed: false,
              },
            ],
            conflictReasons: [],
          },
          {
            id: 'gemini',
            name: 'Gemini CLI',
            skillsDir: '/h/.gemini/skills',
            pathSource: 'default',
            known: true,
            exists: true,
            writable: true,
            skillCount: 1,
            status: 'installed-broken',
            cliRunnable: false,
            cliError: 'version check timed out',
            cliErrorKind: 'timeout',
            installations: [
              {
                path: '/bin/gemini',
                runnable: false,
                source: 'path',
                isPathDefault: true,
                probed: true,
                error: 'version check timed out',
                errorKind: 'timeout',
              },
            ],
            conflictReasons: [],
          },
        ],
      }),
      detect: vi.fn(),
      openPath: vi.fn(),
      getConfig: vi.fn().mockResolvedValue({ targets: {} }),
      setConfig: vi.fn(),
      pickFolder: vi.fn(),
      appInfo: vi.fn().mockResolvedValue({ homeOverride: false }),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Agents />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(await screen.findByText('Claude Code')).toBeInTheDocument();
    expect(screen.getAllByText('检测中…').length).toBeGreaterThan(0);
    expect(
      await screen.findByText('版本检测超时（CLI 启动超过 10 秒）'),
    ).toBeInTheDocument();
  });

  it('forces only the local probe on refresh and keeps latest versions cached', async () => {
    const agentsProbe = vi.fn().mockResolvedValue({
      checkedAt: '2026-12-16T00:00:00Z',
      agents: [
        {
          id: 'claude',
          name: 'Claude Code',
          skillsDir: '/h/.claude/skills',
          pathSource: 'default',
          known: true,
          exists: true,
          writable: true,
          skillCount: 1,
          status: 'installed',
          currentVersion: '2.1.156',
          cliRunnable: true,
          installations: [],
          conflictReasons: [],
        },
      ],
    });
    const agentsLatestVersions = vi
      .fn()
      .mockResolvedValue([
        { id: 'claude', latestVersion: '2.1.156', source: 'npm' },
      ]);
    window.skillpack = {
      agentsProbe,
      agentsLatestVersions,
      detect: vi.fn(),
      openPath: vi.fn(),
      getConfig: vi.fn().mockResolvedValue({ targets: {} }),
      setConfig: vi.fn(),
      pickFolder: vi.fn(),
      appInfo: vi.fn().mockResolvedValue({ homeOverride: false }),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Agents />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(await screen.findByText('Claude Code')).toBeInTheDocument();
    await waitFor(() => expect(agentsLatestVersions).toHaveBeenCalledTimes(1));
    expect(agentsLatestVersions).toHaveBeenCalledWith({ force: false });

    fireEvent.click(screen.getByRole('button', { name: '刷新检测' }));
    await waitFor(() =>
      expect(agentsProbe).toHaveBeenLastCalledWith({ force: true }),
    );
    expect(agentsLatestVersions).toHaveBeenCalledTimes(1);
  });
});
