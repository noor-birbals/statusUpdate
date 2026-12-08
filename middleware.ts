import { NextResponse, type NextRequest } from 'next/server';
import { isAllowedEmail } from '@/lib/auth-policy';
import { openSession, SESSION_COOKIE } from '@/lib/session-token';

// First line of defence for every /api route. Route handlers ALSO verify the
// session themselves, so this is defence in depth, not the only gate.
//
// Pages (/, /servers) are only a login screen + static shell: all data comes
// from /api, which is gated here and in the handlers.

const PUBLIC_API = new Set(['/api/auth/login', '/api/auth/callback', '/api/auth/logout', '/api/auth/me']);
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function json(status: number, error: string) {
  return NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });
}

function hostOf(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return null;
  }
}

// CSRF defence on top of SameSite=Strict: state-changing requests must come
// from our own origin.
function sameOrigin(request: NextRequest): boolean {
  if (request.headers.get('sec-fetch-site') === 'cross-site') return false;
  const originHost = hostOf(request.headers.get('origin'));
  if (!originHost) return false;
  const allowed = new Set<string>();
  const configured = hostOf(process.env.ATLASSIAN_REDIRECT_URI);
  if (configured) allowed.add(configured);
  for (const h of [request.headers.get('host'), request.headers.get('x-forwarded-host')]) {
    if (h) allowed.add(h.split(',')[0].trim().toLowerCase());
  }
  return allowed.has(originHost);
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (!SAFE_METHODS.has(request.method) && !sameOrigin(request)) {
    return json(403, 'Cross-origin request blocked');
  }

  if (!PUBLIC_API.has(pathname)) {
    const session = await openSession(request.cookies.get(SESSION_COOKIE)?.value);
    if (!session || !isAllowedEmail(session.userEmail)) {
      return json(401, 'Not authenticated');
    }
  }

  const response = NextResponse.next();
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

export const config = {
  matcher: ['/api/:path*'],
};
