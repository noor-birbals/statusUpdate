import { ATLASSIAN_SCOPES, getOAuthConfig } from './auth-config';
import type { SessionPayload } from './session';
import { cacheAccessToken, getCachedAccessToken, getStoredSession } from './session';
import { evaluateLogin, type LoginDenial } from './auth-policy';

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

interface AccessibleResource {
  id: string;
  url: string;
  name: string;
  scopes: string[];
}

interface AtlassianUser {
  name?: string;
  email?: string;
  emailVerified?: boolean;
  active?: boolean;
}

export class LoginDeniedError extends Error {
  constructor(
    public code: LoginDenial,
    public email?: string,
  ) {
    super(`Login denied: ${code}`);
  }
}

export function buildAuthorizeUrl(redirectUri: string, state: string): string {
  const config = getOAuthConfig();
  if (!config) throw new Error('OAuth is not configured');

  const params = new URLSearchParams({
    audience: 'api.atlassian.com',
    client_id: config.clientId,
    scope: ATLASSIAN_SCOPES,
    redirect_uri: redirectUri,
    state,
    response_type: 'code',
    prompt: 'consent',
  });

  return `https://auth.atlassian.com/authorize?${params}`;
}

export async function exchangeCodeForTokens(
  code: string,
  redirectUri: string,
): Promise<TokenResponse> {
  const config = getOAuthConfig();
  if (!config) throw new Error('OAuth is not configured');

  const res = await fetch('https://auth.atlassian.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code,
      redirect_uri: redirectUri,
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Token exchange failed: ${body.slice(0, 200)}`);
  }

  return res.json();
}

export async function refreshAccessToken(refreshToken: string): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}> {
  const config = getOAuthConfig();
  if (!config) throw new Error('OAuth is not configured');

  const res = await fetch('https://auth.atlassian.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      grant_type: 'refresh_token',
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: refreshToken,
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Token refresh failed: ${body.slice(0, 200)}`);
  }

  const data: TokenResponse = await res.json();
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  };
}

async function getAccessibleResources(accessToken: string): Promise<AccessibleResource[]> {
  const res = await fetch('https://api.atlassian.com/oauth/token/accessible-resources', {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Failed to load accessible resources: ${body.slice(0, 200)}`);
  }

  return res.json();
}

async function getAtlassianUser(
  accessToken: string,
  resources: AccessibleResource[],
): Promise<AtlassianUser> {
  const headers = { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' };
  let user: AtlassianUser = {};

  try {
    const res = await fetch('https://api.atlassian.com/me', { headers });
    if (res.ok) {
      const j = await res.json();
      user = {
        name: j.name,
        email: typeof j.email === 'string' ? j.email : undefined,
        emailVerified: typeof j.email_verified === 'boolean' ? j.email_verified : undefined,
        active: typeof j.account_status === 'string' ? j.account_status === 'active' : undefined,
      };
    }
  } catch {
    // fall through to the Jira lookup
  }

  // /me needs the read:me scope; if it gave us no email, ask Jira who we are.
  if (!user.email) {
    for (const r of resources.slice(0, 3)) {
      try {
        const res = await fetch(`https://api.atlassian.com/ex/jira/${r.id}/rest/api/3/myself`, { headers });
        if (!res.ok) continue;
        const j = await res.json();
        if (typeof j.emailAddress === 'string' && j.emailAddress) {
          user = {
            ...user,
            name: user.name ?? j.displayName,
            email: j.emailAddress,
            active: j.active !== false,
          };
          break;
        }
      } catch {
        // try the next site
      }
    }
  }

  return user;
}

function mapCloudIds(resources: AccessibleResource[]): Record<string, string> {
  const cloudIds: Record<string, string> = {};
  for (const resource of resources) {
    try {
      const host = new URL(resource.url).hostname;
      cloudIds[host] = resource.id;
    } catch {
      // skip invalid URLs
    }
  }
  return cloudIds;
}

export async function createSessionFromCode(
  code: string,
  redirectUri: string,
): Promise<SessionPayload> {
  const tokens = await exchangeCodeForTokens(code, redirectUri);
  const resources = await getAccessibleResources(tokens.access_token);
  const user = await getAtlassianUser(tokens.access_token, resources);

  // Only active, verified @birbals.com accounts may get a session.
  const denial = evaluateLogin(user);
  if (denial) throw new LoginDeniedError(denial, user.email);

  return {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresAt: Date.now() + tokens.expires_in * 1000,
    userName: user.name,
    userEmail: user.email,
    cloudIds: mapCloudIds(resources),
  };
}

export async function getValidSession(): Promise<SessionPayload | null> {
  const stored = await getStoredSession();
  if (!stored) return null;

  const cached = getCachedAccessToken(stored.refreshToken);
  if (cached && Date.now() < cached.expiresAt - 60_000) {
    return { ...stored, accessToken: cached.accessToken, expiresAt: cached.expiresAt };
  }

  try {
    const refreshed = await refreshAccessToken(stored.refreshToken);
    cacheAccessToken(stored.refreshToken, refreshed.accessToken, refreshed.expiresAt);
    return {
      ...stored,
      accessToken: refreshed.accessToken,
      expiresAt: refreshed.expiresAt,
    };
  } catch {
    return null;
  }
}
