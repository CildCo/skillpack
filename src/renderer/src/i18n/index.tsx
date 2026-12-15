import type { AppLanguage } from '@shared/ipc';
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { CATEGORY_KEYS } from './categories';
import { formatDateTime } from './format';
import { en, type MessageKey } from './messages.en';
import { zh } from './messages.zh';

const dictionaries: Record<AppLanguage, Record<MessageKey, string>> = {
  en,
  'zh-CN': zh,
};

interface I18nValue {
  locale: AppLanguage;
  setLocale: (locale: AppLanguage) => void;
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nValue | null>(null);

function interpolate(
  template: string,
  params?: Record<string, string | number>,
): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

export function countKey(
  base: string,
  locale: AppLanguage,
  count: number,
): MessageKey {
  const plural = new Intl.PluralRules(locale).select(count);
  return `${base}.${plural === 'one' ? 'one' : 'other'}` as MessageKey;
}

export function categoryLabel(locale: AppLanguage, value: string): string {
  const key = CATEGORY_KEYS[value];
  return key ? (dictionaries[locale][key as MessageKey] ?? value) : value;
}

export function categoryLabels(locale: AppLanguage): Record<string, string> {
  return Object.fromEntries(
    Object.keys(CATEGORY_KEYS).map((value) => [
      value,
      categoryLabel(locale, value),
    ]),
  );
}

export function I18nProvider({
  initialLocale,
  children,
}: {
  initialLocale: AppLanguage;
  children: ReactNode;
}) {
  const [locale, setLocale] = useState<AppLanguage>(initialLocale);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  const value = useMemo<I18nValue>(
    () => ({
      locale,
      setLocale,
      t: (key, params) =>
        interpolate(
          dictionaries[locale][key] ?? dictionaries.en[key] ?? key,
          params,
        ),
    }),
    [locale],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n must be used inside I18nProvider');
  return value;
}

export type { MessageKey };
export { formatDateTime };
