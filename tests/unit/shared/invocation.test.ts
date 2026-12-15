import { describe, expect, it } from 'vitest';
import {
  invocationForTarget,
  invocationOptions,
} from '../../../src/shared/invocation.js';

describe('invocationForTarget', () => {
  it('uses slash commands for slash-compatible agents', () => {
    expect(invocationForTarget('claude', 'demo', 'en').command).toBe('/demo');
    expect(invocationForTarget('grok', 'demo', 'en').command).toBe('/demo');
    expect(invocationForTarget('openclaw', 'demo', 'en').command).toBe('/demo');
    expect(invocationForTarget('hermes', 'demo', 'en').command).toBe('/demo');
    expect(invocationForTarget('opencode', 'demo', 'en').command).toBe('/demo');
  });

  it('uses the agent-specific syntax for Pi, Codex, and Gemini', () => {
    expect(invocationForTarget('pi', 'demo', 'en').command).toBe('/skill:demo');
    expect(invocationForTarget('codex', 'demo', 'en').command).toBe('$demo');
    expect(invocationForTarget('gemini', 'demo', 'en').command).toBe(
      'Use the demo skill',
    );
    expect(invocationForTarget('gemini', 'demo', 'zh-CN').command).toBe(
      '使用 demo 技能',
    );
  });

  it('falls back to the plain skill name for shared or custom targets', () => {
    const shared = invocationForTarget('agents', 'demo', 'en');
    expect(shared.command).toBe('demo');
    expect(shared.kind).toBe('name');
    expect(invocationForTarget('my-tool', 'demo', 'en').command).toBe('demo');
  });
});

describe('invocationOptions', () => {
  it('groups targets that share the same command and keeps distinct syntaxes', () => {
    expect(
      invocationOptions(['claude', 'grok', 'codex'], 'demo', 'en'),
    ).toEqual([
      { command: '/demo', kind: 'slash', targetIds: ['claude', 'grok'] },
      { command: '$demo', kind: 'mention', targetIds: ['codex'] },
    ]);
  });

  it('keeps a single option for one target', () => {
    expect(invocationOptions(['pi'], 'demo', 'en')).toEqual([
      { command: '/skill:demo', kind: 'slash', targetIds: ['pi'] },
    ]);
  });
});
