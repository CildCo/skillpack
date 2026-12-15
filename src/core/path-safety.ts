import { isAbsolute, relative, resolve } from 'node:path';

export function safeChildPath(
  root: string,
  relativePath: string,
): string | null {
  if (!relativePath || relativePath.includes('\0')) return null;
  if (
    isAbsolute(relativePath) ||
    /^[a-zA-Z]:/.test(relativePath) ||
    relativePath.startsWith('\\\\') ||
    relativePath.startsWith('//')
  ) {
    return null;
  }
  const segments = relativePath.split(/[\\/]+/);
  if (segments.includes('..')) return null;
  const target = resolve(root, relativePath);
  const rel = relative(root, target);
  if (!rel) return target;
  if (rel.startsWith('..') || isAbsolute(rel)) return null;
  return target;
}
