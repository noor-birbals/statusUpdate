// read:me lets /me return the account email. It must be enabled under
// "User identity API" in the Atlassian developer console before it can be
// requested, so it is opt-in via ATLASSIAN_INCLUDE_ME_SCOPE=1. Without it the
// app falls back to the Jira /myself endpoint to read the email.
export const ATLASSIAN_SCOPES = [
  'read:jira-work',
  'read:jira-user',
  'offline_access',
  ...(process.env.ATLASSIAN_INCLUDE_ME_SCOPE === '1' ? ['read:me'] : []),
].join(' ');

export function getOAuthConfig() {
  const clientId = process.env.ATLASSIAN_CLIENT_ID;
  const clientSecret = process.env.ATLASSIAN_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    return null;
  }

  return { clientId, clientSecret };
}

export function getRedirectUri(origin: string): string {
  return process.env.ATLASSIAN_REDIRECT_URI || `${origin.replace(/\/$/, '')}/api/auth/callback`;
}
