export type AgentReloadMode = 'reload-command' | 'new-session';

export interface AgentReloadGuidance {
  id: string;
  name: string;
  mode: AgentReloadMode;
  command?: string;
}

export const AGENT_RELOAD_GUIDANCE: Record<string, AgentReloadGuidance> = {
  claude: {
    id: 'claude',
    name: 'Claude Code',
    mode: 'reload-command',
    command: '/reload-skills',
  },
  codex: { id: 'codex', name: 'Codex', mode: 'new-session' },
  opencode: { id: 'opencode', name: 'OpenCode', mode: 'new-session' },
  gemini: { id: 'gemini', name: 'Gemini CLI', mode: 'new-session' },
  grok: { id: 'grok', name: 'Grok Build', mode: 'new-session' },
  openclaw: { id: 'openclaw', name: 'OpenClaw', mode: 'new-session' },
  hermes: { id: 'hermes', name: 'Hermes', mode: 'new-session' },
  pi: { id: 'pi', name: 'Pi', mode: 'new-session' },
};

export function reloadGuidanceFor(
  targetId: string,
): AgentReloadGuidance | undefined {
  return AGENT_RELOAD_GUIDANCE[targetId];
}

export function reloadCommandForTargets(targetIds: string[]): string | null {
  for (const id of targetIds) {
    const command = AGENT_RELOAD_GUIDANCE[id]?.command;
    if (command) return command;
  }
  return null;
}
