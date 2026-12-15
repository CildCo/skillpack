import { describe, expect, it } from 'vitest';
import {
  parseCodex,
  parseGemini,
  parseOpencode,
  verifyWithCommand,
} from '../../../src/core/targets/verify.js';

describe('parsers', () => {
  it('parses gemini output', () => {
    const out =
      'Discovered Agent Skills:\n\nalpha [Enabled]\n  Description: x\n\nbeta [Disabled]\n';
    expect(parseGemini(out)).toEqual(['alpha', 'beta']);
  });

  it('parses opencode JSON', () => {
    const out = '[{"name":"alpha","description":"x"},{"name":"beta"}]';
    expect(parseOpencode(out)).toEqual(['alpha', 'beta']);
  });

  it('parses codex skill list', () => {
    const out =
      '### Available skills\n- alpha: does x (file: r0/alpha/SKILL.md)\n- beta: does y (file: r1/beta/SKILL.md)\n';
    expect(parseCodex(out)).toEqual(['alpha', 'beta']);
  });
});

describe('verifyWithCommand', () => {
  const node = (script: string) => [process.execPath, '-e', script];

  it('reports visible when the command lists the skill', async () => {
    const result = await verifyWithCommand(
      node('console.log("alpha [Enabled]")'),
      'alpha',
      parseGemini,
      5_000,
    );
    expect(result.status).toBe('visible');
    expect(result.visibleCount).toBe(1);
  });

  it('reports hidden when the skill is absent', async () => {
    const result = await verifyWithCommand(
      node('console.log("beta [Enabled]")'),
      'alpha',
      parseGemini,
      5_000,
    );
    expect(result.status).toBe('hidden');
    expect(result.visibleCount).toBe(1);
  });

  it('reports unverified when the command fails', async () => {
    const result = await verifyWithCommand(
      node('process.exit(1)'),
      'alpha',
      parseGemini,
      5_000,
    );
    expect(result.status).toBe('unverified');
  });
});
