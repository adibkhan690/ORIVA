import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { NextRequest } from 'next/server';
import {
  extensionForMime,
  isPrivateOrInternalHost,
  isSafeExternalHttpUrl,
  isSafeRedirectPath,
  isValidUuid,
  isValidVerificationCode,
  safeDecodeUriComponent,
  sanitizePostgrestSearchTerm,
  sanitizeStorageObjectPath,
} from '../lib/security/input';
import { checkRateLimit, getClientIp } from '../lib/rate-limit';
import { isRecentAuth, verifyFirebaseIdToken } from '../lib/firebase/server-verify';

function mockReq(headers: Record<string, string>): NextRequest {
  return {
    headers: new Headers(headers),
  } as unknown as NextRequest;
}

test('sanitizePostgrestSearchTerm strips filter operators, wildcards, quotes, and control chars', () => {
  const dirty = "alice%,_()'\"\\;:*\x00\x07bob.eq.1";
  const clean = sanitizePostgrestSearchTerm(dirty);
  for (const forbidden of ['%', ',', '(', ')', '.', ':', '"', "'", '*', '\\', '\x00']) {
    assert.equal(clean.includes(forbidden), false, `Expected stripped char: ${JSON.stringify(forbidden)}`);
  }
  assert.ok(clean.includes('alice'));
  assert.ok(clean.includes('bob'));
});

test('sanitizePostgrestSearchTerm enforces maxLength cap', () => {
  const longInput = 'a'.repeat(200);
  assert.equal(sanitizePostgrestSearchTerm(longInput, 64).length, 64);
});

test('isValidUuid validates UUIDs strictly', () => {
  assert.equal(isValidUuid('550e8400-e29b-41d4-a716-446655440000'), true);
  assert.equal(isValidUuid('not-a-uuid'), false);
  assert.equal(isValidUuid("550e8400-e29b-41d4-a716-446655440000' OR 1=1"), false);
  assert.equal(isValidUuid(null), false);
});

test('safeDecodeUriComponent handles malformed percent-encoding without throwing', () => {
  assert.equal(safeDecodeUriComponent('%E0%A4%A'), null);
  assert.equal(safeDecodeUriComponent('ORV-MEM-2026-ABC123'), 'ORV-MEM-2026-ABC123');
  assert.equal(safeDecodeUriComponent('bad%ZZcode'), null);
});

test('isValidVerificationCode enforces safe code charset and length bounds', () => {
  assert.equal(isValidVerificationCode('ORV-MEM-2026-A1B2C3'), true);
  assert.equal(isValidVerificationCode('ORVQR-0123456789abcdef'), true);
  assert.equal(isValidVerificationCode('a'), false);
  assert.equal(isValidVerificationCode('../admin'), false);
  assert.equal(isValidVerificationCode('ORV;DROP TABLE'), false);
  assert.equal(isValidVerificationCode('x'.repeat(100)), false);
});

test('sanitizeStorageObjectPath accepts valid multi-segment paths and blocks traversal/encoding tricks', () => {
  assert.equal(sanitizeStorageObjectPath('user_123/170000-abcd.pdf'), 'user_123/170000-abcd.pdf');
  assert.equal(sanitizeStorageObjectPath('website/uid1/hero-banner.webp'), 'website/uid1/hero-banner.webp');

  const blocked = [
    '../secret/file.pdf',
    'user/../../etc/passwd',
    'user/%2e%2e/secret.pdf',
    'user/%252e%252e/secret.pdf',
    'user\\secret.pdf',
    'user/file\x00.pdf',
    '/user/file.pdf',
    'user//file.pdf',
    'single-segment.pdf',
    'user/file with spaces.pdf',
  ];
  for (const path of blocked) {
    assert.equal(sanitizeStorageObjectPath(path), null, `Expected path rejected: ${path}`);
  }
});

