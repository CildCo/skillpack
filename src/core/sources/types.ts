import type { RegistryEntry } from '../types.js';

export type TransportId =
  | 'cache'
  | 'local'
  | 'archive'
  | 'raw'
  | 'jsdelivr'
  | 'git'
  | 'npm'
  | 'native';

export interface AcquireAttempt {
  transport: TransportId;
  outcome: 'ok' | 'failed' | 'skipped';
  bytes: number;
  elapsedMs: number;
  error?: string;
}

export interface AcquireContext {
  entry: RegistryEntry;
  cacheDir: string;
  fetchImpl?: typeof fetch;
  onProgress?: (message: string) => void;
}

export interface Transport {
  id: TransportId;
  available(ctx: AcquireContext): Promise<boolean>;
  fetch(ctx: AcquireContext): Promise<{ dir: string; bytes: number }>;
}
