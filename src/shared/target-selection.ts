import type { SkillpackConfig } from '../core/types.js';

export interface CandidateSelection {
  path: string;
  targetId: string;
  agentId: string | null;
  name?: string;
}

export function isAbsoluteTargetPath(value: string): boolean {
  const path = value.trim();
  return (
    /^[a-zA-Z]:[\\/]/.test(path) ||
    path.startsWith('\\\\') ||
    path.startsWith('//') ||
    path.startsWith('/')
  );
}

export function customTargetId(path: string, taken: Set<string>): string {
  const base =
    path
      .split(/[\\/]/)
      .filter(Boolean)
      .pop()
      ?.toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'target';
  let id = `custom-${base}`;
  let index = 2;
  while (taken.has(id)) id = `custom-${base}-${index++}`;
  return id;
}

const ID_RE = /^[a-z0-9-]+$/;
const KNOWN_AGENT_IDS = new Set(['claude', 'codex', 'opencode']);

export function applyCandidateSelections(
  config: SkillpackConfig,
  selections: CandidateSelection[],
): SkillpackConfig {
  const targets = { ...config.targets };
  const seen = new Set<string>();
  for (const selection of selections) {
    if (!ID_RE.test(selection.targetId) || selection.targetId.length > 64) {
      throw new Error(`invalid target id: ${selection.targetId}`);
    }
    if (seen.has(selection.targetId)) {
      throw new Error(`duplicate target id: ${selection.targetId}`);
    }
    if (selection.agentId) {
      if (
        !KNOWN_AGENT_IDS.has(selection.agentId) ||
        selection.agentId !== selection.targetId
      ) {
        throw new Error('agent target id mismatch');
      }
    } else if (Object.hasOwn(config.targets, selection.targetId)) {
      throw new Error(`target already exists: ${selection.targetId}`);
    }
    if (!selection.path.trim()) throw new Error('empty target path');
    seen.add(selection.targetId);
    targets[selection.targetId] = {
      ...(selection.name?.trim() ? { name: selection.name.trim() } : {}),
      skillsDir: selection.path,
      enabled: true,
    };
  }
  return { ...config, targets };
}
