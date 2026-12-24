import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { isAuthorizedCronHeader } from '../lib/auth/cron-auth';
import { SOCIAL_PLATFORM_OPTIONS } from '../lib/cms/website-config';
import { evaluateBackupVerificationRecords } from '../lib/integrations/backups';
import { buildEventIcsCalendar } from '../lib/integrations/calendar-ics';
import { isResendTestSender } from '../lib/integrations/email';
import {
  getErrorMonitoringStatus,
  scrubSensitiveObject,
  scrubSensitiveText,
} from '../lib/integrations/error-monitoring';
import {
  evaluateUploadSecurity,
  getMalwareScannerStatus,
  inspectUploadedFileContent,
  type MalwareScannerAdapter,
} from '../lib/integrations/file-security';
import {
  canTransitionPaymentStatus,
  categorizeRevenueEntries,
  findDuplicateReferences,
} from '../lib/payments/ledger';
import { normalizePhoneNumber } from '../lib/validation/membership';

test('Phone validation is neutral, international, and contains zero WhatsApp wording', () => {
  const valid = normalizePhoneNumber('+880', '01712-345678');
  assert.equal(valid.valid, true);
  assert.equal(valid.normalized, '+8801712345678');

  const empty = normalizePhoneNumber('+880', '   ');
  assert.equal(empty.valid, false);
  assert.equal(/whatsapp/i.test(empty.error || ''), false);

  const badChars = normalizePhoneNumber('+1', '555-abc-1234');
  assert.equal(badChars.valid, false);
  assert.equal(/whatsapp/i.test(badChars.error || ''), false);

  const tooShort = normalizePhoneNumber('+880', '123');
  assert.equal(tooShort.valid, false);
  assert.equal(/whatsapp/i.test(tooShort.error || ''), false);
});

test('CMS social platforms exclude WhatsApp', () => {
  const hasWhatsapp = SOCIAL_PLATFORM_OPTIONS.some(
    (opt) => (opt.value as string).toLowerCase() === 'whatsapp' || /whatsapp/i.test(opt.label)
  );
  assert.equal(hasWhatsapp, false);
});

test('File upload inspection checks real magic bytes and rejects spoofed/executable/HTML files', () => {
  const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
  const validPdf = inspectUploadedFileContent({
    bytes: pdfBytes,
    declaredMime: 'application/pdf',
    fileName: 'receipt.pdf',
  });
  assert.equal(validPdf.valid, true);
  assert.equal(validPdf.detectedMime, 'application/pdf');
  assert.ok(validPdf.sha256.length === 64);

  const spoofedExt = inspectUploadedFileContent({
    bytes: pdfBytes,
    declaredMime: 'image/png',
    fileName: 'fake.png',
  });
  assert.equal(spoofedExt.valid, false);

  const exeBytes = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
  const exeCheck = inspectUploadedFileContent({
    bytes: exeBytes,
    declaredMime: 'application/pdf',
    fileName: 'payload.pdf',
  });
  assert.equal(exeCheck.valid, false);

  const htmlBytes = new TextEncoder().encode('<html><script>alert(1)</script></html>');
  const htmlCheck = inspectUploadedFileContent({
    bytes: htmlBytes,
    declaredMime: 'text/plain',
    fileName: 'notes.txt',
  });
  assert.equal(htmlCheck.valid, false);

  const noExtCheck = inspectUploadedFileContent({
    bytes: pdfBytes,
    declaredMime: 'application/pdf',
    fileName: 'pdf',
  });
  assert.equal(noExtCheck.valid, false);

  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  const validPng = inspectUploadedFileContent({
    bytes: pngBytes,
    declaredMime: 'image/png',
    fileName: 'avatar.png',
  });
  assert.equal(validPng.valid, true);
  assert.equal(validPng.detectedMime, 'image/png');
});

test('Malware scanner status is honestly temporarily_disabled, enforces clearance, and never treats failures as clean', async () => {
  const scannerStatus = getMalwareScannerStatus();
  assert.equal(scannerStatus.status, 'temporarily_disabled');
  assert.equal(scannerStatus.malwareScanningOperational, false);
  assert.equal(scannerStatus.requireMalwareClearanceForDownload, true);
  assert.equal(scannerStatus.fileSignatureValidationActive, true);

  const req = {
    bucket: 'application-documents',
    objectPath: 'user/test.pdf',
    fileName: 'test.pdf',
    detectedMime: 'application/pdf',
    sizeBytes: 8,
    sha256: 'abc',
    getBytes: async () => new Uint8Array([0x25, 0x50, 0x44, 0x46]),
  };

  const unconfiguredOutcome = await evaluateUploadSecurity(req, null);
  assert.equal(unconfiguredOutcome.status, 'pending_scan');
  assert.equal(unconfiguredOutcome.antivirusVerified, false);
  assert.equal(unconfiguredOutcome.scannerName, 'signature_validation_only');

  const failingAdapter: MalwareScannerAdapter = {
    providerName: 'mock_failing',
    supportsSignatureVerification: true,
    timeoutMs: 1000,
    maxRetries: 0,
    scan: async () => {
      throw new Error('Scanner offline');
    },
  };
  const failedOutcome = await evaluateUploadSecurity(req, failingAdapter);
  assert.equal(failedOutcome.status, 'scan_failed');
  assert.equal(failedOutcome.antivirusVerified, false);
  assert.equal(failedOutcome.quarantined, true);
});

