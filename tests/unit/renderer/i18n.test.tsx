// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  categoryLabel,
  countKey,
  formatDateTime,
  I18nProvider,
  useI18n,
} from '../../../src/renderer/src/i18n';
import { en } from '../../../src/renderer/src/i18n/messages.en';
import { zh } from '../../../src/renderer/src/i18n/messages.zh';

function Probe() {
  const { locale, setLocale, t } = useI18n();
  return (
    <>
      <span>{locale}</span>
      <span>{t('nav.discover')}</span>
      <span>{t(countKey('discover.totalCount', locale, 2), { count: 2 })}</span>
      <button type="button" onClick={() => setLocale('zh-CN')}>
        switch
      </button>
    </>
  );
}

describe('i18n', () => {
  it('keeps the English and Chinese dictionaries in sync', () => {
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
    for (const value of Object.values(zh)) {
      expect(value.length).toBeGreaterThan(0);
    }
    for (const value of Object.values(en)) {
      expect(value.length).toBeGreaterThan(0);
    }
  });

  it('switches locale and interpolates counts', () => {
    render(
      <I18nProvider initialLocale="en">
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByText('en')).toBeInTheDocument();
    expect(screen.getByText('Discover')).toBeInTheDocument();
    expect(screen.getByText('2 entries')).toBeInTheDocument();
    fireEvent.click(screen.getByText('switch'));
    expect(screen.getByText('发现')).toBeInTheDocument();
    expect(screen.getByText('共 2 条')).toBeInTheDocument();
  });

  it('maps categories and formats dates', () => {
    expect(categoryLabel('en', 'design')).toBe('Design');
    expect(categoryLabel('zh-CN', 'design')).toBe('设计');
    expect(categoryLabel('en', 'custom')).toBe('custom');
    expect(formatDateTime('2026-12-10T00:00:00Z', 'en')).not.toBe('');
    expect(formatDateTime('not-a-date', 'en')).toBe('not-a-date');
  });
});
