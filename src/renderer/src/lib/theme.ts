import type { SkillpackConfig } from '@shared/ipc';

export function applyTheme(theme: SkillpackConfig['theme']): void {
  const root = document.documentElement;
  if (theme === 'system') {
    root.style.removeProperty('color-scheme');
  } else {
    root.style.colorScheme = theme;
  }
  root.dataset.theme = theme;
}
