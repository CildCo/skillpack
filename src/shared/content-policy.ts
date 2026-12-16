import type { ContentProfile } from '../core/types.js';

export const CONTENT_SCANNER_VERSION = 2;

export type ContentFailOn = 'none' | 'review';

export function requiresContentConfirmation(
  profile?: ContentProfile | null,
): boolean {
  if (!profile?.capabilities) return false;
  const capabilities = profile.capabilities;
  const notableFinding = profile.findings.some(
    (finding) =>
      finding.attention === 'notice' &&
      ['supply-chain', 'permissions', 'hooks'].includes(finding.category),
  );
  return (
    profile.level === 'hooks' ||
    capabilities.credentialPaths ||
    (capabilities.network && (capabilities.env || capabilities.subprocess)) ||
    profile.summary.review > 0 ||
    notableFinding
  );
}

export function contentWouldBlock(
  profile: ContentProfile | null | undefined,
  failOn: ContentFailOn,
): boolean {
  return failOn === 'review' && (profile?.summary.review ?? 0) > 0;
}
