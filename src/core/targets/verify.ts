import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

export interface VerifyResult {
  status: 'visible' | 'hidden' | 'unverified';
  visibleCount?: number;
  detail?: string;
}

export function parseGemini(stdout: string): string[] {
  return [...stdout.matchAll(/^(\S+) \[(?:Enabled|Disabled)\]/gm)].map(
    (match) => match[1],
  );
}

export function parseOpencode(stdout: string): string[] {
  try {
    const parsed = JSON.parse(stdout) as Array<{ name?: string }>;
    return parsed
      .map((item) => item.name)
      .filter((name): name is string => Boolean(name));
  } catch {
    return [];
  }
}

export function parseCodex(stdout: string): string[] {
  return [...stdout.matchAll(/^- ([^:\n]+): .*\(file: r\d+\/[^\n]+\)$/gm)].map(
    (match) => match[1].trim(),
  );
}

export async function verifyWithCommand(
  command: string[],
  skillName: string,
  parse: (stdout: string) => string[],
  timeoutMs = 5_000,
  shell = false,
): Promise<VerifyResult> {
  const [file, ...args] = command;
  try {
    const { stdout } = await run(file, args, {
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      shell,
    });
    const names = parse(stdout);
    return {
      status: names.includes(skillName) ? 'visible' : 'hidden',
      visibleCount: names.length,
    };
  } catch (error) {
    return {
      status: 'unverified',
      detail: (error as Error).message,
    };
  }
}
