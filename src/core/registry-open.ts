const MARKETPLACE_HOSTS = new Set([
  'skills.sh',
  'skillsmp.com',
  'claude-plugins.dev',
]);

export function isAllowedExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.hostname === 'github.com') return parsed.pathname.length > 1;
    return MARKETPLACE_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}
