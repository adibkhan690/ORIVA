import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { isSupabaseServerConfigured } from '@/lib/env';

let cachedServiceClient: SupabaseClient | null = null;

/**
 * Server-only Supabase client using SUPABASE_SERVICE_ROLE_KEY.
 * NEVER import or call this from any 'use client' file.
 */
export function getSupabaseAdminClient(): SupabaseClient {
  if (!isSupabaseServerConfigured()) {
    throw new Error(
      'Supabase server credentials are missing. Configure NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.'
    );
  }
  if (!cachedServiceClient) {
    cachedServiceClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      }
    );
  }
  return cachedServiceClient;
}
