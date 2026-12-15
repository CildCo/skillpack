import type { ContentProfile } from '../core/types.js';

export type ContentFailOn = 'none' | 'review';

export function requiresContentConfirmation(
  profile?: ContentProfile | null,
): boolean {
  if (!profile?.capabilities) return false;
  const capabilities = profile.capabilities;
  return (
    profile.level === 'hooks' ||
    capabilities.credentialPaths ||
    (capabilities.network && (capabilities.env || capabilities.subprocess)) ||
    profile.summary.review > 0
  );
}

export function contentWouldBlock(
  profile: ContentProfile | null | undefined,
  failOn: ContentFailOn,
): boolean {
  return failOn === 'review' && (profile?.summary.review ?? 0) > 0;
}
