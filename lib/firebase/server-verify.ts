import crypto from 'crypto';

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
  authTime: number;
}

interface CertCache {
  certs: Record<string, string>;
  expiresAt: number;
}

const MAX_TOKEN_LENGTH = 8192;
const CERT_FETCH_TIMEOUT_MS = 5000;

let certCache: CertCache | null = null;
let inFlightCertFetch: Promise<Record<string, string>> | null = null;

async function getAdminAuthIfConfigured() {
  const saRaw = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (!saRaw.startsWith('{')) return null;

  try {
    const parsed = JSON.parse(saRaw);
    const { initializeApp, getApps, cert } = await import('firebase-admin/app');
    const { getAuth } = await import('firebase-admin/auth');
    const existing = getApps();
    const app =
      existing.length > 0
        ? existing[0]!
        : initializeApp({
            credential: cert(parsed),
          });
    return getAuth(app);
  } catch (err) {
    console.warn('Firebase Admin SDK unavailable, falling back to Google X509 token verification:', err);
    return null;
  }
}

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certCache && certCache.expiresAt > now) {
    return certCache.certs;
  }

  if (inFlightCertFetch) {
    return inFlightCertFetch;
  }

  inFlightCertFetch = (async () => {
    try {
      const res = await fetch(
        'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
        {
          cache: 'no-store',
          signal: AbortSignal.timeout(CERT_FETCH_TIMEOUT_MS),
        }
      );
      if (!res.ok) {
        throw new Error('Failed to retrieve Firebase token signing certificates.');
      }

      const cacheControl = res.headers.get('cache-control') || '';
      const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
      const maxAgeSec = maxAgeMatch ? Math.min(86400, Math.max(60, parseInt(maxAgeMatch[1], 10))) : 3600;
      const certs = (await res.json()) as Record<string, string>;

      certCache = {
        certs,
        expiresAt: Date.now() + maxAgeSec * 1000,
      };
      return certs;
    } finally {
      inFlightCertFetch = null;
    }
  })();

  return inFlightCertFetch;
}

