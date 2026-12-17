import { beforeEach, describe, expect, it, vi } from 'vitest';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async () => () => undefined),
}));
vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: vi.fn(() => ({
    onDragDropEvent: vi.fn(async () => () => undefined),
  })),
}));

import { createTauriApi } from '../../../src/renderer/src/tauri-api';

const ACTION_ID = /^[0-9a-f]{8}$/;

describe('tauri-api call argument shapes', () => {
  beforeEach(() => {
    invoke.mockReset();
    invoke.mockResolvedValue(undefined);
  });

  it('sends only actionId for payload-less commands', async () => {
    const api = createTauriApi();
    await api.list();
    expect(invoke).toHaveBeenCalledTimes(1);
    const [command, args] = invoke.mock.calls[0];
    expect(command).toBe('skills_list');
    expect(Object.keys(args)).toEqual(['actionId']);
    expect(args.actionId).toMatch(ACTION_ID);
  });

  it('sends payload and actionId separately without polluting the payload', async () => {
    const api = createTauriApi();
    const config = { theme: 'dark', language: 'en' };
    await api.setConfig(config as never);
    const [command, args] = invoke.mock.calls[0];
    expect(command).toBe('config_set');
    expect(Object.keys(args).sort()).toEqual(['actionId', 'payload']);
    expect(args.payload).toEqual(config);
    expect(args.payload).not.toHaveProperty('actionId');
    expect(args.actionId).toMatch(ACTION_ID);
  });

  it('passes payloads for commands with input data', async () => {
    const api = createTauriApi();
    const payload = { sourcePath: '/tmp/demo', targetIds: ['claude'] };
    await api.add(payload as never);
    const [command, args] = invoke.mock.calls[0];
    expect(command).toBe('skills_add');
    expect(args.payload).toEqual(payload);
    expect(args.actionId).toMatch(ACTION_ID);
  });

  it('normalizes structured errors and preserves the error code', async () => {
    invoke.mockRejectedValueOnce({
      message: 'content check blocked the installation',
      code: 'CONTENT_BLOCKED',
    });
    const api = createTauriApi();
    await expect(api.add({} as never)).rejects.toMatchObject({
      message: 'content check blocked the installation',
      code: 'CONTENT_BLOCKED',
    });
  });
});
