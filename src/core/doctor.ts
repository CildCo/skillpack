import { loadConfig } from './config.js';
import { readLock } from './lockfile.js';
import { detectTargets } from './targets.js';
import type { SkillpackConfig } from './types.js';

export interface CheckResult {
  id: string;
  ok: boolean;
  message: string;
  next?: string;
}

export async function runDoctor(options: {
  home: string;
}): Promise<CheckResult[]> {
  const checks: CheckResult[] = [];
  let config: SkillpackConfig | null = null;

  try {
    config = await loadConfig(options.home);
    checks.push({ id: 'config', ok: true, message: 'config is valid' });
  } catch (error) {
    checks.push({
      id: 'config',
      ok: false,
      message: (error as Error).message,
      next: 'Fix or remove config.json.',
    });
  }

  try {
    await readLock(options.home);
    checks.push({ id: 'lock', ok: true, message: 'lockfile is valid' });
  } catch (error) {
    checks.push({
      id: 'lock',
      ok: false,
      message: (error as Error).message,
      next: 'Remove or repair lock.json.',
    });
  }

  const fallback: SkillpackConfig = {
    version: 1,
    theme: 'system',
    content: { failOn: 'none' },
    targets: {},
  };
  const targets = await detectTargets({
    home: options.home,
    config: config ?? fallback,
  });
  for (const target of targets) {
    checks.push({
      id: `target-${target.id}`,
      ok: target.exists,
      message: target.exists
        ? `${target.name}: ${target.skillsDir} (${target.skillCount} skills)`
        : `${target.name}: not detected`,
      next: target.exists
        ? undefined
        : 'Install the agent or add a custom skills dir in Settings.',
    });
  }

  return checks;
}
