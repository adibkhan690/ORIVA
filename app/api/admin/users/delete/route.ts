import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth } from '@/lib/auth/server-auth';
import { isRecentAuth } from '@/lib/firebase/server-verify';
import { checkSharedRateLimit } from '@/lib/rate-limit';
import {
  AccountDeletionError,
  executePermanentAccountDeletion,
  inspectAccountDeletionImpact,
} from '@/lib/retention/account-deletion';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const RECENT_AUTH_MAX_AGE_SECONDS = 900; // 15 minutes

const deleteAccountSchema = z.object({
  userId: z.string().min(1).max(160),
  reason: z.string().trim().min(5, 'Deletion reason must be at least 5 characters.').max(1000),
  confirmationPhrase: z.literal('DELETE'),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, { requireSuperAdmin: true });
    const userId = (req.nextUrl.searchParams.get('userId') || '').trim();
    if (!userId) {
      return NextResponse.json({ error: 'Target userId query parameter is required.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const impact = await inspectAccountDeletionImpact(supabase, ctx.firebaseUser.uid, userId);

    return NextResponse.json({
      impact,
      requiresRecentReauth: !isRecentAuth(ctx.firebaseUser, RECENT_AUTH_MAX_AGE_SECONDS),
    });
  } catch (err) {
    if (err instanceof AuthError || err instanceof AccountDeletionError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to inspect account deletion impact.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, { requireSuperAdmin: true });
    const rl = await checkSharedRateLimit(`admin_delete_user:${ctx.firebaseUser.uid}`, 10, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many account deletion requests. Please wait briefly.' },
        {
          status: 429,
          headers: rl.retryAfterSeconds > 0 ? { 'Retry-After': String(rl.retryAfterSeconds) } : undefined,
        }
      );
    }

    const body = await req.json().catch(() => null);
    const parsed = deleteAccountSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            'Invalid permanent deletion request. Provide a reason (min. 5 characters) and type DELETE.',
        },
        { status: 400 }
      );
    }

    if (!isRecentAuth(ctx.firebaseUser, RECENT_AUTH_MAX_AGE_SECONDS)) {
      return NextResponse.json(
        {
          code: 'REAUTH_REQUIRED',
          error: 'Recent authentication required. Enter your Super Admin password to authorize permanent account deletion.',
        },
        { status: 428 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const report = await executePermanentAccountDeletion(supabase, {
      actorUid: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      targetUserId: parsed.data.userId,
      reason: parsed.data.reason,
    });

    return NextResponse.json({ report });
  } catch (err) {
    if (err instanceof AuthError || err instanceof AccountDeletionError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Permanent account deletion failed.' }, { status: 500 });
  }
}