test('extensionForMime derives canonical extensions strictly from verified MIME types', () => {
  assert.equal(extensionForMime('application/pdf'), 'pdf');
  assert.equal(extensionForMime('image/jpeg'), 'jpg');
  assert.equal(extensionForMime('image/png'), 'png');
  assert.equal(extensionForMime('image/webp'), 'webp');
  assert.equal(extensionForMime('text/plain'), 'txt');
  assert.equal(
    extensionForMime('application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
    'docx'
  );
  assert.equal(extensionForMime('text/html'), 'bin');
  assert.equal(extensionForMime('application/x-msdownload'), 'bin');
});

test('isSafeRedirectPath allows only safe same-origin relative paths', () => {
  assert.equal(isSafeRedirectPath('/dashboard/events'), true);
  assert.equal(isSafeRedirectPath('/verify/ORV-MEM-2026-ABC'), true);
  assert.equal(isSafeRedirectPath('//evil.example/phish'), false);
  assert.equal(isSafeRedirectPath('/\\evil.example'), false);
  assert.equal(isSafeRedirectPath('https://evil.example'), false);
  assert.equal(isSafeRedirectPath('javascript:alert(1)'), false);
});

test('SSRF guards block loopback, RFC1918 private, link-local metadata, and non-HTTP URLs', () => {
  for (const host of [
    'localhost',
    'sub.localhost',
    '127.0.0.1',
    '169.254.169.254',
    '10.0.0.1',
    '172.16.0.1',
    '192.168.1.1',
    '::1',
    'metadata.google.internal',
  ]) {
    assert.equal(isPrivateOrInternalHost(host), true, `Expected internal host blocked: ${host}`);
  }

  assert.equal(isSafeExternalHttpUrl('http://127.0.0.1:3000/api/admin/health'), false);
  assert.equal(isSafeExternalHttpUrl('http://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isSafeExternalHttpUrl('file:///etc/passwd'), false);
  assert.equal(isSafeExternalHttpUrl('https://oriva.org/events'), true);
});

test('getClientIp prefers x-real-ip and leftmost x-forwarded-for hop over spoofed tail entries', () => {
  assert.equal(
    getClientIp(mockReq({ 'x-real-ip': '203.0.113.10', 'x-forwarded-for': '198.51.100.5, 10.0.0.1' })),
    '203.0.113.10'
  );
  assert.equal(getClientIp(mockReq({ 'x-forwarded-for': '198.51.100.5, 1.2.3.4' })), '198.51.100.5');
  assert.equal(getClientIp(mockReq({ 'x-real-ip': 'not-an-ip-injection' })), 'unknown');
});

test('checkRateLimit enforces cap and returns positive retryAfterSeconds when exceeded', () => {
  const uniqueKey = `test-rl-${Date.now()}-${Math.random()}`;
  assert.equal(checkRateLimit(uniqueKey, 2, 10_000).allowed, true);
  assert.equal(checkRateLimit(uniqueKey, 2, 10_000).allowed, true);
  const blocked = checkRateLimit(uniqueKey, 2, 10_000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok((blocked.retryAfterSeconds ?? 0) > 0);
});

test('verifyFirebaseIdToken rejects empty, oversized, and malformed ID tokens immediately', async () => {
  await assert.rejects(() => verifyFirebaseIdToken(''));
  await assert.rejects(() => verifyFirebaseIdToken('a'.repeat(9000)));
  await assert.rejects(() => verifyFirebaseIdToken('not-a-jwt'));
  await assert.rejects(() => verifyFirebaseIdToken('aaa.bbb'));
});

test('isRecentAuth enforces upper and lower bounds accurately', () => {
  const nowSec = Math.floor(Date.now() / 1000);
  assert.equal(
    isRecentAuth({ uid: 'u1', email: 'a@b.com', name: 'Test', emailVerified: true, authTime: nowSec - 60 }, 300),
    true
  );
  assert.equal(
    isRecentAuth({ uid: 'u1', email: 'a@b.com', name: 'Test', emailVerified: true, authTime: nowSec - 600 }, 300),
    false
  );
  assert.equal(
    isRecentAuth({ uid: 'u1', email: 'a@b.com', name: 'Test', emailVerified: true, authTime: nowSec + 999 }, 300),
    false
  );
  assert.equal(
    isRecentAuth({ uid: 'u1', email: 'a@b.com', name: 'Test', emailVerified: true, authTime: 0 }, 300),
    false
  );
});

test('migration 0013 enables RLS, locks search_path, uses advisory lock, and restricts RPC grants', () => {
  const migrationSql = readFileSync(
    join(process.cwd(), 'supabase/migrations/0013_oriva_security_hardening.sql'),
    'utf8'
  );
  assert.ok(migrationSql.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(migrationSql.includes('pg_advisory_xact_lock'));
  assert.ok(migrationSql.includes('SET search_path = public'));
  assert.ok(migrationSql.includes('REVOKE ALL ON FUNCTION public.check_and_increment_rate_limit'));
  assert.ok(migrationSql.includes('REVOKE ALL ON FUNCTION public.claim_initial_super_admin_tx'));
  assert.ok(
    migrationSql.includes(
      'GRANT EXECUTE ON FUNCTION public.check_and_increment_rate_limit(TEXT, INTEGER, INTEGER) TO service_role'
    )
  );
  assert.ok(
    migrationSql.includes('GRANT EXECUTE ON FUNCTION public.claim_initial_super_admin_tx(TEXT) TO service_role')
  );
  assert.ok(migrationSql.includes('trg_guard_profile_privileged_columns'));
  assert.ok(migrationSql.includes('trg_guard_application_status_escalation'));
  assert.ok(migrationSql.includes('WITH CHECK'));
});
