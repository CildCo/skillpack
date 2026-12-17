import { describe, expect, it } from 'vitest';
import { normalizeError } from '../../../src/renderer/src/ipc-error';

describe('normalizeError', () => {
  it('keeps code from plain error objects', () => {
    const error = normalizeError({
      message: 'content check blocked the installation',
      code: 'CONTENT_BLOCKED',
    });
    expect(error.message).toBe('content check blocked the installation');
    expect((error as Error & { code?: string }).code).toBe('CONTENT_BLOCKED');
  });

  it('parses JSON-encoded error strings', () => {
    const error = normalizeError(
      JSON.stringify({ message: 'blocked', code: 'CONTENT_BLOCKED' }),
    );
    expect(error.message).toBe('blocked');
    expect((error as Error & { code?: string }).code).toBe('CONTENT_BLOCKED');
  });

  it('keeps existing Error instances and handles plain strings', () => {
    const original = Object.assign(new Error('denied'), { code: 'EACCES' });
    expect(normalizeError(original)).toBe(original);
    expect(normalizeError('boom').message).toBe('boom');
  });
});
