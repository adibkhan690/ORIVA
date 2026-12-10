import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, logUnauthorizedAccess, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import {
  createNotification,
  recordMembershipTransition,
} from '@/lib/notifications/server-notifications';

const reviewSchema = z.object({
  decision: z.enum(['under_review', 'approved', 'rejected']),
  reviewNotes: z.string().max(2000).optional().default(''),
  tier: z.string().max(60).optional().default('Standard Member'),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireAuth(req);

    const { id } = await context.params;
    const body = await req.json();
    const parsed = reviewSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid review decision payload.' }, { status: 400 });
    }

    const decision = parsed.data.decision;
    const authorized =
      ctx.role === 'super_admin' ||
      (decision === 'approved'
        ? ctx.hasPermission('members.approve') || ctx.hasPermission('members.edit')
        : decision === 'rejected'
          ? ctx.hasPermission('members.reject') || ctx.hasPermission('members.edit')
          : ctx.hasPermission('members.edit') || ctx.hasPermission('members.approve'));

    if (!authorized) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: `/api/applications/${id}/review`,
        reason: `Missing members permission for decision ${decision}`,
      });
      return NextResponse.json({ error: 'Access denied for reviewing membership applications.' }, { status: 403 });
    }

    const supabase = getSupabaseAdminClient();
    const { data: app, error: fetchErr } = await supabase
      .from('membership_applications')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr || !app) {
      return NextResponse.json({ error: 'Application not found.' }, { status: 404 });
    }

    if (app.status === 'withdrawn') {
      return NextResponse.json({ error: 'Withdrawn applications cannot be reviewed.' }, { status: 400 });
    }

    const now = new Date().toISOString();
    const { data: updatedApp, error: updateErr } = await supabase
      .from('membership_applications')
      .update({
        status: parsed.data.decision,
        review_notes: parsed.data.reviewNotes,
        reviewed_by: ctx.firebaseUser.uid,
        reviewed_at: now,
      })
      .eq('id', id)
      .select('*')
      .single();

    if (updateErr) {
      return NextResponse.json({ error: 'Failed to update application status.' }, { status: 500 });
    }

    if (parsed.data.decision === 'approved') {
      const { data: existingMembership } = await supabase
        .from('memberships')
        .select('*')
        .eq('user_id', app.applicant_user_id)
        .maybeSingle();

      let issuedMemberCode = existingMembership?.member_code || '';
      let membershipId = existingMembership?.id || null;
      const prevStatus = existingMembership?.status || 'applicant';

      if (!existingMembership) {
        const year = new Date().getUTCFullYear();
        const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
        issuedMemberCode = `ORV-MEM-${year}-${suffix}`;
        const expiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();

        const { data: insertedMem } = await supabase
          .from('memberships')
          .insert({
            user_id: app.applicant_user_id,
            member_code: issuedMemberCode,
            status: 'active',
            tier: parsed.data.tier,
            joined_at: now,
            expires_at: expiresAt,
            renewal_enabled: true,
            approved_by: ctx.firebaseUser.uid,
          })
          .select('id')
          .single();
        membershipId = insertedMem?.id || null;
      } else {
        await supabase
          .from('memberships')
          .update({ status: 'active', tier: parsed.data.tier, approved_by: ctx.firebaseUser.uid })
          .eq('id', existingMembership.id);
      }

      // Only promote visitor/applicant/guest_customer to member; NEVER alter privileged roles
      const { data: currentRoleRow } = await supabase
        .from('user_roles')
        .select('role')
        .eq('user_id', app.applicant_user_id)
        .maybeSingle();

      if (
        !currentRoleRow ||
        ['public_visitor', 'applicant', 'guest_customer'].includes(currentRoleRow.role)
      ) {
        await supabase.from('user_roles').upsert(
          {
            user_id: app.applicant_user_id,
            role: 'member',
            assigned_by: ctx.firebaseUser.uid,
          },
          { onConflict: 'user_id' }
        );
      }

      if (app.preferred_department_id) {
        await supabase.from('department_members').upsert(
          {
            department_id: app.preferred_department_id,
            user_id: app.applicant_user_id,
            role_title: 'Member',
          },
          { onConflict: 'department_id,user_id' }
        );
      }

      await recordMembershipTransition(supabase, {
        userId: app.applicant_user_id,
        membershipId,
        previousStatus: prevStatus,
        newStatus: 'active',
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        reason: 'Membership application approved',
        adminNote: parsed.data.reviewNotes,
      });

      await createNotification(supabase, {
        userId: app.applicant_user_id,
        category: 'membership',
        title: 'ORIVA Membership Approved',
        body: `Your membership has been approved. Your Digital ORIVA ID is ${issuedMemberCode}.`,
        actionHref: '/dashboard/id-card',
        metadata: { applicationId: id, memberCode: issuedMemberCode },
      });
    } else if (parsed.data.decision === 'rejected') {
      await recordMembershipTransition(supabase, {
        userId: app.applicant_user_id,
        previousStatus: app.status,
        newStatus: 'rejected',
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        reason: 'Membership application rejected',
        adminNote: parsed.data.reviewNotes,
      });

      await createNotification(supabase, {
        userId: app.applicant_user_id,
        category: 'membership',
        title: 'Membership Application Decision',
        body: parsed.data.reviewNotes
          ? `Your membership application was not approved: ${parsed.data.reviewNotes}`
          : 'Your membership application was not approved at this time.',
        actionHref: '/dashboard/membership',
        metadata: { applicationId: id },
      });
    } else {
      await createNotification(supabase, {
        userId: app.applicant_user_id,
        category: 'membership',
        title: 'Application Under Review',
        body: 'An ORIVA reviewer has opened your membership application for evaluation.',
        actionHref: '/dashboard/membership',
        metadata: { applicationId: id },
      });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: `application_${parsed.data.decision}`,
      entityType: 'membership_applications',
      entityId: id,
      metadata: {
        applicant_user_id: app.applicant_user_id,
        review_notes: parsed.data.reviewNotes,
      },
    });

    return NextResponse.json({ application: updatedApp });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
