function cleanEnv(val?: string): string {
  return (val || '').replace(/^["']|["']$/g, '').trim();
}

export function isFirebaseClientConfigured(): boolean {
  return Boolean(
    cleanEnv(process.env.NEXT_PUBLIC_FIREBASE_API_KEY) &&
      cleanEnv(process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN) &&
      cleanEnv(process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID) &&
      cleanEnv(process.env.NEXT_PUBLIC_FIREBASE_APP_ID)
  );
}

export function isSupabaseClientConfigured(): boolean {
  return Boolean(
    cleanEnv(process.env.NEXT_PUBLIC_SUPABASE_URL) &&
      cleanEnv(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
  );
}

export function isSupabaseServerConfigured(): boolean {
  return Boolean(
    cleanEnv(process.env.NEXT_PUBLIC_SUPABASE_URL) &&
      cleanEnv(process.env.SUPABASE_SERVICE_ROLE_KEY)
  );
}

export function getPublicAppUrl(): string {
  const configured = cleanEnv(process.env.NEXT_PUBLIC_APP_URL);
  if (configured) {
    const withProtocol = /^https?:\/\//i.test(configured)
      ? configured
      : `https://${configured}`;
    return withProtocol.replace(/\/$/, '');
  }
  if (typeof window !== 'undefined') {
    return window.location.origin;
  }
  return 'http://localhost:3000';
}
