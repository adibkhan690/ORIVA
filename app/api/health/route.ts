import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import {
  isFirebaseClientConfigured,
  isSupabaseClientConfigured,
  isSupabaseServerConfigured,
} from '@/lib/env';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

function classifySupabaseKey(key: string): 'jwt' | 'sb_secret' | 'sb_publishable' | 'other' | 'missing' {
  if (!key) return 'missing';
  if (key.startsWith('eyJ')) return 'jwt';
  if (key.startsWith('sb_secret_')) return 'sb_secret';
  if (key.startsWith('sb_publishable_')) return 'sb_publishable';
  return 'other';
}

export async function GET() {
  const firebaseReady = isFirebaseClientConfigured();
  const supabaseClientReady = isSupabaseClientConfigured();
  const supabaseServerReady = isSupabaseServerConfigured();

  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || '')
    .replace(/^["']|["']$/g, '')
    .trim();
  const anonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '')
    .replace(/^["']|["']$/g, '')
    .trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '')
    .replace(/^["']|["']$/g, '')
    .trim();
  const superAdminRaw = (process.env.SUPER_ADMIN_EMAIL || '')
    .replace(/^["']|["']$/g, '')
    .trim();

  const supabaseUrlValid =
    /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(supabaseUrl) || /^https?:\/\/.+/.test(supabaseUrl);
  const serviceKeyDistinctFromAnon = Boolean(serviceKey && anonKey && serviceKey !== anonKey);
  const anonKeyFormat = classifySupabaseKey(anonKey);
  const serviceKeyFormat = classifySupabaseKey(serviceKey);

  let databaseConnected = false;
  let anonPublicReadOk = false;
  let hasSuperAdmin = false;
  let databaseStatus: 'connected' | 'missing_schema' | 'missing_grants' | 'invalid_credentials' | 'unreachable' | 'not_configured' =
    supabaseServerReady ? 'unreachable' : 'not_configured';
  let databaseDiagnostic = supabaseServerReady
    ? ''
    : 'NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing.';
  let rawErrorHint = '';

  if (supabaseClientReady && supabaseUrlValid) {
    try {
      const publicClient = createClient(supabaseUrl, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { error: anonErr } = await publicClient.from('departments').select('id').limit(1);
      anonPublicReadOk = !anonErr;
    } catch {
      anonPublicReadOk = false;
    }
  }

  if (supabaseServerReady) {
    try {
      const supabase = getSupabaseAdminClient();
      const { error } = await supabase.from('departments').select('id').limit(1);
      if (!error) {
        databaseConnected = true;
        databaseStatus = 'connected';
        databaseDiagnostic = 'Connected to Supabase PostgreSQL and verified ORIVA schema.';
        const { count } = await supabase
          .from('user_roles')
          .select('*', { count: 'exact', head: true })
          .eq('role', 'super_admin');
        hasSuperAdmin = (count ?? 0) > 0;
      } else {
        const msg = error.message || '';
        const code = error.code || '';
        rawErrorHint = `${code ? `[${code}] ` : ''}${msg}`.slice(0, 180);
        if (code === '42P01' || /does not exist|schema cache/i.test(msg)) {
          databaseStatus = 'missing_schema';
          databaseDiagnostic =
            'Supabase is reachable, but ORIVA tables do not exist yet. Run 0001_oriva_schema.sql and 0002_oriva_rls_and_seed.sql in Supabase SQL Editor.';
        } else if (code === '42501' || /permission denied for (table|schema|relation)/i.test(msg)) {
          databaseStatus = 'missing_grants';
          databaseDiagnostic =
            'ORIVA tables exist, but Supabase API roles lack PostgreSQL GRANT permissions. Re-run the updated 0002_oriva_rls_and_seed.sql in Supabase SQL Editor.';
        } else if (/invalid api key|jwt|unauthorized|forbidden/i.test(msg)) {
          databaseStatus = 'invalid_credentials';
          databaseDiagnostic =
            'Supabase rejected the server key. Check that SUPABASE_SERVICE_ROLE_KEY is the service_role secret key from Project Settings -> API Keys.';
        } else {
          databaseStatus = 'unreachable';
          databaseDiagnostic = `Supabase query error (${code || 'unknown'}): ${msg}`;
        }
      }
    } catch (err) {
      databaseConnected = false;
      databaseStatus = 'unreachable';
      databaseDiagnostic =
        err instanceof Error ? `Connection error: ${err.message}` : 'Unable to reach Supabase.';
    }
  }

  const firebaseProjectId = (process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || '')
    .replace(/^["']|["']$/g, '')
    .trim();
  const firebaseAuthDomain = (process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || '')
    .replace(/^["']|["']$/g, '')
    .trim();

  const firebaseKeysPresent = {
    NEXT_PUBLIC_FIREBASE_API_KEY: Boolean(
      (process.env.NEXT_PUBLIC_FIREBASE_API_KEY || '').replace(/^["']|["']$/g, '').trim()
    ),
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: Boolean(firebaseAuthDomain || firebaseProjectId),
    NEXT_PUBLIC_FIREBASE_PROJECT_ID: Boolean(firebaseProjectId),
    NEXT_PUBLIC_FIREBASE_APP_ID: Boolean(
      (process.env.NEXT_PUBLIC_FIREBASE_APP_ID || '').replace(/^["']|["']$/g, '').trim()
    ),
  };

  return NextResponse.json({
    status: 'ok',
    integrations: {
      firebaseConfigured: firebaseReady,
      firebaseKeysPresent,
      supabaseClientConfigured: supabaseClientReady,
      supabaseServerConfigured: supabaseServerReady,
      supabaseUrlValid,
      serviceKeyDistinctFromAnon,
      anonKeyFormat,
      serviceKeyFormat,
      anonPublicReadOk,
      databaseConnected,
      databaseStatus,
      databaseDiagnostic,
      rawErrorHint,
      hasSuperAdmin,
      superAdminEmailConfigured: Boolean(superAdminRaw),
    },
  });
}
