import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getStoredSession } from '@/lib/session';
import { audit, clientIp } from '@/lib/audit';
import { rateLimit } from '@/lib/rate-limit';
import { validateCredentialInput } from '@/lib/credential-validation';
import { readServers, writeServers } from '@/lib/servers-store';
import { encryptSecret } from '@/lib/crypto';
import type { CredentialAuthMethod, CredentialEntry } from '@/lib/types';

const VALID_AUTH_METHODS: CredentialAuthMethod[] = ['ssh_key', 'password', 'other'];

// The encrypted payload never leaves the server — API responses only ever
// carry `hasSecret`. Fetch /reveal to get the plaintext back.
function toPublic(entry: CredentialEntry): Omit<CredentialEntry, 'secret'> {
  const { secret: _secret, ...rest } = entry;
  return rest;
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getStoredSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const { id } = await params;
  const servers = await readServers();
  const server = servers.find((s) => s.id === id);
  if (!server) return NextResponse.json({ error: 'Server not found' }, { status: 404 });

  return NextResponse.json({ credentials: (server.credentials || []).map(toPublic) });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getStoredSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  if (!rateLimit(`cred-write:${session.userEmail}`, 30, 60_000).ok) {
    return NextResponse.json({ error: 'Too many requests — slow down' }, { status: 429 });
  }

  const { id } = await params;
  const body = await request.json().catch(() => null);
  const invalid = validateCredentialInput(body);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
  const username = typeof body?.username === 'string' ? body.username.trim() : '';
  if (!username) return NextResponse.json({ error: 'Username is required' }, { status: 400 });

  const authMethod: CredentialAuthMethod = VALID_AUTH_METHODS.includes(body?.authMethod)
    ? body.authMethod
    : 'ssh_key';
  const secretPlaintext = typeof body?.secret === 'string' ? body.secret : '';
  const portNum = Number(body?.port);

  const servers = await readServers();
  const idx = servers.findIndex((s) => s.id === id);
  if (idx === -1) return NextResponse.json({ error: 'Server not found' }, { status: 404 });

  const server = servers[idx];
  const existingIds = new Set((server.credentials || []).map((c) => c.id));
  let credId = randomUUID();
  while (existingIds.has(credId)) credId = randomUUID();

  const now = new Date().toISOString();
  let secret;
  if (secretPlaintext) {
    try {
      secret = encryptSecret(secretPlaintext);
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : 'Could not encrypt secret' },
        { status: 500 },
      );
    }
  }

  const entry: CredentialEntry = {
    id: credId,
    label: typeof body?.label === 'string' ? body.label.trim() : '',
    username,
    authMethod,
    host: typeof body?.host === 'string' && body.host.trim() ? body.host.trim() : undefined,
    port: Number.isFinite(portNum) && portNum > 0 ? portNum : undefined,
    notes: typeof body?.notes === 'string' ? body.notes.trim() : undefined,
    secret,
    hasSecret: !!secret,
    secretUpdatedAt: secret ? now : undefined,
    createdAt: now,
    updatedAt: now,
  };

  server.credentials = [...(server.credentials || []), entry];
  await writeServers(servers);
  await audit('credential.create', {
    user: session.userEmail,
    ip: clientIp(request.headers),
    serverId: id,
    credId,
    hasSecret: !!secret,
  });

  return NextResponse.json({ credential: toPublic(entry) }, { status: 201 });
}
