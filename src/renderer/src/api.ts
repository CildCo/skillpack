import type { SkillpackApi } from '@shared/ipc';

declare global {
  interface Window {
    skillpack: SkillpackApi;
  }
}

export const api = new Proxy({} as SkillpackApi, {
  get(_target, property) {
    const value = (window.skillpack as unknown as Record<string, unknown>)[
      property as string
    ];
    return typeof value === 'function' ? value.bind(window.skillpack) : value;
  },
});
