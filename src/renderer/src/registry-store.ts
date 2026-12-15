import type { RegistryIndex } from '@shared/ipc';
import { api } from './api';

let cached: RegistryIndex | null = null;
let pending: Promise<RegistryIndex | null> | null = null;
let generation = 0;

export function loadRegistryIndex(
  options: { force?: boolean } = {},
): Promise<RegistryIndex | null> {
  if (options.force) clearRegistryIndex();
  if (cached) return Promise.resolve(cached);
  if (pending) return pending;
  const current = generation;
  pending = (api.registryIndex() as Promise<RegistryIndex | null>)
    .then((index) => {
      if (current === generation) cached = index;
      return index;
    })
    .finally(() => {
      if (current === generation) pending = null;
    });
  return pending;
}

export function setRegistryIndex(index: RegistryIndex | null): void {
  generation += 1;
  cached = index;
  pending = null;
}

export function clearRegistryIndex(): void {
  generation += 1;
  cached = null;
  pending = null;
}
