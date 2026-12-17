// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetInstalledStore } from '../../../src/renderer/src/installed-store';
import { SettingsDialog } from '../../../src/renderer/src/pages/Settings';
import {
  clearRegistryIndex,
  clearRegistryStatus,
} from '../../../src/renderer/src/registry-store';
import { clearRegistryTranslations } from '../../../src/renderer/src/translation-store';
import { renderWithI18n } from './render';

function config(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    language: 'en',
    theme: 'system',
    closeBehavior: 'quit',
    content: { failOn: 'none' as const },
    targets: {},
    registry: { updateCheck: 'daily' },
    ...overrides,
  };
}

const appInfo = {
  version: '0.3.0',
  runtime: 'Tauri v2',
  webview: 'WebView2',
  license: 'MIT',
  dataDir: '/h/.skillpack',
  configPath: '/h/.skillpack/config.json',
  lockPath: '/h/.skillpack/lock.json',
};

function mockApi(overrides: Record<string, unknown> = {}) {
  window.skillpack = {
    getConfig: vi.fn().mockResolvedValue(config()),
    setConfig: vi.fn().mockResolvedValue(undefined),
    resetConfig: vi.fn().mockResolvedValue(config()),
    registryStatus: vi.fn().mockResolvedValue({
      configured: true,
      sourceUrl: null,
      fetchedAt: null,
      entryCount: 0,
      fromCache: false,
      lastCheckedAt: null,
      updateAvailable: false,
      remoteEntryCount: null,
    }),
    registryClearCache: vi.fn().mockResolvedValue(undefined),
    registryCheckUpdate: vi.fn().mockResolvedValue({
      available: false,
      checkedAt: '2026-12-10T00:00:00Z',
      local: { generatedAt: 'x', entryCount: 0, indexHash: 'a'.repeat(64) },
      remote: null,
    }),
    appInfo: vi.fn().mockResolvedValue(appInfo),
    exportConfig: vi.fn().mockResolvedValue('/tmp/config.json'),
    importConfig: vi.fn().mockResolvedValue(null),
    registryMeta: vi.fn().mockResolvedValue(null),
    ...overrides,
  } as never;
}

function renderSettings(locale: 'en' | 'zh-CN' = 'en') {
  return renderWithI18n(
    <MemoryRouter>
      <SettingsDialog open onClose={() => undefined} />
    </MemoryRouter>,
    locale,
  );
}

