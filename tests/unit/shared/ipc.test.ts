import { describe, expect, it } from 'vitest';
import type { SkillpackApi } from '../../../src/shared/ipc.js';
import {
  AddPayloadSchema,
  DiscoverTargetsPayloadSchema,
  RegistryInstallPayloadSchema,
  SkillNameSchema,
  SyncPayloadSchema,
  TargetIdSchema,
} from '../../../src/shared/ipc.js';

describe('ipc schemas', () => {
  it('accepts valid payloads', () => {
    expect(
      AddPayloadSchema.parse({ sourcePath: 'C:/skill', targetIds: ['claude'] }),
    ).toBeTruthy();
  });

  it('rejects path traversal in names and unknown target ids', () => {
    expect(() => SkillNameSchema.parse('../escape')).toThrow();
    expect(() => TargetIdSchema.parse('../target')).toThrow();
    expect(() =>
      AddPayloadSchema.parse({ sourcePath: 'C:/skill', targetIds: [] }),
    ).toThrow();
  });

  it('validates sync payloads', () => {
    expect(() => SyncPayloadSchema.parse({ targetIds: [] })).toThrow();
  });

  it('validates registry install payloads and risk confirmation', () => {
    expect(
      RegistryInstallPayloadSchema.parse({
        id: 'obra-superpowers-skills-brainstorming',
        targetIds: ['claude'],
        confirmRisks: true,
      }),
    ).toMatchObject({ confirmRisks: true });
    expect(() =>
      RegistryInstallPayloadSchema.parse({ id: 'x', targetIds: [] }),
    ).toThrow();
    expect(TargetIdSchema.parse('claude')).toBe('claude');
  });

  it('exposes the registry update methods on the API', () => {
    const methods: Array<keyof SkillpackApi> = [
      'registryCheckUpdate',
      'registryMeta',
    ];
    expect(methods).toHaveLength(2);
  });

  it('validates directory discovery payloads', () => {
    expect(
      DiscoverTargetsPayloadSchema.parse({
        includeHome: true,
        folder: 'C:/work',
      }),
    ).toMatchObject({ includeHome: true, folder: 'C:/work' });
    expect(() =>
      DiscoverTargetsPayloadSchema.parse({ includeHome: false, folder: '' }),
    ).toThrow();
  });
});
