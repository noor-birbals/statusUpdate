// Shape and size limits for credential input. Returns an error message, or
// null when the body is acceptable.
const LIMITS: Record<string, number> = {
  label: 100,
  username: 200,
  host: 255,
  notes: 2000,
  secret: 16 * 1024,
};

export function validateCredentialInput(body: Record<string, unknown> | null): string | null {
  if (!body || typeof body !== 'object') return 'Invalid request body';
  for (const [field, max] of Object.entries(LIMITS)) {
    const v = body[field];
    if (v === undefined || v === null) continue;
    if (typeof v !== 'string') return `${field} must be text`;
    if (v.length > max) return `${field} is too long (max ${max} characters)`;
  }
  const host = body.host;
  if (typeof host === 'string' && host.trim() && !/^[A-Za-z0-9._:\-\[\]]+$/.test(host.trim())) {
    return 'host contains invalid characters';
  }
  const port = body.port;
  if (port !== undefined && port !== null && port !== '') {
    const n = Number(port);
    if (!Number.isInteger(n) || n < 1 || n > 65535) return 'port must be between 1 and 65535';
  }
  return null;
}
