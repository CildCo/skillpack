import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { SkillpackError } from './errors.js';
import { hashSkillDir, walkSkillFiles } from './fs-utils.js';
import type { SkillManifest } from './types.js';

const NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
const MAX_FILES = 500;
const MAX_BYTES = 10 * 1024 * 1024;

function parseFrontmatter(raw: string): Record<string, unknown> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  if (!match) return {};
  const parsed = parse(match[1]);
  return parsed && typeof parsed === 'object'
    ? (parsed as Record<string, unknown>)
    : {};
}

export async function readManifest(skillDir: string): Promise<SkillManifest> {
  let raw: string;
  try {
    raw = await readFile(join(skillDir, 'SKILL.md'), 'utf8');
  } catch {
    throw new SkillpackError(
      `SKILL.md not found in ${skillDir}`,
      'INVALID_SKILL',
    );
  }
  const data = parseFrontmatter(raw);
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  const description =
    typeof data.description === 'string' ? data.description.trim() : '';
  if (!NAME_PATTERN.test(name)) {
    throw new SkillpackError(
      'SKILL.md name must be a single segment of letters, numbers, dot, dash, or underscore',
      'INVALID_SKILL',
    );
  }
  if (!description) {
    throw new SkillpackError(
      'SKILL.md description is required',
      'INVALID_SKILL',
    );
  }
  return { name, description, raw: data };
}

export async function validateSkillDir(
  skillDir: string,
): Promise<SkillManifest> {
  const manifest = await readManifest(skillDir);
  const files = await walkSkillFiles(skillDir);
  if (files.length > MAX_FILES) {
    throw new SkillpackError(
      `skill has more than ${MAX_FILES} files`,
      'INVALID_SKILL',
    );
  }
  let bytes = 0;
  for (const file of files) {
    bytes += (await stat(file.path)).size;
  }
  if (bytes > MAX_BYTES) {
    throw new SkillpackError(
      `skill is larger than ${MAX_BYTES} bytes`,
      'INVALID_SKILL',
    );
  }
  return manifest;
}

export { hashSkillDir };
