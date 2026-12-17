// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { makeActionId } from '../../../src/renderer/src/action-id';

describe('makeActionId', () => {
  it('creates short valid ids', () => {
    const a = makeActionId();
    const b = makeActionId();
    expect(a).toMatch(/^[A-Za-z0-9_-]{1,40}$/);
    expect(b).toMatch(/^[A-Za-z0-9_-]{1,40}$/);
    expect(a).not.toBe(b);
  });
});
