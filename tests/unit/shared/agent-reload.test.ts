import { describe, expect, it } from 'vitest';
import {
  AGENT_RELOAD_GUIDANCE,
  reloadCommandForTargets,
  reloadGuidanceFor,
} from '../../../src/shared/agent-reload.js';

describe('agent reload guidance', () => {
  it('maps Claude Code to a reload command and other agents to a new session', () => {
    expect(reloadGuidanceFor('claude')).toEqual(
      expect.objectContaining({
        mode: 'reload-command',
        command: '/reload-skills',
      }),
    );
    expect(reloadGuidanceFor('codex')?.mode).toBe('new-session');
    expect(reloadGuidanceFor('opencode')?.mode).toBe('new-session');
    expect(Object.keys(AGENT_RELOAD_GUIDANCE)).toEqual(
      expect.arrayContaining(['gemini', 'grok', 'openclaw', 'hermes', 'pi']),
    );
  });

  it('returns the reload command only when a supporting target is present', () => {
    expect(reloadCommandForTargets(['codex', 'claude'])).toBe('/reload-skills');
    expect(reloadCommandForTargets(['codex'])).toBeNull();
    expect(reloadCommandForTargets(['custom-dir'])).toBeNull();
  });
});
