import { describe, expect, it } from 'vitest';
import { runDoctor } from '../../../src/core/doctor.js';
import { makeTempHome } from '../../helpers/temp-home.js';

describe('runDoctor', () => {
  it('reports detected targets and lock status', async () => {
    const home = makeTempHome();
    const checks = await runDoctor({ home });
    expect(checks.some((check) => check.id === 'config' && check.ok)).toBe(
      true,
    );
    expect(checks.some((check) => check.id === 'lock' && check.ok)).toBe(true);
    expect(
      checks.some((check) => check.id === 'target-claude' && check.ok),
    ).toBe(true);
  });

  it('reports a missing target as a warning, not a crash', async () => {
    const checks = await runDoctor({ home: makeTempHome() });
    expect(
      checks.some((check) => check.id === 'target-gemini' && !check.ok),
    ).toBe(true);
  });
});
