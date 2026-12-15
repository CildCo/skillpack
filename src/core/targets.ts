import { constants } from 'node:fs';
import { access, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { loadConfig } from './config.js';
import type {
  SkillpackConfig,
  TargetDefinition,
  TargetPathSource,
  TargetStatus,
} from './types.js';

export const KNOWN_TARGETS: TargetDefinition[] = [
  {
    id: 'claude',
    name: 'Claude Code',
    defaultSkillsDir: (home) => join(home, '.claude', 'skills'),
  },
  {
    id: 'codex',
    name: 'Codex',
    defaultSkillsDir: (home) => join(home, '.codex', 'skills'),
    protectedNames: ['.system'],
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    defaultSkillsDir: (home) => join(home, '.config', 'opencode', 'skills'),
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    defaultSkillsDir: (home) => join(home, '.gemini', 'skills'),
  },
  {
    id: 'grok',
    name: 'Grok Build',
    defaultSkillsDir: (home) => join(home, '.grok', 'skills'),
  },
  {
    id: 'openclaw',
    name: 'OpenClaw',
    defaultSkillsDir: (home) => join(home, '.openclaw', 'skills'),
  },
  {
    id: 'hermes',
    name: 'Hermes',
    defaultSkillsDir: (home) =>
      process.platform === 'win32' &&
      !process.env.SKILLPACK_HOME &&
      process.env.LOCALAPPDATA
        ? join(process.env.LOCALAPPDATA, 'hermes', 'skills')
        : join(home, '.hermes', 'skills'),
  },
  {
    id: 'pi',
    name: 'Pi',
    defaultSkillsDir: (home) => join(home, '.pi', 'agent', 'skills'),
  },
  {
    id: 'agents',
    name: 'Shared agent skills',
    defaultSkillsDir: (home) => join(home, '.agents', 'skills'),
  },
];

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function isWritable(path: string): Promise<boolean> {
  try {
    await access(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

async function countSkills(
  dir: string,
  protectedNames: string[] = [],
): Promise<number> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.filter(
      (entry) => entry.isDirectory() && !protectedNames.includes(entry.name),
    ).length;
  } catch {
    return 0;
  }
}

export function allTargets(config: SkillpackConfig): TargetDefinition[] {
  const knownIds = new Set(KNOWN_TARGETS.map((target) => target.id));
  const enabled = KNOWN_TARGETS.filter(
    (target) => config.targets[target.id]?.enabled !== false,
  );
  const custom = Object.entries(config.targets)
    .filter(
      ([id, value]) =>
        !knownIds.has(id) && value.skillsDir && value.enabled !== false,
    )
    .map(([id, value]) => ({
      id,
      name: value.name?.trim() || id,
      defaultSkillsDir: () => value.skillsDir as string,
    }));
  return [...enabled, ...custom];
}

export async function resolveSkillsDir(
  target: TargetDefinition,
  home: string,
  config: SkillpackConfig,
): Promise<string> {
  return resolveTargetPathInfo(target, home, config).skillsDir;
}

interface EnvRule {
  env: string;
  toSkills: (dir: string) => string;
}

const ENV_RULES: Record<string, EnvRule> = {
  claude: {
    env: 'CLAUDE_CONFIG_DIR',
    toSkills: (dir) => join(dir, 'skills'),
  },
  codex: {
    env: 'CODEX_HOME',
    toSkills: (dir) => join(dir, 'skills'),
  },
  opencode: {
    env: 'XDG_CONFIG_HOME',
    toSkills: (dir) => join(dir, 'opencode', 'skills'),
  },
  gemini: {
    env: 'GEMINI_CLI_HOME',
    toSkills: (dir) => join(dir, 'skills'),
  },
  grok: {
    env: 'GROK_HOME',
    toSkills: (dir) => join(dir, 'skills'),
  },
  hermes: {
    env: 'HERMES_HOME',
    toSkills: (dir) => join(dir, 'skills'),
  },
  pi: {
    env: 'PI_CODING_AGENT_DIR',
    toSkills: (dir) => join(dir, 'skills'),
  },
};

export interface TargetPathInfo {
  skillsDir: string;
  source: TargetPathSource;
  envVar?: string;
}

function samePath(left: string, right: string): boolean {
  const a = resolve(left);
  const b = resolve(right);
  return process.platform === 'win32'
    ? a.toLowerCase() === b.toLowerCase()
    : a === b;
}

export function shouldUseAgentEnv(home: string): boolean {
  if (process.env.SKILLPACK_HOME) return false;
  return samePath(home, homedir());
}

export function resolveTargetPathInfo(
  target: TargetDefinition,
  home: string,
  config: SkillpackConfig,
  useAgentEnv: boolean = shouldUseAgentEnv(home),
): TargetPathInfo {
  const custom = config.targets[target.id]?.skillsDir;
  if (custom) {
    return { skillsDir: custom, source: 'custom' };
  }
  const fallback = target.defaultSkillsDir(home);
  if (process.env.SKILLPACK_HOME) {
    return { skillsDir: fallback, source: 'sandbox' };
  }
  if (useAgentEnv) {
    const rule = ENV_RULES[target.id];
    const value = rule ? process.env[rule.env] : undefined;
    if (rule && value && isAbsolute(value)) {
      return {
        skillsDir: rule.toSkills(value),
        source: 'env',
        envVar: rule.env,
      };
    }
  }
  return { skillsDir: fallback, source: 'default' };
}

export async function detectTargets(options: {
  home: string;
  config?: SkillpackConfig;
}): Promise<TargetStatus[]> {
  const config = options.config ?? (await loadConfig(options.home));
  const statuses: TargetStatus[] = [];
  const knownIds = new Set(KNOWN_TARGETS.map((target) => target.id));
  for (const target of allTargets(config)) {
    const info = resolveTargetPathInfo(target, options.home, config);
    const skillsDir = info.skillsDir;
    const present = await exists(skillsDir);
    statuses.push({
      id: target.id,
      name: target.name,
      skillsDir,
      pathSource: info.source,
      envVar: info.envVar,
      known: knownIds.has(target.id),
      exists: present,
      writable: present ? await isWritable(skillsDir) : false,
      skillCount: present
        ? await countSkills(skillsDir, target.protectedNames)
        : 0,
    });
  }
  return statuses;
}

export function isKnownSkillsDir(
  path: string,
  statuses: TargetStatus[],
): boolean {
  return statuses.some((status) => status.skillsDir === path);
}
