import { NextResponse } from 'next/server';
import {
  isFirebaseClientConfigured,
  isSupabaseClientConfigured,
  isSupabaseServerConfigured,
} from '@/lib/env';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

export async function GET() {
  const firebaseReady = isFirebaseClientConfigured();
  const supabaseClientReady = isSupabaseClientConfigured();
  const supabaseServerReady = isSupabaseServerConfigured();

  const superAdminRaw = (process.env.SUPER_ADMIN_EMAIL || '')
    .replace(/^["']|["']$/g, '')
    .trim();

  let databaseConnected = false;
  let hasSuperAdmin = false;
  let databaseStatus: 'connected' | 'missing_schema' | 'missing_grants' | 'invalid_credentials' | 'unreachable' | 'not_configured' =
    supabaseServerReady ? 'unreachable' : 'not_configured';

  if (supabaseServerReady) {
    try {
      const supabase = getSupabaseAdminClient();
      const { error } = await supabase.from('departments').select('id').limit(1);
      if (!error) {
        databaseConnected = true;
        databaseStatus = 'connected';
        const { count } = await supabase
          .from('user_roles')
          .select('*', { count: 'exact', head: true })
          .eq('role', 'super_admin');
        hasSuperAdmin = (count ?? 0) > 0;
      } else {
        const msg = error.message || '';
        const code = error.code || '';
        if (code === '42P01' || /does not exist|schema cache/i.test(msg)) {
          databaseStatus = 'missing_schema';
        } else if (code === '42501' || /permission denied for (table|schema|relation)/i.test(msg)) {
          databaseStatus = 'missing_grants';
        } else if (/invalid api key|jwt|unauthorized|forbidden/i.test(msg)) {
          databaseStatus = 'invalid_credentials';
        } else {
          databaseStatus = 'unreachable';
        }
      }
    } catch {
      databaseConnected = false;
      databaseStatus = 'unreachable';
    }
  }

  return NextResponse.json(
    {
      status: 'ok',
      integrations: {
        firebaseConfigured: firebaseReady,
        supabaseClientConfigured: supabaseClientReady,
        supabaseServerConfigured: supabaseServerReady,
        databaseConnected,
        databaseStatus,
        hasSuperAdmin,
        superAdminEmailConfigured: Boolean(superAdminRaw),
      },
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
