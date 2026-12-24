import type { NextRequest } from 'next/server';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { isSupabaseServerConfigured } from '@/lib/env';

const MAX_MEMORY_BUCKETS = 10_000;
const hits = new Map<string, { count: number; resetAt: number }>();

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  backend: 'postgres' | 'memory_fallback';
}

function pruneMemoryBuckets(now: number) {
  if (hits.size < MAX_MEMORY_BUCKETS) return;
  for (const [k, v] of hits.entries()) {
    if (v.resetAt <= now) {
      hits.delete(k);
    }
  }
  // If still full under sustained unique-key flood, evict oldest entries
  while (hits.size >= MAX_MEMORY_BUCKETS) {
    const oldestKey = hits.keys().next().value;
    if (!oldestKey) break;
    hits.delete(oldestKey);
  }
}

/**
 * Extracts a single normalized client IP without trusting appended comma-separated
 * proxy chains. Uses x-real-ip first when present, then the leftmost x-forwarded-for hop.
 */
export function getClientIp(req: NextRequest): string {
  const realIp = (req.headers.get('x-real-ip') || '').trim();
  if (realIp && /^[0-9a-fA-F:.]{3,64}$/.test(realIp)) {
    return realIp;
  }
  const forwarded = (req.headers.get('x-forwarded-for') || '').split(',')[0]?.trim() || '';
  if (forwarded && /^[0-9a-fA-F:.]{3,64}$/.test(forwarded)) {
    return forwarded;
  }
  return 'unknown';
}

/**
 * Bounded synchronous in-memory rate limiter used only as a fallback when
 * shared PostgreSQL rate-limit storage is unavailable (e.g. unit tests or before migration 0013).
 */
export function checkRateLimit(
  key: string,
  limit = 30,
  windowMs = 60_000
): { allowed: boolean; remaining: number; retryAfterSeconds?: number } {
  const now = Date.now();
  const safeKey = String(key || 'global').slice(0, 180);
  const entry = hits.get(safeKey);

  if (!entry || entry.resetAt <= now) {
    pruneMemoryBuckets(now);
    hits.set(safeKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: Math.max(0, limit - 1), retryAfterSeconds: 0 };
  }

  if (entry.count >= limit) {
    const retryAfterSeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }

  entry.count += 1;
  return { allowed: true, remaining: Math.max(0, limit - entry.count), retryAfterSeconds: 0 };
}

/**
 * Shared serverless-safe atomic rate limiter backed by PostgreSQL RPC
 * `check_and_increment_rate_limit` (migration 0013_oriva_security_hardening.sql).
 * Falls back cleanly to the bounded in-memory limiter if Supabase is not configured
 * or migration 0013 has not been applied yet, reporting the active backend honestly.
 */
export async function checkSharedRateLimit(
  key: string,
  limit = 30,
  windowMs = 60_000
): Promise<RateLimitResult> {
  const safeKey = String(key || 'global').slice(0, 180);
  const windowSeconds = Math.max(1, Math.ceil(windowMs / 1000));

  if (isSupabaseServerConfigured()) {
    try {
      const supabase = getSupabaseAdminClient();
      const { data, error } = await supabase.rpc('check_and_increment_rate_limit', {
        p_key: safeKey,
        p_limit: limit,
        p_window_seconds: windowSeconds,
      });

      if (!error && data) {
        const row = Array.isArray(data) ? data[0] : data;
        if (row && typeof row.allowed === 'boolean') {
          return {
            allowed: row.allowed,
            remaining: Number(row.remaining ?? 0),
            retryAfterSeconds: Number(row.retry_after_seconds ?? 0),
            backend: 'postgres',
          };
        }
      }
    } catch {
      // Fall through to bounded in-memory limiter when migration 0013 is not applied yet
    }
  }

  const mem = checkRateLimit(safeKey, limit, windowMs);
  return {
    allowed: mem.allowed,
    remaining: mem.remaining,
    retryAfterSeconds: mem.retryAfterSeconds ?? 0,
    backend: 'memory_fallback',
  };
}
