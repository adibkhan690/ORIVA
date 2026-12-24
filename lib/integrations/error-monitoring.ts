export interface ErrorReporterPayload {
  source: string;
  severity: 'warning' | 'error' | 'critical';
  message: string;
  context: Record<string, unknown>;
  timestamp: string;
}

/**
 * Provider-independent interface for plugging in a real error monitoring SDK
 * (e.g., Sentry) after explicit installation, initialization, and verification.
 */
export interface ErrorReporterAdapter {
  readonly providerName: string;
  readonly initialized: boolean;
  capture(payload: ErrorReporterPayload): Promise<void>;
}

export interface ErrorMonitoringStatus {
  status: 'temporarily_disabled';
  provider: null;
  scrubbingActive: true;
  summary: string;
}

const SENSITIVE_KEY_PATTERN =
  /(password|secret|token|apikey|api_key|authorization|cookie|service_role|credential|private_key|firebase_service|cron_secret)/i;

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const BEARER_PATTERN = /Bearer\s+[A-Za-z0-9._\-+/=]+/gi;

export function scrubSensitiveText(input: string): string {
  return String(input || '')
    .replace(BEARER_PATTERN, 'Bearer [REDACTED]')
    .replace(EMAIL_PATTERN, '[EMAIL_REDACTED]');
}

export function scrubSensitiveObject(value: unknown, depth = 0): unknown {
  if (depth > 5) return '[MAX_DEPTH]';
  if (typeof value === 'string') return scrubSensitiveText(value);
  if (Array.isArray(value)) {
    return value.slice(0, 25).map((item) => scrubSensitiveObject(item, depth + 1));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = scrubSensitiveObject(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

/**
 * Honest error monitoring status.
 * Temporarily disabled until a real provider SDK and webhook workflow are installed, initialized, and verified.
 */
export function getErrorMonitoringStatus(): ErrorMonitoringStatus {
  return {
    status: 'temporarily_disabled',
    provider: null,
    scrubbingActive: true,
    summary:
      'External error monitoring and reporting webhooks are temporarily disabled (no provider SDK is installed). Local secret/PII scrubbing utilities remain available.',
  };
}
