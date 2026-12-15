// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { RegistryEntry } from '../../../src/core/types.js';
import { RegistryCard } from '../../../src/renderer/src/components/RegistryCard';
import { renderWithI18n } from './render';

function entry(
  skillCount: number,
  components?: { commands: number; agents: number; hooks: number },
): RegistryEntry {
  const skills = Array.from({ length: skillCount }, (_, index) => ({
    id: `skill-${index}`,
    name: `skill-${index}`,
    description: 'demo',
    path: `skills/skill-${index}`,
    hash: 'b'.repeat(64),
    files: [],
    audit: { high: 0, medium: 0, low: 0, top: [], scannedAt: 'x' },
  }));
  return {
    id: 'demo-package',
    name: 'demo-package',
    description: 'A package',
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
    audit: { high: 0, medium: 0, low: 0, top: [], scannedAt: 'x' },
    hash: 'c'.repeat(64),
    readmeExcerpt: '',
    tier: 'verified',
    kind: 'package',
    hosts: ['claude'],
    files: [],
    skills,
    ...(components ? { components } : {}),
  } as RegistryEntry;
}

describe('RegistryCard package display', () => {
  it('routes to the package skills section from the footer link', () => {
    const onOpenSkills = vi.fn();
    renderWithI18n(
      <RegistryCard
        entry={entry(2)}
        onOpen={vi.fn()}
        onOpenSkills={onOpenSkills}
      />,
      'en',
    );
    expect(screen.getByTestId('registry-card')).toHaveTextContent('2 skills');
    fireEvent.click(screen.getByRole('button', { name: 'View 2 skills' }));
    expect(onOpenSkills).toHaveBeenCalledTimes(1);
    expect(onOpenSkills.mock.calls[0][0].id).toBe('demo-package');
    expect(screen.queryByText('skill-0')).toBeNull();
  });

  it('lists a package that has no skills and nothing else installable', () => {
    renderWithI18n(
      <RegistryCard entry={entry(0)} onOpen={vi.fn()} onOpenSkills={vi.fn()} />,
      'en',
    );
    expect(screen.getByTestId('registry-card')).toHaveTextContent('0 skills');
    expect(screen.getByText('No installable skills')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /View .* skills/ })).toBeNull();
  });

  it('describes a component-only package and opens it', () => {
    const onOpen = vi.fn();
    renderWithI18n(
      <RegistryCard
        entry={entry(0, { commands: 1, agents: 0, hooks: 0 })}
        onOpen={onOpen}
        onOpenSkills={vi.fn()}
      />,
      'en',
    );
    expect(screen.getByTestId('registry-card')).toHaveTextContent(
      '1 commands · 0 agents · 0 hooks',
    );
    expect(screen.queryByText('No installable skills')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'View 1 components' }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0][0].id).toBe('demo-package');
  });

  it('labels an unlisted license without exposing the raw sentinel', () => {
    renderWithI18n(
      <RegistryCard
        entry={{ ...entry(1), license: 'unknown' }}
        onOpen={vi.fn()}
        onOpenSkills={vi.fn()}
      />,
      'en',
    );
    expect(screen.getByText('No license listed')).toBeInTheDocument();
    expect(
      screen.getByTitle(/Check the repository before use/),
    ).toBeInTheDocument();
    expect(screen.queryByText('unknown')).toBeNull();
  });
});
