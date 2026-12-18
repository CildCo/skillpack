import type { AppUpdateStatus } from '@shared/ipc';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';

export function useAppUpdate(options: { auto?: boolean } = {}) {
  const { auto = false } = options;
  const [status, setStatus] = useState<AppUpdateStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const check = useCallback(async () => {
    if (typeof api.appUpdateCheck !== 'function') return null;
    setChecking(true);
    setError(null);
    try {
      const next = await api.appUpdateCheck();
      setStatus(next);
      setChecked(true);
      return next;
    } catch (nextError) {
      setError((nextError as Error).message);
      setChecked(true);
      return null;
    } finally {
      setChecking(false);
    }
  }, []);

  const install = useCallback(async () => {
    if (typeof api.appUpdateInstall !== 'function') {
      throw new Error('update installer unavailable');
    }
    setInstalling(true);
    setError(null);
    try {
      await api.appUpdateInstall();
    } catch (nextError) {
      setInstalling(false);
      setError((nextError as Error).message);
      throw nextError;
    }
  }, []);

  useEffect(() => {
    if (!auto) return;
    const timer = window.setTimeout(() => {
      void check();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [auto, check]);

  return { status, checking, installing, checked, error, check, install };
}
