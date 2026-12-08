// Edge-safe (no next/headers import) so both middleware and route handlers can
// share it. The session cookie is an encrypted + authenticated JWE (A256GCM):
// it cannot be read OR forged without SESSION_SECRET, and it carries its own
// hard expiry.
import { EncryptJWT, jwtDecrypt } from 'jose';

export interface StoredSession {
  refreshToken: string;
  userName?: string;
  userEmail?: string;
  cloudIds: Record<string, string>;
}

const PROD = process.env.NODE_ENV === 'production';

// In production the __Host- prefix makes browsers refuse the cookie unless it
// is Secure, host-only (no Domain) and Path=/ — blocks subdomain cookie
// injection/overwrite.
export const SESSION_COOKIE = PROD ? '__Host-sprint_session' : 'sprint_session';
export const STATE_COOKIE = PROD ? '__Host-oauth_state' : 'oauth_state';

// Absolute session lifetime. After this the user signs in with Atlassian again.
export const SESSION_MAX_AGE_SECONDS = 12 * 60 * 60;

const ISSUER = 'sprint-command-centre';
const AUDIENCE = 'sprint-session';

let cached: { secret: string; key: Uint8Array } | null = null;

function validSecret(s: string | undefined): s is string {
  // Reject short values and the .env.example placeholder.
  return !!s && s.length >= 32 && !/^change-me/i.test(s);
}

export function sessionSecretConfigured(): boolean {
  return validSecret(process.env.SESSION_SECRET);
}

async function getKey(): Promise<Uint8Array | null> {
  const secret = process.env.SESSION_SECRET;
  if (!validSecret(secret)) return null;
  if (cached?.secret === secret) return cached.key;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  cached = { secret, key: new Uint8Array(digest) };
  return cached.key;
}

export async function sealSession(session: StoredSession): Promise<string> {
  const key = await getKey();
  if (!key) throw new Error('SESSION_SECRET is not set (needs at least 32 characters). Generate one with: openssl rand -base64 48');
  return new EncryptJWT({ s: session })
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setIssuedAt()
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setExpirationTime(`${SESSION_MAX_AGE_SECONDS}s`)
    .encrypt(key);
}

// Returns null for anything that is missing, tampered, expired or malformed.
// Fails closed when SESSION_SECRET is not configured.
export async function openSession(token: string | undefined): Promise<StoredSession | null> {
  if (!token) return null;
  const key = await getKey();
  if (!key) return null;
  try {
    const { payload } = await jwtDecrypt(token, key, {
      issuer: ISSUER,
      audience: AUDIENCE,
      keyManagementAlgorithms: ['dir'],
      contentEncryptionAlgorithms: ['A256GCM'],
    });
    const s = payload.s as Partial<StoredSession> | undefined;
    if (!s || typeof s.refreshToken !== 'string' || !s.refreshToken) return null;
    if (!s.cloudIds || typeof s.cloudIds !== 'object') return null;
    return {
      refreshToken: s.refreshToken,
      userName: typeof s.userName === 'string' ? s.userName : undefined,
      userEmail: typeof s.userEmail === 'string' ? s.userEmail : undefined,
      cloudIds: s.cloudIds as Record<string, string>,
    };
  } catch {
    return null;
  }
}
