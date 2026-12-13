import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth } from '@/lib/auth/server-auth';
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

    const authAgeSec = Math.floor(Date.now() / 1000) - (ctx.firebaseUser.authTime || 0);
    return NextResponse.json({
      impact,
      requiresRecentReauth: authAgeSec > RECENT_AUTH_MAX_AGE_SECONDS,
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

    const nowSec = Math.floor(Date.now() / 1000);
    const authAgeSec = nowSec - (ctx.firebaseUser.authTime || 0);
    if (authAgeSec > RECENT_AUTH_MAX_AGE_SECONDS) {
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
