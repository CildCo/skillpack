// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RegistrySources } from '../../../src/renderer/src/components/RegistrySources';
import { renderWithI18n } from './render';

describe('RegistrySources', () => {
  it('lists index sources and opens an allowlisted marketplace', async () => {
    const openExternal = vi.fn().mockResolvedValue(undefined);
    window.skillpack = {
      registryMeta: vi.fn().mockResolvedValue({
        schemaVersion: 1,
        generatedAt: '2026-12-10T00:00:00Z',
        entryCount: 3,
        tierCounts: { official: 0, verified: 0, community: 3, blocked: 0 },
        sources: [
          { id: 'example', type: 'github-repo', count: 3 },
          {
            id: 'skills-sh',
            type: 'marketplace',
            count: 0,
            url: 'https://skills.sh/',
          },
        ],
        indexHash: 'a'.repeat(64),
        indexUrl: 'https://example.test/index.json',
      }),
      openExternal,
    } as never;
    renderWithI18n(<RegistrySources onClose={() => undefined} />, 'zh-CN');
    expect(await screen.findByText('example')).toBeInTheDocument();
    expect(screen.getByText('skills.sh')).toBeInTheDocument();
    fireEvent.click(screen.getByText('打开'));
    await waitFor(() =>
      expect(openExternal).toHaveBeenCalledWith('https://skills.sh/'),
    );
  });
});
