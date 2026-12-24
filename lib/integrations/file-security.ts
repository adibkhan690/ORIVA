import { createHash } from 'node:crypto';

export interface FileInspectionResult {
  valid: boolean;
  detectedMime: string | null;
  sha256: string;
  reason?: string;
}

export type FileScanStatus = 'pending_scan' | 'clean' | 'infected' | 'scan_failed';

export interface MalwareScanRequest {
  bucket: string;
  objectPath: string;
  fileName: string;
  detectedMime: string;
  sizeBytes: number;
  sha256: string;
  /** Controlled private-file read handle or bytes supplied only to an approved scanner. */
  getBytes: () => Promise<Uint8Array>;
}

export interface MalwareScanResult {
  status: FileScanStatus;
  scannerName: string;
  antivirusVerified: boolean;
  reason?: string;
  quarantined?: boolean;
}

/**
 * Provider-independent contract for any future approved malware scanner.
 * Required capabilities before connecting a provider:
 * - Secure file-byte or controlled short-lived private-file access
 * - Authenticated provider responses and callback signature verification (where async)
 * - Strict request timeouts, bounded retries, and quarantine-on-failure behavior
 */
export interface MalwareScannerAdapter {
  readonly providerName: string;
  readonly supportsSignatureVerification: boolean;
  readonly timeoutMs: number;
  readonly maxRetries: number;
  scan(request: MalwareScanRequest): Promise<MalwareScanResult>;
  verifyCallbackSignature?(rawBody: string, signatureHeader: string): boolean;
}

export interface MalwareScannerStatus {
  status: 'temporarily_disabled';
  provider: null;
  fileSignatureValidationActive: true;
  malwareScanningOperational: false;
  requireMalwareClearanceForDownload: boolean;
  summary: string;
}

const EXTENSION_MIME_MAP: Record<string, string[]> = {
  pdf: ['application/pdf'],
  jpg: ['image/jpeg'],
  jpeg: ['image/jpeg'],
  png: ['image/png'],
  webp: ['image/webp'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  txt: ['text/plain'],
};

/**
 * Inspect real binary magic bytes rather than trusting browser-supplied MIME types.
 * Rejects executable headers, HTML/SVG script payloads, and spoofed extensions.
 * Note: this is file-signature validation only, NOT antivirus or malware scanning.
 */
export function inspectUploadedFileContent(params: {
  bytes: Uint8Array;
  declaredMime: string;
  fileName: string;
}): FileInspectionResult {
  const { bytes, declaredMime, fileName } = params;
  const sha256 = createHash('sha256').update(bytes).digest('hex');

  if (!bytes || bytes.length === 0) {
    return { valid: false, detectedMime: null, sha256, reason: 'Empty file upload rejected.' };
  }

  const lastDot = fileName.lastIndexOf('.');
  const ext = lastDot > 0 ? fileName.slice(lastDot + 1).toLowerCase() : '';
  const allowedForExt = EXTENSION_MIME_MAP[ext];
  if (!allowedForExt) {
    return {
      valid: false,
      detectedMime: null,
      sha256,
      reason: ext ? `Unsupported file extension ".${ext}".` : 'File must include a supported extension.',
    };
  }

  const startsWith = (sig: number[], offset = 0): boolean => {
    if (bytes.length < offset + sig.length) return false;
    return sig.every((b, i) => bytes[offset + i] === b);
  };

  let detectedMime: string | null = null;

  // Reject Windows PE / ELF executables immediately
  if (startsWith([0x4d, 0x5a]) || startsWith([0x7f, 0x45, 0x4c, 0x46])) {
    return {
      valid: false,
      detectedMime: 'application/x-executable',
      sha256,
      reason: 'Executable binary content is strictly prohibited.',
    };
  }

  if (startsWith([0x25, 0x50, 0x44, 0x46, 0x2d])) {
    detectedMime = 'application/pdf';
  } else if (startsWith([0xff, 0xd8, 0xff])) {
    detectedMime = 'image/jpeg';
  } else if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    detectedMime = 'image/png';
  } else if (startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8)) {
    detectedMime = 'image/webp';
  } else if (startsWith([0x50, 0x4b, 0x03, 0x04])) {
    detectedMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  } else if (ext === 'txt') {
    const sample = new TextDecoder('utf-8', { fatal: false })
      .decode(bytes.slice(0, 2048))
      .toLowerCase();
    if (
      sample.includes('<script') ||
      sample.includes('<html') ||
      sample.includes('<!doctype html') ||
      sample.includes('<svg')
    ) {
      return {
        valid: false,
        detectedMime: 'text/html',
        sha256,
        reason: 'Active HTML/SVG/script content is not permitted inside plain text uploads.',
      };
    }
    const hasNullByte = bytes.slice(0, 1024).some((b) => b === 0x00);
    if (hasNullByte) {
      return {
        valid: false,
        detectedMime: 'application/octet-stream',
        sha256,
        reason: 'Binary content disguised as plain text was rejected.',
      };
    }
    detectedMime = 'text/plain';
  }

  if (!detectedMime) {
    return {
      valid: false,
      detectedMime: null,
      sha256,
      reason: 'File signature does not match any approved ORIVA document or image format.',
    };
  }

  if (!allowedForExt.includes(detectedMime)) {
    return {
      valid: false,
      detectedMime,
      sha256,
      reason: `File content (${detectedMime}) does not match extension ".${ext}".`,
    };
  }

  if (declaredMime && declaredMime !== detectedMime) {
    return {
      valid: false,
      detectedMime,
      sha256,
      reason: `Declared MIME type (${declaredMime}) does not match verified file content (${detectedMime}).`,
    };
  }

  return { valid: true, detectedMime, sha256 };
}

