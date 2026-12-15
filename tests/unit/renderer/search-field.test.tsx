// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SearchField } from '../../../src/renderer/src/components/SearchField';
import { renderWithI18n } from './render';

describe('SearchField', () => {
  it('focuses on slash and clears on escape', () => {
    const onChange = vi.fn();
    renderWithI18n(
      <SearchField value="hello" onChange={onChange} placeholder="Search" />,
      'en',
    );
    const input = screen.getByPlaceholderText('Search') as HTMLInputElement;
    fireEvent.keyDown(document, { key: '/' });
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onChange).toHaveBeenCalledWith('');
  });

  it('does not steal slash typed in an input', () => {
    const onChange = vi.fn();
    renderWithI18n(
      <div>
        <input aria-label="other" />
        <SearchField value="" onChange={onChange} placeholder="Search" />
      </div>,
      'en',
    );
    const other = screen.getByLabelText('other');
    other.focus();
    fireEvent.keyDown(other, { key: '/' });
    expect(document.activeElement).toBe(other);
  });

  it('clears with the clear button and shows the localized label', () => {
    const onChange = vi.fn();
    renderWithI18n(
      <SearchField value="abc" onChange={onChange} placeholder="Search" />,
      'zh-CN',
    );
    fireEvent.click(screen.getByLabelText('清空搜索'));
    expect(onChange).toHaveBeenCalledWith('');
  });

  it('does not hijack slash while a dialog is open', () => {
    renderWithI18n(
      <div>
        <div role="dialog">
          <input aria-label="dialog-input" />
        </div>
        <SearchField value="" onChange={() => undefined} placeholder="Search" />
      </div>,
      'en',
    );
    const dialogInput = screen.getByLabelText('dialog-input');
    dialogInput.focus();
    fireEvent.keyDown(document, { key: '/' });
    expect(document.activeElement).toBe(dialogInput);
  });
});
