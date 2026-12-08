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

  let databaseConnected = false;
  let hasSuperAdmin = false;

  if (supabaseServerReady) {
    try {
      const supabase = getSupabaseAdminClient();
      const { error } = await supabase.from('departments').select('id').limit(1);
      if (!error) {
        databaseConnected = true;
        const { count } = await supabase
          .from('user_roles')
          .select('*', { count: 'exact', head: true })
          .eq('role', 'super_admin');
        hasSuperAdmin = (count ?? 0) > 0;
      }
    } catch {
      databaseConnected = false;
    }
  }

  return NextResponse.json({
    status: 'ok',
    integrations: {
      firebaseConfigured: firebaseReady,
      supabaseClientConfigured: supabaseClientReady,
      supabaseServerConfigured: supabaseServerReady,
      databaseConnected,
      hasSuperAdmin,
      superAdminEmailConfigured: Boolean(process.env.SUPER_ADMIN_EMAIL),
    },
  });
}