test('Error monitoring scrubs secrets/PII and honestly reports temporarily_disabled', () => {
  const status = getErrorMonitoringStatus();
  assert.equal(status.status, 'temporarily_disabled');
  assert.equal(status.scrubbingActive, true);

  const text = scrubSensitiveText('Auth failed for user@example.com with Bearer eyJhbGciOiJIUzI1NiJ9.abc');
  assert.equal(text.includes('user@example.com'), false);
  assert.equal(text.includes('eyJhbGciOiJIUzI1NiJ9'), false);
  assert.match(text, /\[EMAIL_REDACTED\]/);
  assert.match(text, /Bearer \[REDACTED\]/);

  const obj = scrubSensitiveObject({
    apiKey: 'super-secret-value',
    nested: { authorization: 'Bearer xyz123', safeField: 'hello' },
  }) as { apiKey: string; nested: { authorization: string; safeField: string } };
  assert.equal(obj.apiKey, '[REDACTED]');
  assert.equal(obj.nested.authorization, '[REDACTED]');
  assert.equal(obj.nested.safeField, 'hello');
});

test('Calendar ICS export produces valid RFC 5545 output with stable UID and CANCEL support', () => {
  const ics = buildEventIcsCalendar({
    id: 'evt-1234',
    title: 'ORIVA Forum, Session 1; Dhaka',
    description: 'Line 1\nLine 2',
    location: 'Main Hall',
    startAt: '2026-12-25T10:00:00Z',
    endAt: '2026-12-25T12:00:00Z',
    timezone: 'Asia/Dhaka',
  });
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /UID:oriva-event-evt-1234@oriva\.org/);
  assert.match(ics, /METHOD:PUBLISH/);
  assert.match(ics, /X-WR-TIMEZONE:Asia\/Dhaka/);
  assert.match(ics, /SUMMARY:ORIVA Forum\\, Session 1\\; Dhaka/);
  assert.match(ics, /DESCRIPTION:Line 1\\nLine 2/);

  const cancelIcs = buildEventIcsCalendar({
    id: 'evt-1234',
    title: 'ORIVA Forum',
    startAt: '2026-12-25T10:00:00Z',
    endAt: '2026-12-25T12:00:00Z',
    method: 'CANCEL',
    sequence: 2,
  });
  assert.match(cancelIcs, /METHOD:CANCEL/);
  assert.match(cancelIcs, /STATUS:CANCELLED/);
  assert.match(cancelIcs, /SEQUENCE:2/);
});

test('Financial ledger cleanly separates waived fees from collected revenue and catches duplicates', () => {
  const breakdown = categorizeRevenueEntries([
    { status: 'verified', amount: 1000 },
    { status: 'pending', amount: 500 },
    { status: 'rejected', amount: 250 },
    { status: 'refunded', amount: 300 },
    { status: 'administratively_waived', amount: 0, original_amount: 500, is_administratively_waived: true },
  ]);
  assert.equal(breakdown.collectedRevenue, 1000);
  assert.equal(breakdown.pendingAmount, 500);
  assert.equal(breakdown.rejectedAmount, 250);
  assert.equal(breakdown.refundedAmount, 300);
  assert.equal(breakdown.waivedAmount, 500);
  assert.equal(breakdown.counts.waived, 1);

  const dups = findDuplicateReferences([
    { id: 'p1', source: 'ticket_order', reference: 'TRX 9988', status: 'verified' },
    { id: 'p2', source: 'membership_payment', reference: 'trx9988', status: 'pending' },
    { id: 'p3', source: 'membership_payment', reference: 'WAIVED', status: 'administratively_waived' },
    { id: 'p4', source: 'membership_payment', reference: 'WAIVED', status: 'administratively_waived' },
  ]);
  assert.equal(dups.length, 1);
  assert.equal(dups[0].reference, 'TRX9988');

  assert.equal(canTransitionPaymentStatus('pending', 'verified'), true);
  assert.equal(canTransitionPaymentStatus('pending', 'administratively_waived'), true);
  assert.equal(canTransitionPaymentStatus('administratively_waived', 'verified'), false);
  assert.equal(canTransitionPaymentStatus('cancelled', 'verified'), false);
});

