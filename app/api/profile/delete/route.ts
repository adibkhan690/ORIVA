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

const selfDeleteSchema = z.object({
  confirmationPhrase: z.literal('DELETE'),
  acknowledgedConsequences: z.literal(true),
  reason: z.string().trim().max(500).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const supabase = getSupabaseAdminClient();
    const impact = await inspectAccountDeletionImpact(
      supabase,
      ctx.firebaseUser.uid,
      ctx.firebaseUser.uid,
      { allowSelfService: true }
    );

    return NextResponse.json({
      impact,
      requiresRecentReauth: !isRecentAuth(ctx.firebaseUser, RECENT_AUTH_MAX_AGE_SECONDS),
    });
  } catch (err) {
    if (err instanceof AuthError || err instanceof AccountDeletionError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to inspect account deletion summary.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const rl = await checkSharedRateLimit(`self_delete_user:${ctx.firebaseUser.uid}`, 5, 60_000);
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
    const parsed = selfDeleteSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            'Please acknowledge deletion consequences and type DELETE exactly to confirm permanent account removal.',
        },
        { status: 400 }
      );
    }

    if (ctx.role === 'super_admin') {
      return NextResponse.json(
        {
          error:
            'Super Admin accounts cannot be self-deleted. Transfer Super Admin stewardship first.',
        },
        { status: 403 }
      );
    }

    if (!isRecentAuth(ctx.firebaseUser, RECENT_AUTH_MAX_AGE_SECONDS)) {
      return NextResponse.json(
        {
          code: 'REAUTH_REQUIRED',
          error:
            'Recent authentication required. Enter your account password to authorize permanent account deletion.',
        },
        { status: 428 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const report = await executePermanentAccountDeletion(supabase, {
      actorUid: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      targetUserId: ctx.firebaseUser.uid,
      reason:
        parsed.data.reason && parsed.data.reason.length >= 5
          ? parsed.data.reason
          : 'Self-initiated permanent account deletion via Account Settings',
      allowSelfService: true,
    });

    return NextResponse.json({ deleted: true, report });
  } catch (err) {
    if (err instanceof AuthError || err instanceof AccountDeletionError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Self-service account deletion failed.' }, { status: 500 });
  }
}
