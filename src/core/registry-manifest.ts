import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SkillpackError } from './errors.js';
import { hashSkillDir, walkSkillFiles } from './fs-utils.js';
import type { RegistryFile } from './types.js';

export function isSafeRelativePath(path: string): boolean {
  if (!path || path.startsWith('/') || path.startsWith('\\')) return false;
  if (/^[A-Za-z]:/.test(path)) return false;
  return path
    .split(/[\\/]/)
    .every((part) => part !== '' && part !== '.' && part !== '..');
}

export async function buildFileManifest(dir: string): Promise<RegistryFile[]> {
  const entries = await walkSkillFiles(dir);
  const files: RegistryFile[] = [];
  for (const entry of entries) {
    const content = await readFile(entry.path);
    files.push({
      path: entry.relativePath.split('\\').join('/'),
      size: content.byteLength,
      sha256: createHash('sha256').update(content).digest('hex'),
    });
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export async function verifyFileManifest(
  dir: string,
  expected: RegistryFile[],
): Promise<void> {
  for (const file of expected) {
    if (!isSafeRelativePath(file.path)) {
      throw new SkillpackError(
        `unsafe file path: ${file.path}`,
        'INVALID_SKILL',
      );
    }
  }
  const actual = await buildFileManifest(dir);
  const expectedByPath = new Map(expected.map((file) => [file.path, file]));
  for (const file of actual) {
    const want = expectedByPath.get(file.path);
    if (!want) {
      throw new SkillpackError(
        `unexpected file: ${file.path}`,
        'INVALID_SKILL',
      );
    }
    if (want.sha256 !== file.sha256 || want.size !== file.size) {
      throw new SkillpackError(
        `file hash mismatch: ${file.path}`,
        'INVALID_SKILL',
      );
    }
    expectedByPath.delete(file.path);
  }
  const missing = [...expectedByPath.keys()];
  if (missing.length > 0) {
    throw new SkillpackError(
      `missing file: ${missing.sort()[0]}`,
      'INVALID_SKILL',
    );
  }
}

export async function verifySkillDir(
  dir: string,
  entry: { files: RegistryFile[]; hash: string },
): Promise<void> {
  if (entry.files.length > 0) {
    await verifyFileManifest(dir, entry.files);
    return;
  }
  const actual = await hashSkillDir(dir);
  if (actual !== entry.hash) {
    throw new SkillpackError(
      `directory hash mismatch: expected ${entry.hash}, got ${actual}`,
      'INVALID_SKILL',
    );
  }
}

export async function buildFileManifestFromPaths(
  root: string,
  paths: string[],
): Promise<RegistryFile[]> {
  const files: RegistryFile[] = [];
  for (const path of paths) {
    const relativePath = path.split('\\').join('/');
    if (!isSafeRelativePath(relativePath)) {
      throw new SkillpackError(`unsafe file path: ${path}`, 'INVALID_SKILL');
    }
    const content = await readFile(join(root, relativePath));
    files.push({
      path: relativePath,
      size: content.byteLength,
      sha256: createHash('sha256').update(content).digest('hex'),
    });
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export async function hashFileSet(
  root: string,
  files: RegistryFile[],
): Promise<string> {
  const hash = createHash('sha256');
  const sorted = [...files].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
  for (const file of sorted) {
    hash.update(file.path);
    hash.update('\0');
    hash.update(await readFile(join(root, file.path)));
    hash.update('\0');
  }
  return hash.digest('hex');
}
