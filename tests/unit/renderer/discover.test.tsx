// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Discover } from '../../../src/renderer/src/pages/Discover';
import {
  clearRegistryIndex,
  clearRegistryStatus,
  getCachedRegistryStatus,
} from '../../../src/renderer/src/registry-store';
import { clearRegistryTranslations } from '../../../src/renderer/src/translation-store';
import { renderWithI18n } from './render';

const entry = {
  id: 'obra-superpowers-brainstorming',
  name: 'brainstorming',
  description: 'Turn ideas into designs',
  source: {
    repo: 'obra/superpowers',
    path: 'skills/brainstorming',
    ref: 'main',
    commit: 'a'.repeat(40),
    url: 'https://github.com/obra/superpowers',
    archiveUrl: `https://codeload.github.com/obra/superpowers/tar.gz/${'a'.repeat(40)}`,
  },
  license: 'MIT',
  stars: 10,
  lastCommit: '2026-12-10T00:00:00Z',
  categories: ['planning'],
  compatibility: { claude: { support: 'native', tested: true } },
  audit: { high: 0, medium: 0, low: 0, top: [], scannedAt: 'x' },
  hash: 'b'.repeat(64),
  readmeExcerpt: 'Ask questions.',
  tier: 'community',
};

beforeEach(() => {
  clearRegistryIndex();
  clearRegistryStatus();
  clearRegistryTranslations();
});

