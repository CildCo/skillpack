const OPEN_SETTINGS_EVENT = 'skillpack:open-settings';
const CONFIG_CHANGED_EVENT = 'skillpack:config-changed';

export function requestOpenSettings(): void {
  window.dispatchEvent(new Event(OPEN_SETTINGS_EVENT));
}

export function onOpenSettingsRequest(callback: () => void): () => void {
  window.addEventListener(OPEN_SETTINGS_EVENT, callback);
  return () => window.removeEventListener(OPEN_SETTINGS_EVENT, callback);
}

export function notifyConfigChanged(): void {
  window.dispatchEvent(new Event(CONFIG_CHANGED_EVENT));
}

export function onConfigChanged(callback: () => void): () => void {
  window.addEventListener(CONFIG_CHANGED_EVENT, callback);
  return () => window.removeEventListener(CONFIG_CHANGED_EVENT, callback);
}
