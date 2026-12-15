// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AddTargetDialog } from '../../../src/renderer/src/components/AddTargetDialog';
import { renderWithI18n } from './render';

const claude = {
  id: 'claude',
  name: 'Claude Code',
  skillsDir: 'C:/Users/demo/.claude/skills',
  pathSource: 'default',
  known: true,
  exists: true,
  writable: true,
  skillCount: 1,
};

function mockApi(overrides: Record<string, unknown> = {}) {
  window.skillpack = {
    getConfig: vi.fn().mockResolvedValue({
      version: 1,
      theme: 'system',
      audit: { failOn: 'none' },
      targets: {},
    }),
    setConfig: vi.fn().mockResolvedValue(undefined),
    pickFolder: vi.fn(),
    ...overrides,
  } as never;
}

describe('AddTargetDialog', () => {
  it('adds a custom directory with a display name from the folder picker', async () => {
    mockApi({ pickFolder: vi.fn().mockResolvedValue('D:/My Skills') });
    const onAdded = vi.fn();
    renderWithI18n(
      <AddTargetDialog
        open
        targets={[claude] as never}
        onOpenChange={vi.fn()}
        onAdded={onAdded}
        onScan={vi.fn()}
      />,
      'zh-CN',
    );
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: '浏览' }));
    await waitFor(() =>
      expect(within(dialog).getByLabelText('技能目录')).toHaveValue(
        'D:/My Skills',
      ),
    );
    expect(within(dialog).getByLabelText('名称')).toHaveValue('My Skills');

    fireEvent.click(within(dialog).getByRole('button', { name: '添加' }));
    await waitFor(() =>
      expect(window.skillpack.setConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          targets: expect.objectContaining({
            'custom-my-skills': expect.objectContaining({
              name: 'My Skills',
              skillsDir: 'D:/My Skills',
              enabled: true,
            }),
          }),
        }),
      ),
    );
    expect(onAdded).toHaveBeenCalled();
  });

  it('rejects relative and duplicate directories', async () => {
    mockApi();
    renderWithI18n(
      <AddTargetDialog
        open
        targets={[claude] as never}
        onOpenChange={vi.fn()}
        onAdded={vi.fn()}
        onScan={vi.fn()}
      />,
      'zh-CN',
    );
    const dialog = await screen.findByRole('dialog');
    const pathInput = within(dialog).getByLabelText('技能目录');
    const add = within(dialog).getByRole('button', { name: '添加' });

    fireEvent.change(pathInput, { target: { value: 'relative/skills' } });
    fireEvent.click(add);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      '请输入绝对路径。',
    );

    fireEvent.change(pathInput, {
      target: { value: 'C:/Users/demo/.claude/skills' },
    });
    fireEvent.click(add);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      '这个目录已经添加过了。',
    );
    expect(window.skillpack.setConfig).not.toHaveBeenCalled();
  });

  it('hands off to the scan flow', async () => {
    mockApi();
    const onScan = vi.fn();
    renderWithI18n(
      <AddTargetDialog
        open
        targets={[claude] as never}
        onOpenChange={vi.fn()}
        onAdded={vi.fn()}
        onScan={onScan}
      />,
      'zh-CN',
    );
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(
      within(dialog).getByRole('button', { name: '扫描本机已有目录' }),
    );
    expect(onScan).toHaveBeenCalled();
  });
});
