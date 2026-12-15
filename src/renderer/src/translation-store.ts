import type { RegistryTranslations } from '@shared/ipc';
import { api } from './api';

const EMPTY: RegistryTranslations = { entries: {}, skills: {} };

let cached: RegistryTranslations | null = null;
let pending: Promise<RegistryTranslations> | null = null;

export function loadRegistryTranslations(): Promise<RegistryTranslations> {
  if (cached) return Promise.resolve(cached);
  if (pending) return pending;
  pending = (
    typeof api.registryTranslations === 'function'
      ? (api.registryTranslations() as Promise<RegistryTranslations>)
      : Promise.resolve(EMPTY)
  )
    .then((translations) => {
      cached = translations ?? EMPTY;
      return cached;
    })
    .catch(() => {
      cached = EMPTY;
      return EMPTY;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

export function clearRegistryTranslations(): void {
  cached = null;
  pending = null;
}
