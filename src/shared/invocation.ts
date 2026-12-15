import type { AppLanguage } from '../core/types.js';

export type InvocationKind = 'slash' | 'mention' | 'prompt' | 'name';

export interface SkillInvocation {
  command: string;
  kind: InvocationKind;
  targetId: string;
}

export interface SkillInvocationOption {
  command: string;
  kind: InvocationKind;
  targetIds: string[];
}

const SLASH_TARGETS = new Set([
  'claude',
  'grok',
  'openclaw',
  'hermes',
  'opencode',
]);

export function invocationForTarget(
  targetId: string,
  skillName: string,
  locale: AppLanguage = 'en',
): SkillInvocation {
  if (SLASH_TARGETS.has(targetId)) {
    return { command: `/${skillName}`, kind: 'slash', targetId };
  }
  if (targetId === 'pi') {
    return { command: `/skill:${skillName}`, kind: 'slash', targetId };
  }
  if (targetId === 'codex') {
    return { command: `$${skillName}`, kind: 'mention', targetId };
  }
  if (targetId === 'gemini') {
    return {
      command:
        locale === 'zh-CN'
          ? `使用 ${skillName} 技能`
          : `Use the ${skillName} skill`,
      kind: 'prompt',
      targetId,
    };
  }
  return { command: skillName, kind: 'name', targetId };
}

export function invocationOptions(
  targetIds: string[],
  skillName: string,
  locale: AppLanguage = 'en',
): SkillInvocationOption[] {
  if (targetIds.length === 0) {
    return [{ command: skillName, kind: 'name', targetIds: [] }];
  }
  const options: SkillInvocationOption[] = [];
  const byCommand = new Map<string, SkillInvocationOption>();
  for (const targetId of targetIds) {
    const invocation = invocationForTarget(targetId, skillName, locale);
    const existing = byCommand.get(invocation.command);
    if (existing) {
      if (!existing.targetIds.includes(targetId)) {
        existing.targetIds.push(targetId);
      }
      continue;
    }
    const option: SkillInvocationOption = {
      command: invocation.command,
      kind: invocation.kind,
      targetIds: [targetId],
    };
    byCommand.set(invocation.command, option);
    options.push(option);
  }
  return options;
}
