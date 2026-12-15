import { describe, expect, it } from 'vitest';
import { nativeLabels } from '../../../src/shared/native-labels';

function keys(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix];
  return Object.entries(value).flatMap(([key, child]) =>
    keys(child, prefix ? `${prefix}.${key}` : key),
  );
}

describe('nativeLabels', () => {
  it('keeps English and Chinese labels in sync', () => {
    expect(keys(nativeLabels['zh-CN']).sort()).toEqual(
      keys(nativeLabels.en).sort(),
    );
  });

  it('has non-empty values', () => {
    const flatten = (value: unknown): string[] =>
      typeof value === 'string'
        ? [value]
        : Object.values(value as Record<string, unknown>).flatMap(flatten);
    for (const value of flatten(nativeLabels.en)) {
      expect(value.length).toBeGreaterThan(0);
    }
    for (const value of flatten(nativeLabels['zh-CN'])) {
      expect(value.length).toBeGreaterThan(0);
    }
  });

  it('actually translates menu labels', () => {
    expect(nativeLabels['zh-CN'].menu.file).not.toBe(nativeLabels.en.menu.file);
    expect(nativeLabels['zh-CN'].menu.edit).not.toBe(nativeLabels.en.menu.edit);
    expect(nativeLabels['zh-CN'].menu.about).not.toBe(
      nativeLabels.en.menu.about,
    );
  });

  it('translates the config import and export dialogs', () => {
    expect(nativeLabels.en.dialog.exportTitle).toMatch(/export/i);
    expect(nativeLabels.en.dialog.importConfirmTitle).toMatch(/import/i);
    expect(nativeLabels['zh-CN'].dialog.exportTitle).not.toBe(
      nativeLabels.en.dialog.exportTitle,
    );
    expect(nativeLabels['zh-CN'].dialog.importConfirmTitle).not.toBe(
      nativeLabels.en.dialog.importConfirmTitle,
    );
  });
});
