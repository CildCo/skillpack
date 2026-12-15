import {
  parseCodex,
  parseGemini,
  parseOpencode,
  type VerifyResult,
  verifyWithCommand,
} from '../core/targets/verify.js';

export function parseCodexPrompt(stdout: string): string[] {
  try {
    const messages = JSON.parse(stdout) as Array<{
      content?: Array<{ text?: string }>;
    }>;
    for (const message of messages) {
      for (const part of message.content ?? []) {
        if (part.text?.includes('### Available skills')) {
          return parseCodex(part.text);
        }
      }
    }
  } catch {
    // fall through to plain-text parsing
  }
  return parseCodex(stdout);
}

export interface HostCheck {
  command: string[];
  parse: (stdout: string) => string[];
}

export const HOST_CHECKS: Record<string, HostCheck> = {
  gemini: {
    command: ['gemini', 'skills', 'list', '--all'],
    parse: parseGemini,
  },
  opencode: { command: ['opencode', 'debug', 'skill'], parse: parseOpencode },
  codex: {
    command: ['codex', 'debug', 'prompt-input', ''],
    parse: parseCodexPrompt,
  },
};

export async function verifyHostSkill(
  targetId: string,
  skillName: string,
  run: typeof verifyWithCommand = verifyWithCommand,
): Promise<VerifyResult> {
  const check = HOST_CHECKS[targetId];
  if (!check) return { status: 'unverified' };
  return run(
    check.command,
    skillName,
    check.parse,
    15_000,
    process.platform === 'win32',
  );
}
