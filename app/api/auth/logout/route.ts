import { NextRequest, NextResponse } from 'next/server';
import { audit, clientIp } from '@/lib/audit';
import { clearSession, getStoredSession } from '@/lib/session';

export async function POST(request: NextRequest) {
  const session = await getStoredSession();
  await clearSession();
  if (session) await audit('logout', { email: session.userEmail, ip: clientIp(request.headers) });
  return NextResponse.json({ ok: true });
}