describe('Discover', () => {
  it('loads the cached index, filters, and opens details', async () => {
    window.skillpack = {
      registryStatus: vi.fn().mockResolvedValue({
        configured: true,
        sourceUrl: 'https://example.test/index.json',
        fetchedAt: '2026-12-10T00:00:00Z',
        entryCount: 1,
        fromCache: true,
        lastCheckedAt: null,
      }),
      getConfig: vi
        .fn()
        .mockResolvedValue({ registry: { updateCheck: 'off' } }),
      registryCheckUpdate: vi.fn(),
      registryIndex: vi.fn().mockResolvedValue({
        schemaVersion: 1,
        generatedAt: '2026-12-10T00:00:00Z',
        registryUrl: 'https://example.test/index.json',
        entries: [entry],
      }),
      registryRefresh: vi.fn(),
      detect: vi.fn().mockResolvedValue([]),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Discover />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(await screen.findByText('brainstorming')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('搜索商店'), {
      target: { value: 'nothing' },
    });
    await waitFor(() => expect(screen.queryByText('brainstorming')).toBeNull());
  });

  it('filters by agent', async () => {
    window.skillpack = {
      registryStatus: vi.fn().mockResolvedValue({
        configured: true,
        sourceUrl: 'https://example.test/index.json',
        fetchedAt: '2026-12-10T00:00:00Z',
        entryCount: 1,
        fromCache: true,
        lastCheckedAt: null,
      }),
      getConfig: vi
        .fn()
        .mockResolvedValue({ registry: { updateCheck: 'off' } }),
      registryCheckUpdate: vi.fn(),
      registryIndex: vi.fn().mockResolvedValue({
        schemaVersion: 1,
        generatedAt: '2026-12-10T00:00:00Z',
        registryUrl: 'https://example.test/index.json',
        entries: [entry],
      }),
      registryRefresh: vi.fn(),
      detect: vi.fn().mockResolvedValue([]),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Discover />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(await screen.findByText('brainstorming')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '筛选' }));
    fireEvent.change(screen.getByLabelText('Agent'), {
      target: { value: 'codex' },
    });
    await waitFor(() => expect(screen.queryByText('brainstorming')).toBeNull());
  });

  it('shows a refresh prompt when no index is cached', async () => {
    window.skillpack = {
      registryStatus: vi.fn().mockResolvedValue({
        configured: true,
        sourceUrl: 'https://example.test/index.json',
        fetchedAt: null,
        entryCount: 0,
        fromCache: false,
        lastCheckedAt: null,
      }),
      getConfig: vi
        .fn()
        .mockResolvedValue({ registry: { updateCheck: 'off' } }),
      registryCheckUpdate: vi.fn(),
      registryIndex: vi.fn().mockResolvedValue(null),
      registryRefresh: vi.fn(),
      detect: vi.fn().mockResolvedValue([]),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Discover />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(await screen.findByText('还没有商店索引')).toBeInTheDocument();
  });

  it('checks for index updates and refreshes from the banner', async () => {
    const registryRefresh = vi.fn().mockResolvedValue({
      schemaVersion: 1,
      generatedAt: '2026-12-11T00:00:00Z',
      registryUrl: 'https://example.test/index.json',
      entries: [entry],
    });
    window.skillpack = {
      registryStatus: vi.fn().mockResolvedValue({
        configured: true,
        sourceUrl: 'https://example.test/index.json',
        fetchedAt: '2026-12-10T00:00:00Z',
        entryCount: 1,
        fromCache: true,
        lastCheckedAt: null,
      }),
      registryIndex: vi.fn().mockResolvedValue({
        schemaVersion: 1,
        generatedAt: '2026-12-10T00:00:00Z',
        registryUrl: 'https://example.test/index.json',
        entries: [entry],
      }),
      registryRefresh,
      getConfig: vi
        .fn()
        .mockResolvedValue({ registry: { updateCheck: 'daily' } }),
      registryCheckUpdate: vi.fn().mockResolvedValue({
        available: true,
        checkedAt: '2026-12-10T00:00:00Z',
        local: { generatedAt: 'x', entryCount: 1, indexHash: 'a'.repeat(64) },
        remote: {
          generatedAt: '2026-12-11T00:00:00Z',
          entryCount: 323,
          indexHash: 'b'.repeat(64),
        },
      }),
      detect: vi.fn().mockResolvedValue([]),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Discover />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(await screen.findByText('索引有更新：1 → 323')).toBeInTheDocument();
    fireEvent.click(screen.getByText('更新'));
    await waitFor(() => expect(registryRefresh).toHaveBeenCalled());
  });

  it('shows a check failure banner when the meta check errors', async () => {
    window.skillpack = {
      registryStatus: vi.fn().mockResolvedValue({
        configured: true,
        sourceUrl: 'https://example.test/index.json',
        fetchedAt: '2026-12-10T00:00:00Z',
        entryCount: 1,
        fromCache: true,
        lastCheckedAt: null,
      }),
      registryIndex: vi.fn().mockResolvedValue({
        schemaVersion: 1,
        generatedAt: '2026-12-10T00:00:00Z',
        registryUrl: 'https://example.test/index.json',
        entries: [entry],
      }),
      registryRefresh: vi.fn(),
      getConfig: vi
        .fn()
        .mockResolvedValue({ registry: { updateCheck: 'daily' } }),
      registryCheckUpdate: vi.fn().mockResolvedValue({
        available: false,
        checkedAt: '2026-12-10T00:00:00Z',
        local: { generatedAt: 'x', entryCount: 1, indexHash: 'a'.repeat(64) },
        remote: null,
        error: 'HTTP 500',
      }),
      detect: vi.fn().mockResolvedValue([]),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Discover />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(await screen.findByText('检查失败，稍后重试')).toBeInTheDocument();
  });

  it('shows a persisted update without rechecking within the interval', async () => {
    const check = vi.fn();
    window.skillpack = {
      registryStatus: vi.fn().mockResolvedValue({
        configured: true,
        sourceUrl: 'https://example.test/index.json',
        fetchedAt: '2026-12-10T00:00:00Z',
        entryCount: 1,
        fromCache: true,
        lastCheckedAt: new Date().toISOString(),
        updateAvailable: true,
        remoteEntryCount: 323,
      }),
      registryIndex: vi.fn().mockResolvedValue({
        schemaVersion: 1,
        generatedAt: '2026-12-10T00:00:00Z',
        registryUrl: 'https://example.test/index.json',
        entries: [entry],
      }),
      registryRefresh: vi.fn(),
      getConfig: vi
        .fn()
        .mockResolvedValue({ registry: { updateCheck: 'daily' } }),
      registryCheckUpdate: check,
      detect: vi.fn().mockResolvedValue([]),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Discover />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(await screen.findByText('索引有更新：1 → 323')).toBeInTheDocument();
    expect(check).not.toHaveBeenCalled();
  });

  it('shows active filter chips and clears them', async () => {
    window.skillpack = {
      registryStatus: vi.fn().mockResolvedValue({
        configured: true,
        sourceUrl: 'https://example.test/index.json',
        fetchedAt: '2026-12-10T00:00:00Z',
        entryCount: 1,
        fromCache: true,
        lastCheckedAt: null,
      }),
      registryIndex: vi.fn().mockResolvedValue({
        schemaVersion: 1,
        generatedAt: '2026-12-10T00:00:00Z',
        registryUrl: 'https://example.test/index.json',
        entries: [entry],
      }),
      registryRefresh: vi.fn(),
      getConfig: vi
        .fn()
        .mockResolvedValue({ registry: { updateCheck: 'off' } }),
      registryCheckUpdate: vi.fn(),
      detect: vi.fn().mockResolvedValue([]),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Discover />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(await screen.findByText('brainstorming')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '筛选' }));
    fireEvent.change(screen.getByLabelText('分类'), {
      target: { value: 'planning' },
    });
    expect(await screen.findByText('分类: planning')).toBeInTheDocument();
    fireEvent.click(screen.getByText('清除全部'));
    await waitFor(() =>
      expect(screen.queryByText('分类: planning')).toBeNull(),
    );
  });

  it('switches to the all tier and shows official entries', async () => {
    const official = {
      ...entry,
      id: 'official-skill',
      name: 'official-skill',
      tier: 'official',
    };
    window.skillpack = {
      registryStatus: vi.fn().mockResolvedValue({
        configured: true,
        sourceUrl: 'https://example.test/index.json',
        fetchedAt: '2026-12-10T00:00:00Z',
        entryCount: 2,
        fromCache: true,
        lastCheckedAt: null,
      }),
      registryIndex: vi.fn().mockResolvedValue({
        schemaVersion: 1,
        generatedAt: '2026-12-10T00:00:00Z',
        registryUrl: 'https://example.test/index.json',
        entries: [entry, official],
      }),
      registryRefresh: vi.fn(),
      getConfig: vi
        .fn()
        .mockResolvedValue({ registry: { updateCheck: 'off' } }),
      registryCheckUpdate: vi.fn(),
      detect: vi.fn().mockResolvedValue([]),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Discover />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(await screen.findByText('brainstorming')).toBeInTheDocument();
    expect(await screen.findByText('official-skill')).toBeInTheDocument();
    fireEvent.click(
      within(screen.getByRole('group', { name: '来源与安装' })).getByRole(
        'button',
        {
          name: /社区来源/,
        },
      ),
    );
    await waitFor(() =>
      expect(screen.queryByText('official-skill')).toBeNull(),
    );
    fireEvent.click(screen.getByRole('button', { name: /全部/ }));
    expect(await screen.findByText('official-skill')).toBeInTheDocument();
  });

  it('renders only a window of a large result set', async () => {
    const many = Array.from({ length: 200 }, (_, index) => ({
      ...entry,
      id: `entry-${index}`,
      name: `skill-${index}`,
    }));
    window.skillpack = {
      registryStatus: vi.fn().mockResolvedValue({
        configured: true,
        sourceUrl: 'https://example.test/index.json',
        fetchedAt: '2026-12-10T00:00:00Z',
        entryCount: many.length,
        fromCache: true,
        lastCheckedAt: null,
      }),
      registryIndex: vi.fn().mockResolvedValue({
        schemaVersion: 1,
        generatedAt: '2026-12-10T00:00:00Z',
        registryUrl: 'https://example.test/index.json',
        entries: many,
      }),
      registryRefresh: vi.fn(),
      getConfig: vi
        .fn()
        .mockResolvedValue({ registry: { updateCheck: 'off' } }),
      registryCheckUpdate: vi.fn(),
      detect: vi.fn().mockResolvedValue([]),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Discover />
      </MemoryRouter>,
      'zh-CN',
    );
    const cards = await screen.findAllByTestId('registry-card');
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.length).toBeLessThan(many.length);
  });

  it('renders Discover controls in English', async () => {
    window.skillpack = {
      registryStatus: vi.fn().mockResolvedValue({
        configured: true,
        sourceUrl: 'https://example.test/index.json',
        fetchedAt: '2026-12-10T00:00:00Z',
        entryCount: 1,
        fromCache: true,
        lastCheckedAt: null,
      }),
      registryIndex: vi.fn().mockResolvedValue({
        schemaVersion: 1,
        generatedAt: '2026-12-10T00:00:00Z',
        registryUrl: 'https://example.test/index.json',
        entries: [entry],
      }),
      registryRefresh: vi.fn(),
      getConfig: vi.fn().mockResolvedValue({
        language: 'en',
        registry: { updateCheck: 'off' },
      }),
      registryCheckUpdate: vi.fn(),
      detect: vi.fn().mockResolvedValue([]),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Discover />
      </MemoryRouter>,
      'en',
    );
    expect(
      await screen.findByPlaceholderText('Search registry'),
    ).toBeInTheDocument();
    const tierGroup = screen.getByRole('group', { name: 'Source & install' });
    expect(
      within(tierGroup).getByRole('button', { name: /Community source/ }),
    ).toHaveAttribute(
      'title',
      'Maintained by the community; not a guarantee of safety.',
    );
    expect(
      within(tierGroup).getByRole('button', { name: /Official source/ }),
    ).toHaveAttribute(
      'title',
      'Source repository is maintained by the project or vendor; not a guarantee of safety.',
    );
    expect(screen.getByText(/Cached index · 1 entry/)).toBeInTheDocument();
    expect(
      screen.queryByText(/Labels: Official source/),
    ).not.toBeInTheDocument();
    expect(screen.getByText('brainstorming')).toBeInTheDocument();
  });
});

describe('Discover tier default', () => {
  it('shows every tier by default and labels each filter with its count', async () => {
    const community = {
      ...entry,
      id: 'community-skill',
      name: 'community-skill',
      tier: 'community',
    };
    window.skillpack = {
      registryStatus: vi.fn().mockResolvedValue({
        configured: true,
        sourceUrl: 'https://example.test/index.json',
        fetchedAt: '2026-12-10T00:00:00Z',
        entryCount: 2,
        fromCache: true,
        lastCheckedAt: null,
      }),
      getConfig: vi
        .fn()
        .mockResolvedValue({ registry: { updateCheck: 'off' } }),
      registryCheckUpdate: vi.fn(),
      registryIndex: vi.fn().mockResolvedValue({
        schemaVersion: 2,
        generatedAt: '2026-12-10T00:00:00Z',
        registryUrl: 'https://example.test/index.json',
        entries: [entry, community],
      }),
      registryRefresh: vi.fn(),
      detect: vi.fn().mockResolvedValue([]),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Discover />
      </MemoryRouter>,
      'en',
    );
    expect(await screen.findByText('brainstorming')).toBeInTheDocument();
    expect(screen.getByText('community-skill')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /All 2/ })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Community source 2/ }),
    ).toBeInTheDocument();
  });
});

