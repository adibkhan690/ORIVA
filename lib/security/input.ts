import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_CODE_REGEX = /^[A-Za-z0-9_-]{3,80}$/;
const SAFE_STORAGE_SEGMENT_REGEX = /^[A-Za-z0-9._-]+$/;

const MIME_EXTENSION_MAP: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'text/plain': 'txt',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
};

/**
 * Strips PostgREST filter operators, quotes, wildcards, and control characters
 * from untrusted search input before passing into `.ilike()` or `.or()`.
 */
export function sanitizePostgrestSearchTerm(raw: string, maxLength = 64): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[%_,()\\.:;"'*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export function isValidVerificationCode(value: unknown): value is string {
  return typeof value === 'string' && SAFE_CODE_REGEX.test(value.trim());
}

export function safeDecodeUriComponent(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/**
 * Rejects path traversal attempts, encoded slashes/dots, backslashes, null bytes,
 * absolute paths, and unsafe segments on Supabase Storage object keys.
 */
export function sanitizeStorageObjectPath(raw: unknown, maxLength = 400): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLength) return null;
  if (/[\x00-\x1f\x7f\\]/.test(trimmed)) return null;
  if (trimmed.startsWith('/') || trimmed.endsWith('/') || trimmed.includes('//')) return null;

  // Decode up to twice to catch double-encoded traversal (%252e%252e)
  let decoded = trimmed;
  for (let i = 0; i < 2; i++) {
    const next = safeDecodeUriComponent(decoded);
    if (next === null) return null;
    decoded = next;
  }
  if (decoded.includes('..') || decoded.includes('\\') || decoded.includes('\0') || decoded.startsWith('/')) {
    return null;
  }

  const segments = trimmed.split('/');
  if (segments.length < 2) return null;
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || !SAFE_STORAGE_SEGMENT_REGEX.test(seg)) {
      return null;
    }
  }
  return trimmed;
}

/**
 * Derives a canonical file extension strictly from a verified magic-byte MIME type
 * so uploaded filename extensions can never spoof executable content.
 */
export function extensionForMime(mimeType: string): string {
  return MIME_EXTENSION_MAP[mimeType] || 'bin';
}

/**
 * Allows only relative same-origin redirect paths, preventing open redirects.
 */
export function isSafeRedirectPath(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/')) return false;
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return false;
  if (/[\x00-\x1f\x7f\\]/.test(trimmed)) return false;
  return true;
}

/**
 * Checks whether an IPv4/IPv6 hostname points to loopback, private RFC1918,
 * link-local, or cloud metadata address ranges (blocks server-side request forgery).
 */
export function isPrivateOrInternalHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('fe80:')
  ) {
    return true;
  }

  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local & cloud metadata 169.254.169.254
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  }
  return false;
}

export function isSafeExternalHttpUrl(raw: unknown): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    if (isPrivateOrInternalHost(url.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function getRequestCorrelationId(req: NextRequest): string {
  const inbound = req.headers.get('x-request-id') || req.headers.get('x-vercel-id') || '';
  const safe = inbound.trim().replace(/[^A-Za-z0-9._:-]/g, '').slice(0, 64);
  return safe || crypto.randomUUID();
}

export function sanitizeDbErrorMessage(
  err: { message?: string; code?: string } | null | undefined,
  fallback: string
): string {
  if (!err) return fallback;
  if (err.code === '23505') return 'A record with this unique value already exists.';
  if (err.code === '23503') return 'Referenced record was not found or cannot be linked.';
  if (err.code === '22P02') return 'Invalid identifier or value format.';
  return fallback;
}

export function apiErrorResponse(
  message: string,
  status: number,
  options?: { requestId?: string; retryAfterSeconds?: number; code?: string }
): NextResponse {
  const headers: Record<string, string> = {};
  if (options?.requestId) {
    headers['X-Request-Id'] = options.requestId;
  }
  if (typeof options?.retryAfterSeconds === 'number' && options.retryAfterSeconds > 0) {
    headers['Retry-After'] = String(Math.ceil(options.retryAfterSeconds));
  }
  return NextResponse.json(
    {
      error: message,
      ...(options?.code ? { code: options.code } : {}),
      ...(options?.requestId ? { requestId: options.requestId } : {}),
    },
    { status, headers }
  );
}
