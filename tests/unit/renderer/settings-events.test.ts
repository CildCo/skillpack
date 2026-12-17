// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import {
  notifyConfigChanged,
  onConfigChanged,
  onOpenSettingsRequest,
  requestOpenSettings,
} from '../../../src/renderer/src/settings-events';

describe('settings-events', () => {
  it('dispatches open-settings events to subscribers and unsubscribes', () => {
    const listener = vi.fn();
    const off = onOpenSettingsRequest(listener);
    requestOpenSettings();
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    requestOpenSettings();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('dispatches config-changed events', () => {
    const listener = vi.fn();
    const off = onConfigChanged(listener);
    notifyConfigChanged();
    expect(listener).toHaveBeenCalledTimes(1);
    off();
  });
});
