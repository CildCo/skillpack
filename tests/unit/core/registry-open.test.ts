import { describe, expect, it } from 'vitest';
import { isAllowedExternalUrl } from '../../../src/core/registry-open.js';

describe('isAllowedExternalUrl', () => {
  it('allows GitHub repository and issue URLs only', () => {
    expect(isAllowedExternalUrl('https://github.com/obra/superpowers')).toBe(
      true,
    );
    expect(
      isAllowedExternalUrl('https://github.com/obra/superpowers/issues/new'),
    ).toBe(true);
    expect(isAllowedExternalUrl('http://github.com/obra/superpowers')).toBe(
      false,
    );
    expect(isAllowedExternalUrl('https://evil.test/github.com')).toBe(false);
    expect(isAllowedExternalUrl('file:///C:/secret')).toBe(false);
  });

  it('allows the configured marketplace hosts over HTTPS only', () => {
    expect(isAllowedExternalUrl('https://skills.sh/')).toBe(true);
    expect(isAllowedExternalUrl('https://skillsmp.com/skills')).toBe(true);
    expect(isAllowedExternalUrl('https://claude-plugins.dev/plugins')).toBe(
      true,
    );
    expect(isAllowedExternalUrl('http://skills.sh/')).toBe(false);
    expect(isAllowedExternalUrl('https://evil.test/')).toBe(false);
  });
});
