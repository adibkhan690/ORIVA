import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, logUnauthorizedAccess, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { generateFirebasePasswordResetLink } from '@/lib/firebase/server-verify';
import { isTransactionalEmailConfigured, sendTransactionalEmail } from '@/lib/integrations/email';
import { checkSharedRateLimit } from '@/lib/rate-limit';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const resetRequestSchema = z.object({
  reason: z.string().trim().min(5, 'Provide a clear reason (at least 5 characters).').max(400),
});

/**
 * POST /api/admin/users/[id]/password-reset
 * Authorized password-reset initiator using Firebase Authentication.
 * NEVER returns reset links, tokens, or passwords in the API response or audit logs.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireAuth(req);
    const { id: targetUserId } = await context.params;
    if (!targetUserId || targetUserId.length > 128) {
      return NextResponse.json({ error: 'Invalid user identifier.' }, { status: 400 });
    }

    const rl = await checkSharedRateLimit(`admin_password_reset:${ctx.firebaseUser.uid}`, 10, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many password reset requests. Please wait before trying again.' },
        {
          status: 429,
          headers: rl.retryAfterSeconds > 0 ? { 'Retry-After': String(rl.retryAfterSeconds) } : undefined,
        }
      );
    }

    const isSuperAdmin = ctx.role === 'super_admin';
    const isHrHead = !isSuperAdmin && ctx.role === 'department_head' && ctx.isHrHead;
    if (!isSuperAdmin && !isHrHead) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: `/api/admin/users/${targetUserId}/password-reset`,
        reason: 'Only Super Admin or designated HR Head may initiate password resets.',
      });
      return NextResponse.json(
        { error: 'Only Super Admin or the designated HR Head may initiate password reset emails.' },
        { status: 403 }
      );
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }
    const parsed = resetRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Provide a reason for initiating password reset.' },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const [{ data: targetProfile }, { data: targetRole }] = await Promise.all([
      supabase.from('profiles').select('id, email, full_name').eq('id', targetUserId).maybeSingle(),
      supabase.from('user_roles').select('role').eq('user_id', targetUserId).maybeSingle(),
    ]);

    if (!targetProfile || !targetProfile.email) {
      return NextResponse.json({ error: 'Target user account or email not found.' }, { status: 404 });
    }

    const targetSysRole = targetRole?.role || 'applicant';
    if (!isSuperAdmin && ['super_admin', 'administrator'].includes(targetSysRole)) {
      return NextResponse.json(
        { error: 'HR Head cannot initiate password resets for Administrator or Super Admin accounts.' },
        { status: 403 }
      );
    }

    // Prefer server-side Firebase Admin reset link emailed directly via Resend when both are configured.
    // Never expose the reset link to the caller or logs.
    if (isTransactionalEmailConfigured()) {
      try {
        const { link, available } = await generateFirebasePasswordResetLink(targetProfile.email);
        if (available && link) {
          const safeName = String(targetProfile.full_name || 'Member')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
          const safeLink = String(link)
            .replace(/&/g, '&amp;')
            .replace(/"/g, '&quot;');
          const emailRes = await sendTransactionalEmail(supabase, {
            to: targetProfile.email,
            subject: 'ORIVA — Password Reset Requested',
            text: `Hello ${targetProfile.full_name || 'Member'},\n\nAn authorized ORIVA administrator initiated a password reset for your account. Use the link below to set a new password:\n\n${link}\n\nIf you did not expect this message, please contact ORIVA Administration immediately.`,
            html: `<div style="font-family: sans-serif; color: #282321; max-width: 560px; margin: 0 auto;"><h2 style="color: #571C2C;">ORIVA Password Reset</h2><p>Hello ${safeName},</p><p>An authorized ORIVA administrator initiated a password reset for your account. Use the button below to choose a new password:</p><p style="margin: 24px 0;"><a href="${safeLink}" style="background:#571C2C;color:#F8F4ED;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600;">Reset Password</a></p><p style="font-size:12px;color:#665E59;">If you did not expect this email, contact ORIVA Administration immediately.</p></div>`,
            templateKey: 'general_notice',
            idempotencyKey: `admin-pwd-reset:${targetUserId}:${Math.floor(Date.now() / 60_000)}`,
            recipientUserId: targetUserId,
          });

          if (emailRes.status === 'sent') {
            await writeAuditLog({
              actorUserId: ctx.firebaseUser.uid,
              actorEmail: ctx.firebaseUser.email,
              action: 'admin_password_reset_sent',
              entityType: 'profiles',
              entityId: targetUserId,
              logCategory: 'security',
              outcome: 'success',
              metadata: {
                deliveryMode: 'firebase_admin_resend',
                targetEmail: targetProfile.email,
                reason: parsed.data.reason,
              },
            });

            return NextResponse.json({
              ok: true,
              mode: 'server_email_sent',
              message: `Password reset email sent to ${targetProfile.email}.`,
            });
          }
        }
      } catch (err) {
        console.warn('Server password reset email unavailable, falling back to Firebase client SDK:', err instanceof Error ? err.message : 'unknown');
      }
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'admin_password_reset_initiated',
      entityType: 'profiles',
      entityId: targetUserId,
      logCategory: 'security',
      outcome: 'success',
      metadata: {
        deliveryMode: 'firebase_client_sdk',
        targetEmail: targetProfile.email,
        reason: parsed.data.reason,
      },
    });

    return NextResponse.json({
      ok: true,
      mode: 'client_firebase_sdk',
      email: targetProfile.email,
      message: `Authorized to send official Firebase password reset email to ${targetProfile.email}.`,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('Admin password reset error:', err);
    return NextResponse.json({ error: 'Unable to initiate password reset.' }, { status: 500 });
  }
}
