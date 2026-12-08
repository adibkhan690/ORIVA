'use client';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getFirebaseIdToken } from '@/lib/firebase/client';
import { isSupabaseClientConfigured } from '@/lib/env';

let cachedAnonClient: SupabaseClient | null = null;
let cachedAuthClient: SupabaseClient | null = null;

/**
 * Public unauthenticated Supabase client for reading intentionally public tables
 * (published events, departments, event categories).
 */
export function getSupabasePublicClient(): SupabaseClient | null {
  if (!isSupabaseClientConfigured()) return null;
  if (!cachedAnonClient) {
    cachedAnonClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
    );
  }
  return cachedAnonClient;
}

/**
 * Official Supabase Third-Party Auth client integrating Firebase Authentication.
 * Every database, Storage, and Realtime request automatically forwards the
 * current Firebase ID token (refreshed as needed by Firebase SDK).
 */
export function getSupabaseFirebaseClient(): SupabaseClient | null {
  if (!isSupabaseClientConfigured()) return null;
  if (!cachedAuthClient) {
    cachedAuthClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        accessToken: async () => {
          const token = await getFirebaseIdToken(false);
          return token ?? '';
        },
        realtime: {
          params: {
            eventsPerSecond: 10,
          },
        },
      }
    );
  }
  return cachedAuthClient;
}
