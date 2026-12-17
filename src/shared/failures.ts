export type InstallFailureCode =
  | 'network'
  | 'missing-source'
  | 'hash-mismatch'
  | 'no-space'
  | 'no-permission'
  | 'index-update'
  | 'content-blocked'
  | 'unknown';

export function classifyFailure(error: unknown): InstallFailureCode {
  const err = error as { code?: string; message?: string };
  const message = err?.message ?? String(error);
  if (err?.code === 'CONTENT_BLOCKED') {
    return 'content-blocked';
  }
  if (err?.code === 'ENOSPC' || /no space left|ENOSPC/i.test(message)) {
    return 'no-space';
  }
  if (
    err?.code === 'EACCES' ||
    err?.code === 'EPERM' ||
    /EACCES|EPERM|permission denied/i.test(message)
  ) {
    return 'no-permission';
  }
  if (/file hash mismatch|missing file|unexpected file/i.test(message)) {
    return 'hash-mismatch';
  }
  if (/\b(404|403)\b|not found|repository not found/i.test(message)) {
    return 'missing-source';
  }
  if (
    /ENOTFOUND|EAI_AGAIN|ECONNRESET|ETIMEDOUT|timeout|aborted|fetch failed/i.test(
      message,
    )
  ) {
    return 'network';
  }
  return 'unknown';
}
