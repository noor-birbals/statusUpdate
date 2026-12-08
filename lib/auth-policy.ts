// Who may use the app. Fail-closed: anything that is not clearly an active,
// verified account on the allowed domain is rejected.

export function allowedEmailDomain(): string {
  return (process.env.ALLOWED_EMAIL_DOMAIN || 'birbals.com').trim().toLowerCase().replace(/^@/, '');
}

// Exact-domain match on a single-@ address — "x@evil.com", "x@birbals.com.evil.com",
// "x@sub.birbals.com" and "birbals.com@evil.com" are all rejected.
export function isAllowedEmail(email: unknown): email is string {
  if (typeof email !== 'string') return false;
  const e = email.trim().toLowerCase();
  if (!e || e.length > 254 || /\s/.test(e)) return false;
  const parts = e.split('@');
  if (parts.length !== 2 || !parts[0]) return false;
  return parts[1] === allowedEmailDomain();
}

export type LoginDenial =
  | 'email_unavailable'
  | 'domain_not_allowed'
  | 'email_unverified'
  | 'account_inactive';

export interface IdentityClaims {
  email?: string;
  emailVerified?: boolean;
  active?: boolean;
}

export function evaluateLogin(user: IdentityClaims): LoginDenial | null {
  if (!user.email) return 'email_unavailable';
  if (!isAllowedEmail(user.email)) return 'domain_not_allowed';
  if (user.emailVerified === false) return 'email_unverified';
  if (user.active === false) return 'account_inactive';
  return null;
}
