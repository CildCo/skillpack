import type { RegistryIndex, RegistryStatus } from '@shared/ipc';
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

let statusCached: RegistryStatus | null = null;
let statusPending: Promise<RegistryStatus | null> | null = null;
let statusGeneration = 0;

export function getCachedRegistryStatus(): RegistryStatus | null {
  return statusCached;
}

export function loadRegistryStatus(
  options: { force?: boolean } = {},
): Promise<RegistryStatus | null> {
  if (!options.force) {
    if (statusCached) return Promise.resolve(statusCached);
    if (statusPending) return statusPending;
  } else {
    statusGeneration += 1;
    statusPending = null;
  }
  const current = statusGeneration;
  const request = (
    typeof api.registryStatus === 'function'
      ? (api.registryStatus() as Promise<RegistryStatus | null>)
      : Promise.resolve<RegistryStatus | null>(null)
  )
    .then((value) => {
      if (current === statusGeneration) statusCached = value ?? null;
      return value ?? null;
    })
    .finally(() => {
      if (current === statusGeneration) statusPending = null;
    });
  statusPending = request;
  return request;
}

export function setRegistryStatus(value: RegistryStatus | null): void {
  statusGeneration += 1;
  statusCached = value;
  statusPending = null;
}

export function clearRegistryStatus(): void {
  statusGeneration += 1;
  statusCached = null;
  statusPending = null;
}
