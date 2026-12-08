import { NextRequest, NextResponse } from 'next/server';
import { createSessionFromCode, LoginDeniedError } from '@/lib/atlassian-oauth';
import { getRedirectUri } from '@/lib/auth-config';
import { audit, clientIp } from '@/lib/audit';
import { rateLimit } from '@/lib/rate-limit';
import { applySessionCookies, appOrigin, expireCookie, STATE_COOKIE } from '@/lib/session';
import { sessionSecretConfigured } from '@/lib/session-token';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

function redirectHome(request: NextRequest, path: string) {
  const response = NextResponse.redirect(new URL(path, appOrigin(request.url)));
  expireCookie(response, STATE_COOKIE);
  return response;
}

export async function GET(request: NextRequest) {
  const ip = clientIp(request.headers);
  if (!rateLimit(`callback:${ip}`, 20, 60_000).ok) {
    return redirectHome(request, '/?error=rate_limited');
  }

  const { searchParams } = request.nextUrl;
  const error = searchParams.get('error');
  const code = searchParams.get('code');
  const state = searchParams.get('state');
  const savedState = request.cookies.get(STATE_COOKIE)?.value;

  if (error) {
    return redirectHome(request, error === 'access_denied' ? '/?error=access_denied' : '/?error=auth_failed');
  }

  if (!code || !state || !savedState || state !== savedState) {
    await audit('login.invalid_state', { ip });
    return redirectHome(request, '/?error=invalid_state');
  }

  if (!sessionSecretConfigured()) {
    console.error('[auth] SESSION_SECRET is missing or shorter than 32 characters');
    return redirectHome(request, '/?error=session_not_configured');
  }

  try {
    const redirectUri = getRedirectUri(appOrigin(request.url));
    const session = await createSessionFromCode(code, redirectUri);
    const response = redirectHome(request, '/?auth=success');
    await applySessionCookies(response, session);
    await audit('login.success', { email: session.userEmail, ip });
    return response;
  } catch (e) {
    if (e instanceof LoginDeniedError) {
      await audit('login.denied', { reason: e.code, email: e.email, ip });
      return redirectHome(request, `/?error=${e.code}`);
    }
    // Details stay in the server log; the URL only ever carries a fixed code.
    console.error('[auth] callback failed:', e instanceof Error ? e.message : e);
    await audit('login.failed', { ip });
    return redirectHome(request, '/?error=auth_failed');
  }
}
