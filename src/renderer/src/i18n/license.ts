import type { MessageKey } from './messages.en';

export type Translate = (
  key: MessageKey,
  params?: Record<string, string | number>,
) => string;

function isUnlisted(value: string): boolean {
  return (
    value === '' || /^unknown$/i.test(value) || /^noassertion$/i.test(value)
  );
}

export function licenseLabel(license: string, t: Translate): string {
  const value = license.trim();
  if (isUnlisted(value)) return t('license.unknown');
  if (/^see license in/i.test(value)) return t('license.seeFile');
  return value;
}

export function licenseNote(license: string, t: Translate): string | undefined {
  const value = license.trim();
  if (isUnlisted(value)) return t('license.unknown.note');
  if (/^see license in/i.test(value)) return t('license.seeFile.note');
  return undefined;
}
