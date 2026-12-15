import { describe, expect, it } from 'vitest';
import {
  KNOWN_TARGETS,
  resolveTargetPathInfo,
} from '../../../src/core/targets.js';

const home = 'C:\\Users\\test';

describe('expanded targets', () => {
  it('includes the new hosts', () => {
    const ids = KNOWN_TARGETS.map((target) => target.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'gemini',
        'grok',
        'openclaw',
        'hermes',
        'pi',
        'agents',
      ]),
    );
  });

  it('resolves gemini under the home directory', () => {
    const target = KNOWN_TARGETS.find((item) => item.id === 'gemini');
    expect(target).toBeDefined();
    const info = resolveTargetPathInfo(
      target as never,
      home,
      { targets: {} } as never,
      false,
    );
    expect(info.skillsDir.toLowerCase()).toContain('.gemini');
  });

  it('resolves hermes under LOCALAPPDATA on win32', () => {
    const target = KNOWN_TARGETS.find((item) => item.id === 'hermes');
    expect(target).toBeDefined();
    const info = resolveTargetPathInfo(
      target as never,
      home,
      { targets: {} } as never,
      false,
    );
    expect(info.skillsDir.toLowerCase()).toContain('hermes');
  });
});

describe('sandbox isolation', () => {
  it('keeps hermes inside the sandbox home', () => {
    const previous = process.env.SKILLPACK_HOME;
    process.env.SKILLPACK_HOME = 'C:\\sandbox';
    try {
      const target = KNOWN_TARGETS.find((item) => item.id === 'hermes');
      const info = resolveTargetPathInfo(
        target as never,
        'C:\\sandbox',
        { targets: {} } as never,
        false,
      );
      expect(info.skillsDir.toLowerCase()).toContain('sandbox');
      expect(info.skillsDir.toLowerCase()).not.toContain('localappdata');
    } finally {
      if (previous === undefined) delete process.env.SKILLPACK_HOME;
      else process.env.SKILLPACK_HOME = previous;
    }
  });
});
