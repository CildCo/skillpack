export function createSkillListCache<T>(
  loader: () => Promise<T>,
  ttlMs = 2000,
  now: () => number = Date.now,
) {
  let at = 0;
  let value: Promise<T> | null = null;

  return {
    get(): Promise<T> {
      if (!value || now() - at > ttlMs) {
        at = now();
        value = loader().catch((error: unknown) => {
          value = null;
          at = 0;
          throw error;
        });
      }
      return value;
    },
    clear() {
      at = 0;
      value = null;
    },
  };
}
