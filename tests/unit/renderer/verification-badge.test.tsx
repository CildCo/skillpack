// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { VerificationBadge } from '../../../src/renderer/src/components/VerificationBadge';
import { renderWithI18n } from './render';

describe('VerificationBadge', () => {
  it('shows installed and visible counts separately', () => {
    renderWithI18n(<VerificationBadge installed={927} visible={184} />, 'en');
    expect(screen.getByText('Installed 927')).toBeInTheDocument();
    expect(screen.getByText('Visible to host 184')).toBeInTheDocument();
  });

  it('marks hosts that cannot be verified', () => {
    renderWithI18n(<VerificationBadge installed={3} visible={null} />, 'en');
    expect(screen.getByText('Not confirmed by host')).toBeInTheDocument();
  });
});

describe('VerificationBadge status mode', () => {
  it('shows a short status instead of counts', () => {
    renderWithI18n(<VerificationBadge status="visible" />, 'en');
    expect(screen.getByText('Visible')).toBeInTheDocument();
  });

  it('shows not visible when the host does not list it', () => {
    renderWithI18n(<VerificationBadge status="hidden" />, 'en');
    expect(screen.getByText('Not visible')).toBeInTheDocument();
  });
});