function base64UrlDecode(str: string): Buffer {
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

function safeParseJsonObject(segment: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(base64UrlDecode(segment).toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Token segment must be a JSON object.');
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new Error('Malformed Firebase ID token payload.');
  }
}

export function isRecentAuth(user: VerifiedFirebaseUser, maxAgeSeconds = 300): boolean {
  if (typeof user.authTime !== 'number' || !Number.isFinite(user.authTime) || user.authTime <= 0) {
    return false;
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (user.authTime > nowSec + 300) return false;
  return nowSec - user.authTime <= maxAgeSeconds;
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser> {
  if (!idToken || typeof idToken !== 'string' || idToken.length > MAX_TOKEN_LENGTH) {
    throw new Error('Missing or invalid Firebase ID token.');
  }

  // Prefer official Firebase Admin SDK when service account JSON is configured
  const adminAuth = await getAdminAuthIfConfigured();
  if (adminAuth) {
    const decoded = await adminAuth.verifyIdToken(idToken, true);
    return {
      uid: decoded.uid,
      email: decoded.email || '',
      emailVerified: Boolean(decoded.email_verified),
      name: typeof decoded.name === 'string' ? decoded.name : '',
      authTime: typeof decoded.auth_time === 'number' ? decoded.auth_time : decoded.iat || 0,
    };
  }

  // Cryptographic RS256 verification against Google's official X509 certificates
  const projectId = (process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || '')
    .replace(/^["']|["']$/g, '')
    .trim();
  if (!projectId) {
    throw new Error('Firebase Project ID is not configured on the server.');
  }

  const parts = idToken.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new Error('Malformed Firebase ID token.');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = safeParseJsonObject(headerB64);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('Invalid Firebase token header.');
  }

  let certs = await fetchGooglePublicCerts(false);
  let certPem = certs[header.kid];
  // Handle Google signing key rotation by refreshing cached certs once on unknown kid
  if (!certPem) {
    certs = await fetchGooglePublicCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw new Error('Unknown Firebase signing key.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  const signature = base64UrlDecode(sigB64);
  const validSig = verifier.verify(certPem, signature);
  if (!validSig) {
    throw new Error('Invalid Firebase token signature.');
  }

  const payload = safeParseJsonObject(payloadB64);
  const nowSec = Math.floor(Date.now() / 1000);

  if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) {
    throw new Error('Invalid token subject.');
  }
  if (payload.aud !== projectId) {
    throw new Error('Token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Token issuer mismatch.');
  }
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSec) {
    throw new Error('Firebase session token has expired.');
  }
  if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat) || payload.iat > nowSec + 300) {
    throw new Error('Invalid token issued-at timestamp.');
  }
  if (
    payload.auth_time !== undefined &&
    (typeof payload.auth_time !== 'number' || !Number.isFinite(payload.auth_time) || payload.auth_time > nowSec + 300)
  ) {
    throw new Error('Invalid token authentication timestamp.');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : '',
    emailVerified: Boolean(payload.email_verified),
    name: typeof payload.name === 'string' ? payload.name : '',
    authTime: typeof payload.auth_time === 'number' ? payload.auth_time : payload.iat,
  };
}

export async function setFirebaseCustomRoleClaim(uid: string, role: string): Promise<boolean> {
  const adminAuth = await getAdminAuthIfConfigured();
  if (!adminAuth) return false;
  await adminAuth.setCustomUserClaims(uid, { role, oriva_role: role });
  return true;
}

export async function deleteFirebaseAuthUser(uid: string): Promise<{
  deleted: boolean;
  note: string;
}> {
  const adminAuth = await getAdminAuthIfConfigured();
  if (!adminAuth) {
    return {
      deleted: false,
      note: 'Firebase Admin SDK JSON is not configured; account blocked permanently via ORIVA tombstone ledger.',
    };
  }
  try {
    await adminAuth.revokeRefreshTokens(uid);
  } catch {
    // User might already have no active refresh tokens
  }
  try {
    await adminAuth.deleteUser(uid);
    return { deleted: true, note: 'Firebase Authentication user deleted and refresh tokens revoked.' };
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/user-not-found') {
      return { deleted: true, note: 'Firebase Authentication user already absent.' };
    }
    return {
      deleted: false,
      note: err instanceof Error ? err.message : 'Firebase Admin deletion failed; tombstone remains enforced.',
    };
  }
}

export interface FirebaseAuthUserMetadata {
  available: boolean;
  creationTime: string | null;
  lastSignInTime: string | null;
  lastRefreshTime: string | null;
  emailVerified: boolean | null;
  disabled: boolean | null;
  providers: string[];
  hasPasswordProvider: boolean | null;
  passwordStatus: 'configured' | 'external_provider_only' | 'unavailable';
  note: string;
}

/**
 * Read-only Firebase Auth metadata lookup.
 * NEVER reads, returns, or logs password hashes, salts, or tokens.
 */
export async function getFirebaseAuthUserMetadata(uid: string): Promise<FirebaseAuthUserMetadata> {
  const adminAuth = await getAdminAuthIfConfigured();
  if (!adminAuth) {
    return {
      available: false,
      creationTime: null,
      lastSignInTime: null,
      lastRefreshTime: null,
      emailVerified: null,
      disabled: null,
      providers: [],
      hasPasswordProvider: null,
      passwordStatus: 'unavailable',
      note: 'Firebase Admin SDK JSON is not configured; displaying verified Supabase profile metadata only.',
    };
  }

  try {
    const user = await adminAuth.getUser(uid);
    const providers = Array.from(
      new Set((user.providerData || []).map((p) => p.providerId).filter(Boolean))
    );
    const hasPasswordProvider = providers.includes('password');
    return {
      available: true,
      creationTime: user.metadata?.creationTime || null,
      lastSignInTime: user.metadata?.lastSignInTime || null,
      lastRefreshTime: user.metadata?.lastRefreshTime || null,
      emailVerified: Boolean(user.emailVerified),
      disabled: Boolean(user.disabled),
      providers,
      hasPasswordProvider,
      passwordStatus: hasPasswordProvider ? 'configured' : 'external_provider_only',
      note: hasPasswordProvider
        ? 'Email/password provider is configured in Firebase Authentication (actual password is never readable).'
        : providers.length > 0
          ? `Authenticated via external provider(s): ${providers.join(', ')}.`
          : 'No sign-in provider metadata reported by Firebase Authentication.',
    };
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    return {
      available: false,
      creationTime: null,
      lastSignInTime: null,
      lastRefreshTime: null,
      emailVerified: null,
      disabled: null,
      providers: [],
      hasPasswordProvider: null,
      passwordStatus: 'unavailable',
      note:
        code === 'auth/user-not-found'
          ? 'User record was not found in Firebase Authentication.'
          : 'Unable to query live Firebase Authentication metadata at this time.',
    };
  }
}

/**
 * Generates a Firebase password reset link strictly server-side when Admin SDK is configured.
 * Callers MUST NEVER return this link to the browser or record it in audit logs.
 */
export async function generateFirebasePasswordResetLink(email: string): Promise<{
  link: string | null;
  available: boolean;
}> {
  const adminAuth = await getAdminAuthIfConfigured();
  if (!adminAuth) {
    return { link: null, available: false };
  }
  const link = await adminAuth.generatePasswordResetLink(email);
  return { link, available: true };
}
