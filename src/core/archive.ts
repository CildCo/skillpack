import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import * as tar from 'tar';
import { SkillpackError } from './errors.js';

const MAX_ARCHIVE_BYTES = 10 * 1024 * 1024;
const REPO_MAX_FILES = 50_000;
const REPO_MAX_BYTES = 1536 * 1024 * 1024;

export function githubArchiveUrl(repo: string, commit: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(repo)) {
    throw new SkillpackError(`invalid registry repo: ${repo}`, 'CONFIG');
  }
  if (!/^[0-9a-f]{40}$/.test(commit)) {
    throw new SkillpackError(`invalid registry commit: ${commit}`, 'CONFIG');
  }
  return `https://codeload.github.com/${repo}/tar.gz/${commit}`;
}

export function isSafeArchivePath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/');
  return (
    !normalized.startsWith('/') &&
    !/^[A-Za-z]:\//.test(normalized) &&
    !normalized.split('/').includes('..')
  );
}

export function isSafeArchiveEntry(entry: {
  path: string;
  type: string;
}): boolean {
  return (
    isSafeArchivePath(entry.path) &&
    entry.type !== 'SymbolicLink' &&
    entry.type !== 'Link'
  );
}

export async function downloadArchive(
  url: string,
  destination: string,
  options: {
    allowInsecureLocalhost?: boolean;
    maxBytes?: number;
    timeoutMs?: number;
  } = {},
): Promise<void> {
  const parsed = new URL(url);
  const isLocal =
    options.allowInsecureLocalhost &&
    parsed.protocol === 'http:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
  if (parsed.protocol !== 'https:' && !isLocal) {
    throw new SkillpackError(`archive URL must be HTTPS: ${url}`, 'CONFIG');
  }
  const response = await fetch(url, {
    signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
    redirect: 'follow',
  });
  if (!response.ok || !response.body) {
    throw new SkillpackError(
      `archive download failed: HTTP ${response.status}`,
      'ENVIRONMENT',
    );
  }
  const length = Number(response.headers.get('content-length') ?? '0');
  const maxBytes = options.maxBytes ?? MAX_ARCHIVE_BYTES;
  if (length > maxBytes) {
    throw new SkillpackError('archive is too large', 'INVALID_SKILL');
  }
  await mkdir(join(destination, '..'), { recursive: true });
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength > maxBytes) {
    throw new SkillpackError('archive is too large', 'INVALID_SKILL');
  }
  await writeFile(destination, buffer);
}

async function extractArchive(
  archivePath: string,
  destDir: string,
  strip: number,
  maxFiles: number,
  maxBytes: number,
): Promise<void> {
  await mkdir(destDir, { recursive: true });
  let files = 0;
  let bytes = 0;
  let overLimit = false;
  let unsafe = false;
  try {
    await tar.x({
      file: archivePath,
      cwd: destDir,
      strip,
      strict: true,
      filter: (path, entry) => {
        const entryType = 'type' in entry ? (entry.type ?? '') : '';
        if (entryType === 'SymbolicLink' || entryType === 'Link') {
          return false;
        }
        if (!isSafeArchivePath(path)) {
          unsafe = true;
          return false;
        }
        if (overLimit) return false;
        files += 1;
        bytes += entry.size ?? 0;
        if (files > maxFiles || bytes > maxBytes) {
          overLimit = true;
          return false;
        }
        return true;
      },
    });
    if (overLimit || unsafe) {
      throw new SkillpackError(
        overLimit
          ? 'archive exceeds file or size limits'
          : 'archive contains an unsafe entry',
        'INVALID_SKILL',
      );
    }
  } catch (error) {
    await rm(destDir, { recursive: true, force: true });
    throw error;
  }
}

export async function extractRepoArchive(
  archivePath: string,
  destDir: string,
): Promise<void> {
  await extractArchive(archivePath, destDir, 0, REPO_MAX_FILES, REPO_MAX_BYTES);
}

export async function extractSkillFromArchive(
  archivePath: string,
  destDir: string,
  skillPath: string,
): Promise<string> {
  if (!isSafeArchivePath(skillPath) || skillPath === '') {
    throw new SkillpackError(
      `invalid skill path: ${skillPath}`,
      'INVALID_SKILL',
    );
  }
  const temp = await mkdtemp(join(destDir, 'extract-'));
  try {
    await extractArchive(archivePath, temp, 1, REPO_MAX_FILES, REPO_MAX_BYTES);
    const skillDir = resolve(temp, skillPath);
    const relativePath = relative(temp, skillDir);
    if (
      relativePath.startsWith('..') ||
      resolve(temp, relativePath) !== skillDir
    ) {
      throw new SkillpackError(
        `skill path escapes archive: ${skillPath}`,
        'INVALID_SKILL',
      );
    }
    await stat(join(skillDir, 'SKILL.md'));
    return skillDir;
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    throw error;
  }
}
