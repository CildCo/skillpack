// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Agents } from '../../../src/renderer/src/pages/Agents';
import { renderWithI18n } from './render';

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

beforeEach(() => {
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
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
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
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
    fireEvent.click(await screen.findByRole('button', { name: 'Edit path' }));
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
    await screen.findByText('Custom path');
    fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }));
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
    fireEvent.click(await screen.findByRole('button', { name: 'Edit path' }));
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
});
