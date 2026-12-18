import type {
  AgentProbeResult,
  InstallProgressEvent,
  RemoveSkillResult,
  SkillpackApi,
} from '@shared/ipc';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { makeActionId } from './action-id';
import { normalizeError } from './ipc-error';

async function call<T>(command: string, payload?: unknown): Promise<T> {
  try {
    const actionId = makeActionId();
    if (payload === undefined) {
      return await invoke<T>(command, { actionId });
    }
    return await invoke<T>(command, { payload, actionId });
  } catch (error) {
    throw normalizeError(error);
  }
}

export function createTauriApi(): SkillpackApi {
  return {
    detect: () => call('targets_detect'),
    agentsProbe: (payload) => call('agents_probe', payload ?? { force: false }),
    agentsLatestVersions: (payload) =>
      call('agents_latest_versions', payload ?? { force: false }),
    list: () => call('skills_list'),
    listPackages: () => call('skills_list_packages'),
    inspect: (sourcePath: string) => call('skills_inspect', { sourcePath }),
    add: (payload) => call('skills_add', payload),
    remove: (payload) => call<RemoveSkillResult>('skills_remove', payload),
    sync: (payload) => call('skills_sync', payload),
    skillsUpdate: (payload) => call('skills_update', payload),
    audit: (sourcePath: string) => call('skills_audit', sourcePath),
    auditInstalled: (payload) => call('skills_audit_installed', payload),
    openSource: (payload) => call('skills_open_source', payload),
    revealFile: (payload) => call('skills_reveal_file', payload),
    readFile: (payload) => call('skills_read_file', payload),
    copyText: (payload) => call('system_copy_text', payload),
    doctor: () => call('system_doctor'),
    pickFolder: () => call('dialog_pick_folder'),
    openPath: (path: string) => call('shell_open_path', path),
    getConfig: () => call('config_get'),
    setConfig: (config) => call('config_set', config),
    resetConfig: () => call('config_reset'),
    exportConfig: () => call('config_export'),
    importConfig: () => call('config_import'),
    appInfo: () => call('system_app_info'),
    appUpdateCheck: () => call('app_update_check'),
    appUpdateInstall: () => call('app_update_install'),
    openDataFolder: () => call('system_open_data_folder'),
    openLogFolder: () => call('system_open_log_folder'),
    logRenderer: (payload) => call('system_log_renderer', payload),
    recentActivity: (payload) =>
      call('system_recent_activity', payload ?? { limit: 50 }),
    onOpenSettings: (callback: () => void) => {
      let unlisten: (() => void) | null = null;
      let cancelled = false;
      void listen('open-settings', () => callback()).then((stop) => {
        if (cancelled) stop();
        else unlisten = stop;
      });
      return () => {
        cancelled = true;
        unlisten?.();
      };
    },
    diagnostics: () => call('system_diagnostics'),
    onFileDrop: (callback: (paths: string[]) => void) => {
      let unlisten: (() => void) | null = null;
      let cancelled = false;
      void getCurrentWebview()
        .onDragDropEvent((event) => {
          if (event.payload.type === 'drop') {
            callback(event.payload.paths);
          }
        })
        .then((stop) => {
          if (cancelled) stop();
          else unlisten = stop;
        });
      return () => {
        cancelled = true;
        unlisten?.();
      };
    },
    registryStatus: () => call('registry_status'),
    registryIndex: () => call('registry_index'),
    registryTranslations: () => call('registry_translations'),
    registryRefresh: () => call('registry_refresh'),
    registryCheckUpdate: () => call('registry_check_update'),
    registryMeta: () => call('registry_meta'),
    registryInstall: (payload) => call('registry_install', payload),
    getFavorites: () => call('favorites_get'),
    setFavorites: (payload) => call('favorites_set', payload),
    cancelInstall: (payload) => call('registry_cancel_install', payload),
    onInstallProgress: (callback) => {
      let unlisten: (() => void) | null = null;
      let cancelled = false;
      void listen<InstallProgressEvent>('install-progress', (event) => {
        callback(event.payload);
      }).then((stop) => {
        if (cancelled) stop();
        else unlisten = stop;
      });
      return () => {
        cancelled = true;
        unlisten?.();
      };
    },
    onAgentsUpdated: (callback) => {
      let unlisten: (() => void) | null = null;
      let cancelled = false;
      void listen<AgentProbeResult>('agents-updated', (event) => {
        callback(event.payload);
      }).then((stop) => {
        if (cancelled) stop();
        else unlisten = stop;
      });
      return () => {
        cancelled = true;
        unlisten?.();
      };
    },
    verifySkill: (payload) => call('skills_verify', payload),
    registrySkillContent: (payload) => call('registry_skill_content', payload),
    registryComponentPreview: (payload) =>
      call('registry_component_preview', payload),
    registryComponentStatus: (payload) =>
      call('registry_component_status', payload),
    registryInstallComponents: (payload) =>
      call('registry_install_components', payload),
    registryRemoveComponents: (payload) =>
      call('registry_remove_components', payload),
    registryClearCache: () => call('registry_clear_cache'),
    checkConsistency: () => call('system_check_consistency'),
    cleanupCache: () => call('system_cleanup_cache'),
    discoverTargets: (payload) => call('targets_discover', payload),
    openExternal: (url: string) => call('system_open_external', url),
    pathForFile: (file: File) => (file as File & { path?: string }).path ?? '',
  };
}

export function installTauriApi(): void {
  if (!window.skillpack) {
    window.skillpack = createTauriApi();
  }
}
