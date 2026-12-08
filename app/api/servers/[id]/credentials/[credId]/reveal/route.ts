import { NextRequest, NextResponse } from 'next/server';
import { getStoredSession } from '@/lib/session';
import { audit, clientIp } from '@/lib/audit';
import { rateLimit } from '@/lib/rate-limit';
import { readServers } from '@/lib/servers-store';
import { decryptSecret } from '@/lib/crypto';

// POST (not GET) on purpose: this returns a decrypted secret, and a POST
// with no cacheable query string is less likely to end up echoed back by
// browser history, proxies, or access-log query-string capture than a GET.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; credId: string }> },
) {
  const session = await getStoredSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  if (!rateLimit(`cred-reveal:${session.userEmail}`, 15, 60_000).ok) {
    return NextResponse.json({ error: 'Too many reveals — wait a minute' }, { status: 429 });
  }

  const { id, credId } = await params;
  const servers = await readServers();
  const server = servers.find((s) => s.id === id);
  if (!server) return NextResponse.json({ error: 'Server not found' }, { status: 404 });

  const cred = (server.credentials || []).find((c) => c.id === credId);
  if (!cred) return NextResponse.json({ error: 'Credential not found' }, { status: 404 });
  if (!cred.secret) return NextResponse.json({ error: 'No secret stored for this credential' }, { status: 404 });

  try {
    const secret = decryptSecret(cred.secret);
    await audit('credential.reveal', { user: session.userEmail, ip: clientIp(request.headers), serverId: id, credId });
    return NextResponse.json({ secret });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Could not decrypt secret' },
      { status: 500 },
    );
  }
}
