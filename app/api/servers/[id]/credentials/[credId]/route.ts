import { NextRequest, NextResponse } from 'next/server';
import { getStoredSession } from '@/lib/session';
import { audit, clientIp } from '@/lib/audit';
import { rateLimit } from '@/lib/rate-limit';
import { validateCredentialInput } from '@/lib/credential-validation';
import { readServers, writeServers } from '@/lib/servers-store';
import { encryptSecret } from '@/lib/crypto';
import type { CredentialAuthMethod, CredentialEntry } from '@/lib/types';

const VALID_AUTH_METHODS: CredentialAuthMethod[] = ['ssh_key', 'password', 'other'];

function toPublic(entry: CredentialEntry): Omit<CredentialEntry, 'secret'> {
  const { secret: _secret, ...rest } = entry;
  return rest;
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; credId: string }> },
) {
  const session = await getStoredSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  if (!rateLimit(`cred-write:${session.userEmail}`, 30, 60_000).ok) {
    return NextResponse.json({ error: 'Too many requests — slow down' }, { status: 429 });
  }

  const { id, credId } = await params;
  const body = await request.json().catch(() => null);
  const invalid = validateCredentialInput(body);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });

  const servers = await readServers();
  const serverIdx = servers.findIndex((s) => s.id === id);
  if (serverIdx === -1) return NextResponse.json({ error: 'Server not found' }, { status: 404 });

  const server = servers[serverIdx];
  const credIdx = (server.credentials || []).findIndex((c) => c.id === credId);
  if (credIdx === -1) return NextResponse.json({ error: 'Credential not found' }, { status: 404 });

  const current = server.credentials![credIdx];
  const next: CredentialEntry = { ...current };

  if (body.label !== undefined) {
    next.label = typeof body.label === 'string' ? body.label.trim() : current.label;
  }
  if (body.username !== undefined) {
    const trimmed = typeof body.username === 'string' ? body.username.trim() : '';
    if (!trimmed) return NextResponse.json({ error: 'Username cannot be empty' }, { status: 400 });
    next.username = trimmed;
  }
  if (body.authMethod !== undefined) {
    if (!VALID_AUTH_METHODS.includes(body.authMethod)) {
      return NextResponse.json({ error: 'Invalid auth method' }, { status: 400 });
    }
    next.authMethod = body.authMethod;
  }
  if (body.host !== undefined) {
    const trimmed = typeof body.host === 'string' ? body.host.trim() : '';
    next.host = trimmed || undefined;
  }
  if (body.port !== undefined) {
    const portNum = Number(body.port);
    next.port = body.port === '' || body.port === null || !Number.isFinite(portNum) || portNum <= 0
      ? undefined
      : portNum;
  }
  if (body.notes !== undefined) {
    next.notes = typeof body.notes === 'string' ? body.notes : current.notes;
  }

  // An explicit empty string clears the secret; a non-empty string replaces
  // it; leaving `secret` out of the body keeps whatever's already stored.
  if (body.secret !== undefined) {
    if (body.secret === '') {
      next.secret = undefined;
      next.hasSecret = false;
      next.secretUpdatedAt = undefined;
    } else if (typeof body.secret === 'string') {
      try {
        next.secret = encryptSecret(body.secret);
      } catch (e) {
        return NextResponse.json(
          { error: e instanceof Error ? e.message : 'Could not encrypt secret' },
          { status: 500 },
        );
      }
      next.hasSecret = true;
      next.secretUpdatedAt = new Date().toISOString();
    }
  }

  next.updatedAt = new Date().toISOString();
  server.credentials![credIdx] = next;
  await writeServers(servers);
  await audit('credential.update', {
    user: session.userEmail,
    ip: clientIp(request.headers),
    serverId: id,
    credId,
    secretChanged: body.secret !== undefined,
  });

  return NextResponse.json({ credential: toPublic(next) });
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; credId: string }> },
) {
  const session = await getStoredSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  if (!rateLimit(`cred-write:${session.userEmail}`, 30, 60_000).ok) {
    return NextResponse.json({ error: 'Too many requests — slow down' }, { status: 429 });
  }

  const { id, credId } = await params;
  const servers = await readServers();
  const serverIdx = servers.findIndex((s) => s.id === id);
  if (serverIdx === -1) return NextResponse.json({ error: 'Server not found' }, { status: 404 });

  const server = servers[serverIdx];
  const before = server.credentials || [];
  const after = before.filter((c) => c.id !== credId);
  if (after.length === before.length) {
    return NextResponse.json({ error: 'Credential not found' }, { status: 404 });
  }
  server.credentials = after;
  await writeServers(servers);
  await audit('credential.delete', { user: session.userEmail, ip: clientIp(request.headers), serverId: id, credId });

  return NextResponse.json({ ok: true });
}
