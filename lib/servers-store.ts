import { promises as fs } from 'fs';
import path from 'path';
import type { ServerEntry, ServerStatus } from './types';

const VALID_STATUSES: ServerStatus[] = ['active', 'flagged', 'done'];

// Older data (or a production data/servers.json that predates a board
// change) can still carry a status value that's no longer one of the 3
// tracked columns — e.g. the retired 'ready' status. Left as-is, those
// entries get counted in the total but silently vanish from every column,
// chart, and KPI tile, since nothing renders an unrecognized status. This
// coerces anything unrecognized back to 'active' so it always shows up
// somewhere consistent with the total count.
function normalizeStatus(entry: ServerEntry): ServerEntry {
  if (VALID_STATUSES.includes(entry.status)) return entry;
  return { ...entry, status: 'active' };
}

// The live data file is NOT committed to git (see .gitignore) — it is
// runtime state written by the app itself and must survive `git pull`
// deploys untouched. On first run (or if it's ever missing) we bootstrap
// it from the tracked seed file so a fresh checkout still has sensible
// starting data.
const DATA_FILE = path.join(process.cwd(), 'data', 'servers.json');
const SEED_FILE = path.join(process.cwd(), 'data', 'servers.seed.json');

async function ensureFile() {
  try {
    await fs.access(DATA_FILE);
  } catch {
    await fs.mkdir(path.dirname(DATA_FILE), { recursive: true, mode: 0o700 });
    let seed = '[]';
    try {
      seed = await fs.readFile(SEED_FILE, 'utf-8');
    } catch {
      // no seed file — start empty
    }
    await fs.writeFile(DATA_FILE, seed, { encoding: 'utf-8', mode: 0o600 });
  }
}

export async function readServers(): Promise<ServerEntry[]> {
  await ensureFile();
  const raw = await fs.readFile(DATA_FILE, 'utf-8');
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(normalizeStatus) : [];
  } catch {
    return [];
  }
}

export async function writeServers(servers: ServerEntry[]): Promise<void> {
  await ensureFile();
  // Write to a temp file then rename, so a crash mid-write can never leave a
  // truncated servers.json. Owner-only permissions: it holds credential
  // metadata and encrypted secrets.
  const tmp = `${DATA_FILE}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(servers, null, 2), { encoding: 'utf-8', mode: 0o600 });
  await fs.rename(tmp, DATA_FILE);
  await fs.chmod(DATA_FILE, 0o600).catch(() => {});
}

export function newServerId(name: string, existingIds: Set<string>): string {
  const base =
    name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'server';
  let id = base;
  let n = 2;
  while (existingIds.has(id)) {
    id = `${base}-${n}`;
    n += 1;
  }
  return id;
}
