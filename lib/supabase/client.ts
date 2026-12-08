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
function getCleanSupabaseClientConfig() {
  return {
    url: (process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/^["']|["']$/g, '').trim(),
    anonKey: (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').replace(/^["']|["']$/g, '').trim(),
  };
}

export function getSupabasePublicClient(): SupabaseClient | null {
  if (!isSupabaseClientConfigured()) return null;
  if (!cachedAnonClient) {
    const { url, anonKey } = getCleanSupabaseClientConfig();
    cachedAnonClient = createClient(url, anonKey);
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
    const { url, anonKey } = getCleanSupabaseClientConfig();
    cachedAuthClient = createClient(url, anonKey, {
      accessToken: async () => {
        const token = await getFirebaseIdToken(false);
        return token ?? '';
      },
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    });
  }
  return cachedAuthClient;
}