test('Backup verification evaluator separates DB, Storage, and Restore Drill with freshness checks', () => {
  const nowMs = Date.parse('2026-12-21T12:00:00Z');
  const emptyReport = evaluateBackupVerificationRecords([], { nowMs });
  assert.equal(emptyReport.dbBackup.status, 'unverified');
  assert.equal(emptyReport.storageBackup.status, 'unverified');
  assert.equal(emptyReport.restoreDrill.status, 'unverified');

  const mixedReport = evaluateBackupVerificationRecords(
    [
      {
        id: 'b1',
        verification_type: 'db_backup',
        verified_at: '2026-12-21T08:00:00Z',
        verified_by: 'u1',
        verified_by_email: 'admin@oriva.org',
        backup_reference: 'sb-snap-001',
        scope: 'PostgreSQL',
        result: 'succeeded',
        notes: 'Confirmed daily snapshot in Supabase dashboard.',
        created_at: '2026-12-21T08:05:00Z',
      },
      {
        id: 'b2',
        verification_type: 'storage_backup',
        verified_at: '2026-12-18T08:00:00Z',
        verified_by: 'u1',
        verified_by_email: 'admin@oriva.org',
        backup_reference: 'bucket-sync-002',
        scope: 'Storage buckets',
        result: 'succeeded',
        notes: 'Older archive snapshot.',
        created_at: '2026-12-18T08:05:00Z',
      },
      {
        id: 'b3',
        verification_type: 'restore_drill',
        verified_at: '2026-12-20T12:00:00Z',
        verified_by: 'u1',
        verified_by_email: 'admin@oriva.org',
        backup_reference: 'drill-003',
        scope: 'Staging DB',
        result: 'failed',
        notes: 'Missing extension blocked restore test.',
        created_at: '2026-12-20T12:15:00Z',
      },
    ],
    { nowMs }
  );

  // Manual records cap at `configured` (never falsely claim automated `operational`)
  assert.equal(mixedReport.dbBackup.status, 'configured');
  assert.equal(mixedReport.storageBackup.status, 'degraded');
  assert.equal(mixedReport.storageBackup.stale, true);
  assert.equal(mixedReport.restoreDrill.status, 'failed');
});

test('Resend test sender detector and constant-time CRON_SECRET verifier work accurately', () => {
  const prevFrom = process.env.EMAIL_FROM_ADDRESS;
  process.env.EMAIL_FROM_ADDRESS = 'ORIVA <onboarding@resend.dev>';
  assert.equal(isResendTestSender(), true);
  process.env.EMAIL_FROM_ADDRESS = 'ORIVA <no-reply@oriva.org>';
  assert.equal(isResendTestSender(), false);
  if (prevFrom === undefined) delete process.env.EMAIL_FROM_ADDRESS;
  else process.env.EMAIL_FROM_ADDRESS = prevFrom;

  const prevCron = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'test-cron-secret-value-12345';
  assert.equal(isAuthorizedCronHeader('Bearer test-cron-secret-value-12345'), true);
  assert.equal(isAuthorizedCronHeader('Bearer wrong-secret'), false);
  assert.equal(isAuthorizedCronHeader(''), false);
  delete process.env.CRON_SECRET;
  assert.equal(isAuthorizedCronHeader('Bearer test-cron-secret-value-12345'), false);
  if (prevCron !== undefined) process.env.CRON_SECRET = prevCron;
});

test('vercel.json cron schedules are Vercel Hobby-compatible (at most once per day, no duplicates)', () => {
  const raw = readFileSync(join(process.cwd(), 'vercel.json'), 'utf8');
  const config = JSON.parse(raw) as { crons: { path: string; schedule: string }[] };
  assert.ok(Array.isArray(config.crons) && config.crons.length === 3);

  const seenPaths = new Set<string>();
  for (const entry of config.crons) {
    assert.equal(seenPaths.has(entry.path), false, `Duplicate cron path: ${entry.path}`);
    seenPaths.add(entry.path);

    const parts = entry.schedule.trim().split(/\s+/);
    assert.equal(parts.length, 5, `Invalid cron expression: ${entry.schedule}`);
    const [minute, hour] = parts;
    assert.match(minute, /^\d{1,2}$/, `Minute field must be fixed for daily Hobby schedule: ${entry.schedule}`);
    assert.match(hour, /^\d{1,2}$/, `Hour field must be fixed for daily Hobby schedule: ${entry.schedule}`);
    assert.ok(Number(minute) >= 0 && Number(minute) <= 59);
    assert.ok(Number(hour) >= 0 && Number(hour) <= 23);
  }

  const jobsCron = config.crons.find((c) => c.path === '/api/cron/jobs');
  assert.equal(jobsCron?.schedule, '0 18 * * *');
});