describe('Settings', () => {
  beforeEach(() => {
    localStorage.clear();
    clearRegistryIndex();
    clearRegistryStatus();
    clearRegistryTranslations();
    resetInstalledStore();
  });

  it('saves the theme and content check policy', async () => {
    mockApi();
    renderSettings();
    fireEvent.change(await screen.findByLabelText('Install check'), {
      target: { value: 'review' },
    });
    await waitFor(() =>
      expect(window.skillpack.setConfig).toHaveBeenCalledWith(
        expect.objectContaining({ content: { failOn: 'review' } }),
      ),
    );
  });

  it('saves the window close behavior', async () => {
    const setConfig = vi.fn().mockResolvedValue(undefined);
    mockApi({ setConfig });
    renderSettings();
    fireEvent.change(await screen.findByLabelText('When closing the window'), {
      target: { value: 'tray' },
    });
    await waitFor(() =>
      expect(setConfig).toHaveBeenCalledWith(
        expect.objectContaining({ closeBehavior: 'tray' }),
      ),
    );
    expect(screen.getByLabelText('When closing the window')).toHaveValue(
      'tray',
    );
  });

  it('shows the official index source and generated time', async () => {
    mockApi({
      registryStatus: vi.fn().mockResolvedValue({
        configured: true,
        custom: false,
        bundled: false,
        officialRepoUrl: 'https://github.com/o/r',
        indexSourceUrl:
          'https://raw.githubusercontent.com/o/r/main/registry/index.json',
        indexGeneratedAt: '2026-12-15T00:00:00Z',
        sourceUrl:
          'https://raw.githubusercontent.com/o/r/main/registry/index.json',
        fetchedAt: '2026-12-15T01:00:00Z',
        entryCount: 3,
        fromCache: true,
        lastCheckedAt: null,
        updateAvailable: false,
        remoteEntryCount: null,
      }),
    });
    renderSettings();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Store & updates' }),
    );
    expect(await screen.findByText('Official index')).toBeInTheDocument();
    expect(screen.getByText(/Last index: 3 entries/)).toBeInTheDocument();
  });

  it('resets only after confirmation', async () => {
    const resetConfig = vi.fn().mockResolvedValue(config());
    mockApi({ resetConfig });
    renderSettings();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Reset settings' }),
    );
    const dialogs = await screen.findAllByRole('dialog');
    const dialog = dialogs[dialogs.length - 1];
    expect(resetConfig).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(resetConfig).toHaveBeenCalledTimes(1));
  });

  it('saves the registry URL and clears the cache', async () => {
    const setConfig = vi.fn().mockResolvedValue(undefined);
    const clear = vi.fn().mockResolvedValue(undefined);
    mockApi({ setConfig, registryClearCache: clear });
    renderSettings();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Store & updates' }),
    );
    const url = await screen.findByLabelText('Registry index URL');
    fireEvent.change(url, {
      target: { value: 'https://example.test/next.json' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save custom index' }));
    await waitFor(() => expect(setConfig).toHaveBeenCalled());
    fireEvent.click(
      screen.getByRole('button', { name: 'Clear registry cache' }),
    );
    await waitFor(() => expect(clear).toHaveBeenCalled());
  });

  it('saves the update-check frequency and checks immediately', async () => {
    const setConfig = vi.fn().mockResolvedValue(undefined);
    const check = vi.fn().mockResolvedValue({
      available: false,
      checkedAt: '2026-12-10T00:00:00Z',
      local: { generatedAt: 'x', entryCount: 0, indexHash: 'a'.repeat(64) },
      remote: null,
    });
    mockApi({ setConfig, registryCheckUpdate: check });
    renderSettings();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Store & updates' }),
    );
    fireEvent.change(await screen.findByLabelText('Index update check'), {
      target: { value: 'off' },
    });
    await waitFor(() =>
      expect(setConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          registry: expect.objectContaining({ updateCheck: 'off' }),
        }),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Check now' }));
    await waitFor(() => expect(check).toHaveBeenCalled());
  });

  it('switches the interface language', async () => {
    const setConfig = vi.fn().mockResolvedValue(undefined);
    mockApi({ setConfig });
    renderSettings();
    fireEvent.change(await screen.findByLabelText('Language'), {
      target: { value: 'zh-CN' },
    });
    await waitFor(() =>
      expect(setConfig).toHaveBeenCalledWith(
        expect.objectContaining({ language: 'zh-CN' }),
      ),
    );
    expect(
      await screen.findByRole('heading', { name: '设置' }),
    ).toBeInTheDocument();
  });

  it('filters sections by the settings search', async () => {
    mockApi();
    renderSettings();
    fireEvent.change(await screen.findByPlaceholderText('Search settings'), {
      target: { value: 'registry' },
    });
    expect(screen.queryByText('Theme')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Registry index URL')).toBeInTheDocument();
    expect(screen.getByText('1 match')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Search settings'), {
      target: { value: 'zzz' },
    });
    expect(screen.getByText('No settings match')).toBeInTheDocument();
  });

  it('selects theme with segmented buttons and removes duplicate Agents section', async () => {
    const setConfig = vi.fn().mockResolvedValue(undefined);
    mockApi({ setConfig });
    renderSettings();
    fireEvent.click(await screen.findByRole('button', { name: 'Dark' }));
    await waitFor(() =>
      expect(setConfig).toHaveBeenCalledWith(
        expect.objectContaining({ theme: 'dark' }),
      ),
    );
    expect(
      screen.queryByRole('button', { name: 'Agents' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Store & updates' }));
    const customIndex = screen
      .getByText('Custom index (advanced)')
      .closest('details');
    expect(customIndex).not.toHaveAttribute('open');
  });

  it('copies diagnostics from the Data section', async () => {
    const diagnostics = vi.fn().mockResolvedValue('skillpack diagnostics');
    const copyText = vi.fn().mockResolvedValue(undefined);
    mockApi({ diagnostics, copyText });
    renderSettings();
    fireEvent.click(await screen.findByRole('button', { name: 'Data' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Copy diagnostics' }),
    );
    await waitFor(() =>
      expect(copyText).toHaveBeenCalledWith({
        text: 'skillpack diagnostics',
      }),
    );
    expect(diagnostics).toHaveBeenCalledTimes(1);
  });

  it('checks consistency and cleans unused cache', async () => {
    const checkConsistency = vi.fn().mockResolvedValue({
      ok: false,
      checkedAt: '2026-12-15T00:00:00Z',
      lockSkills: 1,
      lockPackages: 0,
      sourceCacheDirs: 1,
      issues: [
        {
          kind: 'unused-source-cache',
          path: '/h/.skillpack/cache/sources/abc',
          message:
            'downloaded source cache is not referenced by installed skills',
        },
      ],
    });
    const cleanupCache = vi.fn().mockResolvedValue({
      removed: ['abc'],
      warnings: [],
    });
    mockApi({ checkConsistency, cleanupCache });
    renderSettings();
    fireEvent.click(await screen.findByRole('button', { name: 'Data' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Check consistency' }),
    );
    expect(await screen.findByText('Unused source cache')).toBeInTheDocument();
    expect(
      screen.getByText('/h/.skillpack/cache/sources/abc'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clean unused cache' }));
    await waitFor(() => expect(cleanupCache).toHaveBeenCalled());
    await waitFor(() => expect(checkConsistency).toHaveBeenCalledTimes(2));
  });

  it('shows app information in About', async () => {
    mockApi();
    renderSettings();
    fireEvent.click(await screen.findByRole('button', { name: 'About' }));
    expect(await screen.findByText('0.3.0')).toBeInTheDocument();
    expect(screen.getByText('Tauri v2')).toBeInTheDocument();
    expect(screen.getByText('WebView2')).toBeInTheDocument();
    expect(screen.getByText('MIT')).toBeInTheDocument();
  });

  it('exports config', async () => {
    const exportConfig = vi.fn().mockResolvedValue('/tmp/config.json');
    mockApi({ exportConfig });
    renderSettings();
    fireEvent.click(await screen.findByRole('button', { name: 'Data' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Export config' }),
    );
    await waitFor(() => expect(exportConfig).toHaveBeenCalled());
  });

  it('imports config and applies it', async () => {
    const imported = config({ language: 'zh-CN', theme: 'dark' });
    const importConfig = vi.fn().mockResolvedValue(imported);
    mockApi({
      importConfig,
      getConfig: vi
        .fn()
        .mockResolvedValueOnce(config())
        .mockResolvedValue(imported),
    });
    renderSettings();
    fireEvent.click(await screen.findByRole('button', { name: 'Data' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Import config' }),
    );
    await waitFor(() => expect(importConfig).toHaveBeenCalled());
    expect(
      await screen.findByRole('heading', { name: '设置' }),
    ).toBeInTheDocument();
    expect(window.skillpack.registryStatus).toHaveBeenCalledTimes(2);
  });

  it('reloads registry status after clearing the cache', async () => {
    const registryStatus = vi.fn().mockResolvedValue({
      configured: true,
      sourceUrl: null,
      fetchedAt: null,
      entryCount: 0,
      fromCache: false,
      lastCheckedAt: null,
      updateAvailable: false,
      remoteEntryCount: null,
    });
    mockApi({
      registryStatus,
      registryClearCache: vi.fn().mockResolvedValue(undefined),
    });
    renderSettings();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Store & updates' }),
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Clear registry cache' }),
    );
    await waitFor(() =>
      expect(registryStatus.mock.calls.length).toBeGreaterThanOrEqual(2),
    );
  });
});
