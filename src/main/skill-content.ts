import type { RegistryIndex } from '../core/types.js';

const MAX_BYTES = 512 * 1024;
const cache = new Map<string, string>();

export interface SkillContentResult {
  text: string | null;
  error?: string;
}

const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const COMMIT_RE = /^[0-9a-f]{40}$/;

export async function readSkillContent(options: {
  index: RegistryIndex | null;
  packageId: string;
  skillId: string;
  fetchImpl?: typeof fetch;
}): Promise<SkillContentResult> {
  const entry = options.index?.entries.find(
    (item) => item.id === options.packageId,
  );
  if (!entry) return { text: null, error: 'package not found' };
  const skill = (entry.skills ?? []).find(
    (item) => item.id === options.skillId,
  );
  if (!skill) return { text: null, error: 'skill not found' };
  if (
    !REPO_RE.test(entry.source.repo) ||
    !COMMIT_RE.test(entry.source.commit)
  ) {
    return { text: null, error: 'invalid source' };
  }
  const segments = skill.path.split('/').filter(Boolean);
  if (
    segments.length === 0 ||
    segments.some((part) => part === '.' || part === '..')
  ) {
    return { text: null, error: 'invalid skill path' };
  }
  const key = `${entry.source.repo}@${entry.source.commit}:${skill.path}`;
  const cached = cache.get(key);
  if (cached) return { text: cached };
  const url = `https://raw.githubusercontent.com/${entry.source.repo}/${entry.source.commit}/${skill.path}/SKILL.md`;
  try {
    const response = await (options.fetchImpl ?? fetch)(url, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      return { text: null, error: `HTTP ${response.status}` };
    }
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > MAX_BYTES) {
      return { text: null, error: 'file too large' };
    }
    cache.set(key, text);
    return { text };
  } catch (error) {
    return { text: null, error: (error as Error).message };
  }
}
