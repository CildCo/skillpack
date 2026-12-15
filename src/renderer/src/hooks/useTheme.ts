import type { SkillpackConfig } from '@shared/ipc';
import { useEffect } from 'react';
import { api } from '../api';
import { applyTheme } from '../lib/theme';

export function useTheme(): void {
  useEffect(() => {
    api
      .getConfig()
      .then((next) => applyTheme((next as SkillpackConfig).theme))
      .catch(() => undefined);
  }, []);
}
