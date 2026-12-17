import type { ActivityEntry } from '@shared/ipc';
import type { MessageKey } from '../i18n';

type Translate = (
  key: MessageKey,
  vars?: Record<string, string | number>,
) => string;

export interface ActivityDescription {
  title: string;
  detail?: string;
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : '';
}

function count(value: unknown): number {
  return typeof value === 'number' ? value : Number(value) || 0;
}

function errorText(value: unknown): string {
  if (typeof value === 'object' && value !== null && 'message' in value) {
    return text((value as { message?: unknown }).message);
  }
  return text(value);
}

function fallbackDetail(data: Record<string, unknown>): string | undefined {
  const raw = JSON.stringify(data);
  if (!raw || raw === '{}') return undefined;
  return raw.length > 160 ? `${raw.slice(0, 157)}...` : raw;
}

export function describeActivity(
  entry: ActivityEntry,
  t: Translate,
): ActivityDescription {
  const d = entry.data;
  switch (entry.event) {
    case 'app.start':
      return {
        title: t('activity.event.appStart', {
          version: text(d.version) || '—',
        }),
      };
    case 'registry.refresh':
      return {
        title: t('activity.event.registryRefresh', {
          entries: count(d.entries),
        }),
      };
    case 'registry.checkUpdate':
      return {
        title: d.available
          ? t('activity.event.registryCheckUpdateAvailable', {
              entries: count(d.remoteEntries),
            })
          : t('activity.event.registryCheckUpdate'),
      };
    case 'registry.install':
      return {
        title: t('activity.event.registryInstall', {
          ok: count(d.ok),
          failed: Array.isArray(d.failed) ? d.failed.length : count(d.failed),
          transport: text(d.acquiredBy) || '—',
        }),
      };
    case 'registry.installComponents':
    case 'registry.removeComponents':
      return {
        title: t('activity.event.registryComponents', {
          files: count(d.files) || count(d.removed),
        }),
      };
    case 'skills.add':
      return {
        title: t('activity.event.skillsAdd', {
          ok: count(d.ok),
          mode: text(d.mode) || 'install',
        }),
      };
    case 'skills.remove':
      return {
        title: t('activity.event.skillsRemove', {
          name: text(d.name),
          removed: count(d.removed),
        }),
      };
    case 'skills.sync':
      return {
        title: t('activity.event.skillsSync', {
          ok: count(d.ok),
          drift: count(d.driftOverwritten),
        }),
      };
    case 'skills.update':
      return {
        title: t('activity.event.skillsUpdate', {
          updated: count(d.updated),
          failed: count(d.failed),
        }),
      };
    case 'skills.verify':
      return {
        title: t('activity.event.skillsVerify', {
          target: text(d.targetId),
          skill: text(d.skillName),
          status: text(d.status),
          cached: d.cached ? 'cached' : '',
        }),
      };
    case 'content.checked':
    case 'content.installed': {
      const error = errorText(d.error);
      if (error) {
        return {
          title: t('activity.event.contentCheckedFailed', {
            name: text(d.name),
            error,
          }),
        };
      }
      return {
        title: t('activity.event.contentChecked', {
          name: text(d.name),
          review: count(d.review),
          notice: count(d.notice),
        }),
      };
    }
    case 'content.persist':
      return {
        title: t('activity.event.contentPersist', { name: text(d.name) }),
      };
    case 'agents.probe':
      return {
        title: t('activity.event.agentsProbe', {
          available: count(d.available),
          conflicts: count(d.conflicts),
          ms: count(d.durationMs),
        }),
      };
    case 'agents.probe.issue':
      return {
        title: t('activity.event.agentsProbeIssue', {
          target: text(d.agentId),
          kind: text(d.errorKind) || 'error',
          error: text(d.error),
        }),
      };
    case 'agents.latestVersions':
      return {
        title: t('activity.event.agentsLatestVersions', {
          count: count(d.count),
        }),
      };
    case 'config.set':
      return {
        title: t('activity.event.configSet', {
          theme: text(d.theme) || '—',
        }),
      };
    case 'config.import':
      return {
        title: t('activity.event.configImport', {
          added: count(d.added),
          changed: count(d.changed),
          removed: count(d.removed),
        }),
      };
    case 'config.export':
      return { title: t('activity.event.configExport') };
    case 'config.reset':
      return { title: t('activity.event.configReset') };
    case 'favorites.set':
      return {
        title: t('activity.event.favoritesSet', { count: count(d.count) }),
      };
    case 'targets.discover':
      return {
        title: t('activity.event.targetsDiscover', {
          candidates: count(d.candidates),
        }),
      };
    case 'dialog.pickFolder':
      return { title: t('activity.event.dialogPickFolder') };
    case 'system.consistency':
      return {
        title: t('activity.event.systemConsistency', {
          issues: count(d.issues),
          ok: d.ok ? 'ok' : 'issues',
        }),
      };
    case 'system.cleanupCache':
      return {
        title: t('activity.event.systemCleanupCache', {
          removed: Array.isArray(d.removed)
            ? d.removed.length
            : count(d.removed),
        }),
      };
    case 'window.close':
      return {
        title: t('activity.event.windowClose', { action: text(d.action) }),
      };
    case 'ipc.error': {
      const error = (d.error ?? {}) as { message?: unknown };
      return {
        title: t('activity.event.ipcError', {
          channel: text(d.channel),
          message: text(error.message) || text(d.message),
          code: text(d.code),
        }),
      };
    }
    case 'ipc.slow':
      return {
        title: t('activity.event.ipcSlow', {
          channel: text(d.channel),
          ms: count(d.durationMs),
        }),
      };
    default:
      return { title: entry.event, detail: fallbackDetail(d) };
  }
}