describe('Discover translations', () => {
  it('shows translated descriptions and searches both languages', async () => {
    window.skillpack = {
      registryStatus: vi.fn().mockResolvedValue({
        configured: true,
        sourceUrl: 'https://example.test/index.json',
        fetchedAt: '2026-12-10T00:00:00Z',
        entryCount: 1,
        fromCache: true,
        lastCheckedAt: null,
      }),
      getConfig: vi
        .fn()
        .mockResolvedValue({ registry: { updateCheck: 'off' } }),
      registryCheckUpdate: vi.fn(),
      registryIndex: vi.fn().mockResolvedValue({
        schemaVersion: 2,
        generatedAt: '2026-12-10T00:00:00Z',
        registryUrl: 'https://example.test/index.json',
        entries: [entry],
      }),
      registryTranslations: vi.fn().mockResolvedValue({
        entries: { 'obra-superpowers-brainstorming': '把想法变成设计' },
        skills: {},
      }),
      registryRefresh: vi.fn(),
      detect: vi.fn().mockResolvedValue([]),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Discover />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(await screen.findByText('把想法变成设计')).toBeInTheDocument();
    const search = screen.getByPlaceholderText('搜索商店');
    fireEvent.change(search, { target: { value: '想法' } });
    await waitFor(() =>
      expect(screen.getByText('把想法变成设计')).toBeInTheDocument(),
    );
    fireEvent.change(search, { target: { value: 'design' } });
    await waitFor(() =>
      expect(screen.getByText('把想法变成设计')).toBeInTheDocument(),
    );
  });
});

describe('Discover refresh status', () => {
  it('clears update availability after refreshing the index', async () => {
    const staleStatus = {
      configured: true,
      sourceUrl: 'https://example.test/index.json',
      fetchedAt: '2026-12-10T00:00:00Z',
      entryCount: 1,
      fromCache: true,
      lastCheckedAt: new Date().toISOString(),
      updateAvailable: true,
      remoteEntryCount: 3,
    };
    const freshStatus = {
      ...staleStatus,
      entryCount: 3,
      updateAvailable: false,
      remoteEntryCount: 3,
      fetchedAt: '2026-12-11T00:00:00Z',
    };
    const registryStatus = vi
      .fn()
      .mockResolvedValueOnce(staleStatus)
      .mockResolvedValue(freshStatus);
    window.skillpack = {
      registryStatus,
      registryIndex: vi.fn().mockResolvedValue({
        schemaVersion: 1,
        generatedAt: '2026-12-10T00:00:00Z',
        registryUrl: 'https://example.test/index.json',
        entries: [entry],
      }),
      registryRefresh: vi.fn().mockResolvedValue({
        schemaVersion: 1,
        generatedAt: '2026-12-11T00:00:00Z',
        registryUrl: 'https://example.test/index.json',
        entries: [entry],
      }),
      getConfig: vi
        .fn()
        .mockResolvedValue({ registry: { updateCheck: 'daily' } }),
      registryCheckUpdate: vi.fn(),
      registryMeta: vi.fn().mockResolvedValue(null),
      detect: vi.fn().mockResolvedValue([]),
    } as never;
    renderWithI18n(
      <MemoryRouter>
        <Discover />
      </MemoryRouter>,
      'zh-CN',
    );
    expect(await screen.findByText('索引有更新：1 → 3')).toBeInTheDocument();
    fireEvent.click(screen.getByText('更新'));
    await waitFor(() =>
      expect(getCachedRegistryStatus()?.updateAvailable).toBe(false),
    );
    expect(screen.queryByText(/索引有更新/)).not.toBeInTheDocument();
    expect(registryStatus).toHaveBeenCalledTimes(2);
  });
});
