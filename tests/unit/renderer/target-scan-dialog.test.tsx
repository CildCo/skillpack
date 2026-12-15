// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TargetScanDialog } from '../../../src/renderer/src/components/TargetScanDialog';
import { renderWithI18n } from './render';

describe('TargetScanDialog', () => {
  it('scans and adds a selected custom target', async () => {
    const setConfig = vi.fn().mockResolvedValue(undefined);
    const onAdded = vi.fn();
    const onClose = vi.fn();
    window.skillpack = {
      getConfig: vi.fn().mockResolvedValue({
        version: 1,
        language: 'en',
        theme: 'system',
        audit: { failOn: 'none' },
        targets: {},
      }),
      discoverTargets: vi.fn().mockResolvedValue({
        candidates: [
          {
            path: 'C:/work/skills',
            suggestedAgentId: null,
            suggestedLabel: 'skills',
            skillCount: 1,
            writable: true,
            configured: false,
            isKnownDefault: false,
            source: 'skills-dir',
          },
        ],
        scannedRoots: ['C:/Users/test'],
        truncated: false,
      }),
      pickFolder: vi.fn(),
      setConfig,
    } as never;
    renderWithI18n(
      <TargetScanDialog open onClose={onClose} onAdded={onAdded} />,
      'en',
    );
    fireEvent.click(await screen.findByText('Start scan'));
    expect(await screen.findByText('C:/work/skills')).toBeInTheDocument();
    expect(setConfig).not.toHaveBeenCalled();
    const boxes = screen.getAllByRole('checkbox');
    fireEvent.click(boxes[boxes.length - 1]);
    fireEvent.click(screen.getByText('Add selected'));
    await waitFor(() =>
      expect(setConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          targets: expect.objectContaining({
            'custom-skills': expect.objectContaining({
              skillsDir: 'C:/work/skills',
            }),
          }),
        }),
      ),
    );
    expect(onAdded).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('adds a second same-agent directory as a custom target', async () => {
    const setConfig = vi.fn().mockResolvedValue(undefined);
    window.skillpack = {
      getConfig: vi.fn().mockResolvedValue({
        version: 1,
        language: 'en',
        theme: 'system',
        audit: { failOn: 'none' },
        targets: {},
      }),
      discoverTargets: vi.fn().mockResolvedValue({
        candidates: [
          {
            path: 'C:/a/.claude/skills',
            suggestedAgentId: 'claude',
            suggestedLabel: 'Claude Code',
            skillCount: 2,
            writable: true,
            configured: false,
            isKnownDefault: false,
            source: 'known-path',
          },
          {
            path: 'C:/b/.claude/skills',
            suggestedAgentId: 'claude',
            suggestedLabel: 'Claude Code',
            skillCount: 1,
            writable: true,
            configured: false,
            isKnownDefault: false,
            source: 'known-path',
          },
        ],
        scannedRoots: ['C:/Users/test'],
        truncated: false,
      }),
      pickFolder: vi.fn(),
      setConfig,
    } as never;
    renderWithI18n(
      <TargetScanDialog
        open
        onClose={() => undefined}
        onAdded={() => undefined}
      />,
      'en',
    );
    fireEvent.click(await screen.findByText('Start scan'));
    await screen.findByText('C:/a/.claude/skills');
    const boxes = screen.getAllByRole('checkbox');
    fireEvent.click(boxes[0]);
    fireEvent.click(boxes[1]);
    fireEvent.click(screen.getByText('Add selected'));
    await waitFor(() => expect(setConfig).toHaveBeenCalled());
    const next = setConfig.mock.calls[0][0] as {
      targets: Record<string, { skillsDir: string }>;
    };
    expect(next.targets.claude.skillsDir).toBe('C:/a/.claude/skills');
    expect(next.targets['custom-skills-2']?.skillsDir).toBe(
      'C:/b/.claude/skills',
    );
  });

  it('shows scan guidance, scope radios, and no target id field', async () => {
    window.skillpack = {
      getConfig: vi.fn().mockResolvedValue({
        version: 1,
        language: 'en',
        theme: 'system',
        audit: { failOn: 'none' },
        targets: {},
      }),
      discoverTargets: vi.fn(),
      pickFolder: vi.fn(),
      appInfo: vi.fn().mockResolvedValue({
        home: 'C:/Users/test',
        realHome: 'C:/Users/test',
        homeOverride: false,
      }),
    } as never;
    renderWithI18n(
      <TargetScanDialog
        open
        onClose={() => undefined}
        onAdded={() => undefined}
      />,
      'en',
    );
    expect(
      await screen.findByText('Choose a scope and start scanning.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'User home' })).toBeChecked();
    expect(
      screen.getByRole('radio', { name: 'Choose folder' }),
    ).not.toBeChecked();
    expect(screen.queryByText('Target id')).not.toBeInTheDocument();
  });

  it('scans a chosen folder and tracks the selected count', async () => {
    const discoverTargets = vi.fn().mockResolvedValue({
      candidates: [
        {
          path: 'D:/work/skills',
          suggestedAgentId: null,
          suggestedLabel: 'skills',
          skillCount: 1,
          writable: true,
          configured: false,
          isKnownDefault: false,
          source: 'skills-dir',
        },
        {
          path: 'D:/work/more-skills',
          suggestedAgentId: null,
          suggestedLabel: 'more-skills',
          skillCount: 2,
          writable: true,
          configured: false,
          isKnownDefault: false,
          source: 'skill-md-parent',
        },
      ],
      scannedRoots: ['D:/work'],
      truncated: false,
    });
    window.skillpack = {
      getConfig: vi.fn().mockResolvedValue({
        version: 1,
        language: 'en',
        theme: 'system',
        audit: { failOn: 'none' },
        targets: {},
      }),
      discoverTargets,
      pickFolder: vi.fn().mockResolvedValue('D:/work'),
      setConfig: vi.fn().mockResolvedValue(undefined),
      appInfo: vi.fn().mockResolvedValue({
        home: 'C:/Users/test',
        realHome: 'C:/Users/test',
        homeOverride: false,
      }),
    } as never;
    renderWithI18n(
      <TargetScanDialog
        open
        onClose={() => undefined}
        onAdded={() => undefined}
      />,
      'en',
    );
    await screen.findByText('Choose a scope and start scanning.');
    fireEvent.click(screen.getByRole('radio', { name: 'Choose folder' }));
    fireEvent.click(screen.getByRole('button', { name: 'Choose folder…' }));
    await screen.findByText('D:/work');
    fireEvent.click(screen.getByRole('button', { name: 'Start scan' }));
    await screen.findByText('D:/work/skills');
    expect(discoverTargets).toHaveBeenCalledWith({
      includeHome: false,
      folder: 'D:/work',
    });
    expect(screen.getByText('0 selected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByText('0 selected')).toBeInTheDocument();
  });
});
