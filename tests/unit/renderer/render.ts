import type { AppLanguage } from '@shared/ipc';
import { render } from '@testing-library/react';
import { createElement, type ReactElement } from 'react';
import { I18nProvider } from '../../../src/renderer/src/i18n';

const Provider = I18nProvider as unknown as (props: {
  initialLocale: AppLanguage;
}) => ReactElement;

export function renderWithI18n(ui: ReactElement, locale: AppLanguage = 'en') {
  return render(createElement(Provider, { initialLocale: locale }, ui));
}