/**
 * Current malware scanner status.
 * External scanning calls are temporarily disabled until an approved provider is connected.
 * Magic-byte/MIME validation remains active, and files recorded as `pending_scan` stay blocked from download.
 */
export function getMalwareScannerStatus(): MalwareScannerStatus {
  return {
    status: 'temporarily_disabled',
    provider: null,
    fileSignatureValidationActive: true,
    malwareScanningOperational: false,
    requireMalwareClearanceForDownload: true,
    summary:
      'External malware scanning is temporarily disabled (no approved provider connected). File signature/MIME checks remain active, and newly uploaded private files recorded as pending_scan are blocked from download until verified clean.',
  };
}

/**
 * Records honest upload security outcome without claiming antivirus clearance.
 * Never silently marks unscanned or failed files as clean.
 */
export async function evaluateUploadSecurity(
  request: MalwareScanRequest,
  adapter: MalwareScannerAdapter | null = null
): Promise<MalwareScanResult> {
  if (!adapter) {
    return {
      status: 'pending_scan',
      scannerName: 'signature_validation_only',
      antivirusVerified: false,
      reason:
        'File signature and MIME checks passed. External malware scanning is not configured; file is not antivirus-verified.',
    };
  }

  try {
    const result = await adapter.scan(request);
    if (result.status === 'clean' && result.antivirusVerified) {
      return result;
    }
    if (result.status === 'infected') {
      return { ...result, antivirusVerified: false, quarantined: true };
    }
    return {
      status: result.status === 'pending_scan' ? 'pending_scan' : 'scan_failed',
      scannerName: result.scannerName || adapter.providerName,
      antivirusVerified: false,
      quarantined: result.status !== 'pending_scan',
      reason: result.reason || 'Malware scan did not return a verified clean verdict.',
    };
  } catch (err) {
    return {
      status: 'scan_failed',
      scannerName: adapter.providerName,
      antivirusVerified: false,
      quarantined: true,
      reason: err instanceof Error ? err.message : 'External malware scan failed.',
    };
  }
}
