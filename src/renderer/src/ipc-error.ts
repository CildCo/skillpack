export interface NormalizedError extends Error {
  code?: string;
}

export function normalizeError(error: unknown): NormalizedError {
  if (error instanceof Error) return error as NormalizedError;
  if (typeof error === 'string') {
    try {
      const parsed = JSON.parse(error) as unknown;
      if (parsed && typeof parsed === 'object' && 'message' in parsed) {
        return normalizeError(parsed);
      }
    } catch {
      // plain string error
    }
    return new Error(error);
  }
  if (error && typeof error === 'object' && 'message' in error) {
    const normalized = new Error(
      String((error as { message: unknown }).message),
    ) as NormalizedError;
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && code) normalized.code = code;
    return normalized;
  }
  return new Error(String(error));
}
