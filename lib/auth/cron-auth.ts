import crypto from 'node:crypto';

/**
 * Constant-time CRON_SECRET verification for Vercel Cron requests.
 * Always returns false if CRON_SECRET is unset/blank or header does not match.
 */
export function isAuthorizedCronHeader(authHeader: string | null | undefined): boolean {
  const cronSecret = process.env.CRON_SECRET?.trim() || '';
  if (!cronSecret || !authHeader) return false;
  const expected = `Bearer ${cronSecret}`;
  const a = Buffer.from(authHeader, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
