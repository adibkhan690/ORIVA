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

let certCache: CertCache | null = null;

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

async function fetchGooglePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (certCache && certCache.expiresAt > now) {
    return certCache.certs;
  }

  const res = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
    { cache: 'no-store' }
  );
  if (!res.ok) {
    throw new Error('Failed to retrieve Firebase token signing certificates.');
  }

  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeSec = maxAgeMatch ? parseInt(maxAgeMatch[1], 10) : 3600;
  const certs = (await res.json()) as Record<string, string>;

  certCache = {
    certs,
    expiresAt: now + maxAgeSec * 1000,
  };
  return certs;
}

function base64UrlDecode(str: string): Buffer {
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser> {
  if (!idToken || typeof idToken !== 'string') {
    throw new Error('Missing Firebase ID token.');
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
  if (parts.length !== 3) {
    throw new Error('Malformed Firebase ID token.');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Invalid Firebase token header.');
  }

  const certs = await fetchGooglePublicCerts();
  const certPem = certs[header.kid];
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

  const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as {
    sub?: string;
    aud?: string;
    iss?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.sub || payload.sub.length > 128) {
    throw new Error('Invalid token subject.');
  }
  if (payload.aud !== projectId) {
    throw new Error('Token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Token issuer mismatch.');
  }
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('Firebase session token has expired.');
  }
  if (!payload.iat || payload.iat > nowSec + 300) {
    throw new Error('Invalid token issued-at timestamp.');
  }

  return {
    uid: payload.sub,
    email: payload.email || '',
    emailVerified: Boolean(payload.email_verified),
    name: payload.name || '',
    authTime: typeof payload.auth_time === 'number' ? payload.auth_time : payload.iat || 0,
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
