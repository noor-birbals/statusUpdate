import { promises as fs } from 'fs';
import path from 'path';

// Append-only security log (JSON lines). Never write secrets or tokens here —
// only who did what, to which record, from where.
const LOG_FILE = path.join(process.cwd(), 'data', 'audit.log');
const MAX_BYTES = 5 * 1024 * 1024;

export function clientIp(headers: Headers): string {
  return (
    headers.get('cf-connecting-ip') ||
    headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    headers.get('x-real-ip') ||
    'unknown'
  );
}

export async function audit(event: string, details: Record<string, unknown> = {}): Promise<void> {
  const line = JSON.stringify({ ts: new Date().toISOString(), event, ...details });
  console.log(`[audit] ${line}`);
  try {
    await fs.mkdir(path.dirname(LOG_FILE), { recursive: true, mode: 0o700 });
    try {
      const { size } = await fs.stat(LOG_FILE);
      if (size > MAX_BYTES) await fs.rename(LOG_FILE, `${LOG_FILE}.1`);
    } catch {
      // no log yet
    }
    await fs.appendFile(LOG_FILE, line + '\n', { mode: 0o600 });
  } catch (e) {
    console.error('[audit] could not write audit log', e instanceof Error ? e.message : e);
  }
}
