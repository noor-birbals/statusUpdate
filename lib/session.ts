import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { isAllowedEmail } from './auth-policy';
import {
  openSession,
  sealSession,
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  STATE_COOKIE,
  type StoredSession,
} from './session-token';

export { SESSION_COOKIE, STATE_COOKIE };
export type { StoredSession };

export interface SessionPayload {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  userName?: string;
  userEmail?: string;
  cloudIds: Record<string, string>;
}

const tokenCache = new Map<string, { accessToken: string; expiresAt: number }>();

export function cookieOptions(maxAge = SESSION_MAX_AGE_SECONDS) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    // Strict: the session cookie is never sent on cross-site requests. (The
    // short-lived OAuth state cookie below uses Lax, because Atlassian's
    // redirect back to /api/auth/callback is a cross-site navigation.)
    sameSite: 'strict' as const,
    path: '/',
    maxAge,
  };
}

export function setStateCookie(response: NextResponse, state: string) {
  response.cookies.set(STATE_COOKIE, state, { ...cookieOptions(600), sameSite: 'lax' });
}

// __Host- cookies can only be overwritten/expired by a Set-Cookie that is
// itself Secure, so deletion must go through set() with the same attributes
// (cookies.delete() would omit Secure and the browser would ignore it).
export function expireCookie(response: NextResponse, name: string) {
  response.cookies.set(name, '', { ...cookieOptions(0), sameSite: 'lax', expires: new Date(0) });
}

export async function applySessionCookies(response: NextResponse, session: SessionPayload) {
  cacheAccessToken(session.refreshToken, session.accessToken, session.expiresAt);
  const stored: StoredSession = {
    refreshToken: session.refreshToken,
    userName: session.userName,
    userEmail: session.userEmail,
    cloudIds: session.cloudIds,
  };
  response.cookies.set(SESSION_COOKIE, await sealSession(stored), cookieOptions());
}

// Every API route calls this. A session is only valid if the cookie decrypts
// (so it was issued by us), has not expired, AND the email is still on the
// allowed domain.
export async function getStoredSession(): Promise<StoredSession | null> {
  const cookieStore = await cookies();
  const stored = await openSession(cookieStore.get(SESSION_COOKIE)?.value);
  if (!stored || !isAllowedEmail(stored.userEmail)) return null;
  return stored;
}

export function getCachedAccessToken(refreshToken: string) {
  return tokenCache.get(refreshToken) ?? null;
}

export function cacheAccessToken(refreshToken: string, accessToken: string, expiresAt: number) {
  tokenCache.set(refreshToken, { accessToken, expiresAt });
}

export async function clearSession() {
  const stored = await getStoredSession();
  if (stored) tokenCache.delete(stored.refreshToken);

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, '', { ...cookieOptions(0), expires: new Date(0) });
}

export function appOrigin(requestUrl: string): string {
  if (process.env.ATLASSIAN_REDIRECT_URI) {
    return new URL(process.env.ATLASSIAN_REDIRECT_URI).origin;
  }
  return new URL(requestUrl).origin;
}
