import { NextRequest, NextResponse } from 'next/server';
import { buildAuthorizeUrl } from '@/lib/atlassian-oauth';
import { getOAuthConfig, getRedirectUri } from '@/lib/auth-config';
import { clientIp } from '@/lib/audit';
import { rateLimit } from '@/lib/rate-limit';
import { appOrigin, setStateCookie } from '@/lib/session';
import { sessionSecretConfigured } from '@/lib/session-token';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const origin = appOrigin(request.url);

  if (!rateLimit(`login:${clientIp(request.headers)}`, 20, 60_000).ok) {
    return NextResponse.redirect(new URL('/?error=rate_limited', origin));
  }
  if (!getOAuthConfig()) {
    return NextResponse.redirect(new URL('/?error=oauth_not_configured', origin));
  }
  if (!sessionSecretConfigured()) {
    return NextResponse.redirect(new URL('/?error=session_not_configured', origin));
  }

  const state = crypto.randomUUID();
  const redirectUri = getRedirectUri(origin);
  const response = NextResponse.redirect(buildAuthorizeUrl(redirectUri, state));
  setStateCookie(response, state);
  return response;
}
