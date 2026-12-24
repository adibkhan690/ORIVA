import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, logUnauthorizedAccess, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { recordMembershipTransition } from '@/lib/notifications/server-notifications';
import { enqueueAccountStatusEmail } from '@/lib/notifications/email-workflows';
import { checkSharedRateLimit } from '@/lib/rate-limit';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const suspendSchema = z.object({
  userId: z.string().min(1).max(128),
  action: z.enum(['suspend', 'reinstate']),
  reason: z.string().trim().min(5, 'Provide a clear reason (at least 5 characters).').max(500),
  startDate: z.string().optional(),
  endDate: z.string().nullable().optional(),
  indefinite: z.boolean().optional().default(false),
  internalNote: z.string().max(1000).optional().default(''),
});

/**
 * POST /api/admin/users/suspend
 * Scoped member suspension endpoint.
 * Strictly limited to Super Admin OR the active Department Head of HR (`hr-and-administration`).
 * Ordinary HR staff cannot suspend members, and HR Head cannot suspend Super Admin or delete accounts.
 */
export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const rl = await checkSharedRateLimit(`admin_suspend:${ctx.firebaseUser.uid}`, 20, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many account standing changes. Please wait briefly.' },
        {
          status: 429,
          headers: rl.retryAfterSeconds > 0 ? { 'Retry-After': String(rl.retryAfterSeconds) } : undefined,
        }
      );
    }

    const supabase = getSupabaseAdminClient();

    const isSuperAdmin = ctx.role === 'super_admin';
    const isHrHead = !isSuperAdmin && ctx.role === 'department_head' && ctx.isHrHead;

    if (!isSuperAdmin && !isHrHead) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/admin/users/suspend',
        reason: 'Only Super Admin or the designated HR Head may suspend or reinstate members.',
      });
      return NextResponse.json(
        { error: 'Only Super Admin or the designated HR Department Head may suspend or reinstate members.' },
        { status: 403 }
      );
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }
    const parsed = suspendSchema.safeParse(body);
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message || 'Invalid suspension payload.';
      return NextResponse.json({ error: msg }, { status: 400 });
    }

    const { userId, action, reason, startDate, endDate, indefinite, internalNote } = parsed.data;

    if (userId === ctx.firebaseUser.uid) {
      return NextResponse.json(
        { error: 'You cannot suspend or alter your own account standing.' },
        { status: 400 }
      );
    }

    const [{ data: targetProfile }, { data: targetRole }, { data: targetMembership }] =
      await Promise.all([
        supabase
          .from('profiles')
          .select('id, email, full_name, account_status, restriction_status, prior_membership_status')
          .eq('id', userId)
          .maybeSingle(),
        supabase.from('user_roles').select('role').eq('user_id', userId).maybeSingle(),
        supabase.from('memberships').select('id, status').eq('user_id', userId).maybeSingle(),
      ]);

    if (!targetProfile) {
      return NextResponse.json({ error: 'Target user not found.' }, { status: 404 });
    }

    // Protect Super Admin (and Administrators when invoked by HR Head)
    const targetSysRole = targetRole?.role || 'applicant';
    if (targetSysRole === 'super_admin') {
      return NextResponse.json(
        { error: 'Super Admin accounts cannot be suspended via this workflow.' },
        { status: 403 }
      );
    }
    if (!isSuperAdmin && targetSysRole === 'administrator') {
      return NextResponse.json(
        { error: 'HR Department Head cannot suspend Administrator accounts.' },
        { status: 403 }
      );
    }

    const nowIso = new Date().toISOString();
    const effectiveStart = startDate && !Number.isNaN(Date.parse(startDate))
      ? new Date(startDate).toISOString()
      : nowIso;
    const effectiveEnd =
      action === 'suspend' && !indefinite && endDate && !Number.isNaN(Date.parse(endDate))
        ? new Date(endDate).toISOString()
        : null;

    if (action === 'suspend' && effectiveEnd && effectiveEnd <= effectiveStart) {
      return NextResponse.json(
        { error: 'Suspension end date must be after the start date.' },
        { status: 400 }
      );
    }

    if (action === 'suspend') {
      const restrictionStatus = effectiveEnd ? 'temporarily_restricted' : 'access_restricted';
      const canSuspendMembership = Boolean(
        targetMembership &&
          ['active', 'on_leave', 'resignation_pending', 'pending_renewal'].includes(
            targetMembership.status
          )
      );
      const profileUpdate: Record<string, unknown> = {
        account_status: 'suspended',
        restriction_status: restrictionStatus,
        restriction_reason: reason,
        restriction_expires_at: effectiveEnd,
        updated_at: nowIso,
      };
      if (canSuspendMembership && targetMembership) {
        profileUpdate.prior_membership_status = targetMembership.status;
      }

      const { error: profErr } = await supabase
        .from('profiles')
        .update(profileUpdate)
        .eq('id', userId);

      if (profErr) {
        return NextResponse.json({ error: 'Failed to suspend account.' }, { status: 500 });
      }

      if (canSuspendMembership && targetMembership) {
        const { error: memErr } = await supabase
          .from('memberships')
          .update({
            status: 'suspended',
            digital_id_status: 'on_hold',
          })
          .eq('id', targetMembership.id);
        if (memErr?.code === '42703') {
          await supabase
            .from('memberships')
            .update({ status: 'suspended' })
            .eq('id', targetMembership.id);
        }

        await recordMembershipTransition(supabase, {
          userId,
          membershipId: targetMembership.id,
          previousStatus: targetMembership.status,
          newStatus: 'suspended',
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          reason,
          adminNote: internalNote || undefined,
        });
      }
    } else {
      const currentRestriction = targetProfile.restriction_status || 'normal';
      if (
        !isSuperAdmin &&
        ['permanently_banned', 'email_blocked'].includes(currentRestriction)
      ) {
        return NextResponse.json(
          { error: 'Only Super Admin may lift permanent bans or email blocks.' },
          { status: 403 }
        );
      }

      const { error: profErr } = await supabase
        .from('profiles')
        .update({
          account_status: 'active',
          restriction_status: 'normal',
          restriction_reason: '',
          restriction_expires_at: null,
          prior_membership_status: '',
          updated_at: nowIso,
        })
        .eq('id', userId);

      if (profErr) {
        return NextResponse.json({ error: 'Failed to reinstate account.' }, { status: 500 });
      }

      if (targetMembership && targetMembership.status === 'suspended') {
        const priorStatus = targetProfile.prior_membership_status || 'active';
        const restoredMemStatus = ['active', 'on_leave', 'resignation_pending', 'pending_renewal'].includes(
          priorStatus
        )
          ? priorStatus
          : 'active';
        const restoredDigitalIdStatus = restoredMemStatus === 'on_leave' ? 'on_leave' : 'active';

        const { error: memErr } = await supabase
          .from('memberships')
          .update({
            status: restoredMemStatus,
            digital_id_status: restoredDigitalIdStatus,
          })
          .eq('id', targetMembership.id);
        if (memErr?.code === '42703') {
          await supabase
            .from('memberships')
            .update({ status: restoredMemStatus })
            .eq('id', targetMembership.id);
        }

        await recordMembershipTransition(supabase, {
          userId,
          membershipId: targetMembership.id,
          previousStatus: 'suspended',
          newStatus: restoredMemStatus,
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          reason: `Reinstated: ${reason}`,
          adminNote: internalNote || undefined,
        });
      }
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: action === 'suspend' ? 'member_suspended' : 'member_reinstated',
      entityType: 'profiles',
      entityId: userId,
      metadata: {
        authority: isSuperAdmin ? 'super_admin' : 'hr_head',
        reason,
        startDate: effectiveStart,
        endDate: effectiveEnd,
        indefinite: action === 'suspend' ? indefinite : false,
        internalNote,
        targetEmail: targetProfile.email,
      },
    });

    await enqueueAccountStatusEmail(supabase, {
      userId,
      recipientEmail: targetProfile.email,
      fullName: targetProfile.full_name,
      action,
      effectiveAtIso: nowIso,
    });

    return NextResponse.json({
      success: true,
      userId,
      action,
      accountStatus: action === 'suspend' ? 'suspended' : 'active',
      startDate: effectiveStart,
      endDate: effectiveEnd,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('Member suspension error:', err);
    return NextResponse.json({ error: 'Unable to update member standing.' }, { status: 500 });
  }
}
