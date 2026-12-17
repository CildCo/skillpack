import { describe, expect, it } from 'vitest';
import { classifyFailure } from '../../../src/core/failures.js';

describe('classifyFailure', () => {
  it('maps network errors', () => {
    expect(
      classifyFailure(new Error('getaddrinfo ENOTFOUND codeload.github.com')),
    ).toBe('network');
    expect(
      classifyFailure(new Error('The operation was aborted due to timeout')),
    ).toBe('network');
  });

  it('maps missing sources', () => {
    expect(classifyFailure(new Error('HTTP 404 for https://x'))).toBe(
      'missing-source',
    );
    expect(classifyFailure(new Error('HTTP 403 for https://x'))).toBe(
      'missing-source',
    );
  });

  it('maps hash mismatches', () => {
    expect(classifyFailure(new Error('file hash mismatch: SKILL.md'))).toBe(
      'hash-mismatch',
    );
  });

  it('maps local filesystem errors', () => {
    const noSpace = Object.assign(new Error('no space left on device'), {
      code: 'ENOSPC',
    });
    expect(classifyFailure(noSpace)).toBe('no-space');
    const denied = Object.assign(new Error('denied'), { code: 'EACCES' });
    expect(classifyFailure(denied)).toBe('no-permission');
  });

  it('maps content blocks to content-blocked before message heuristics', () => {
    const blocked = Object.assign(
      new Error('content check blocked the installation'),
      { code: 'CONTENT_BLOCKED' },
    );
    expect(classifyFailure(blocked)).toBe('content-blocked');
  });

  it('falls back to unknown', () => {
    expect(classifyFailure(new Error('something else'))).toBe('unknown');
  });
});
