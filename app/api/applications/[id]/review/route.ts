import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  AuthError,
  logUnauthorizedAccess,
  requireAuth,
  writeAuditLog,
} from '@/lib/auth/server-auth';
import { isValidUuid } from '@/lib/security/input';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import {
  createNotification,
  recordMembershipTransition,
} from '@/lib/notifications/server-notifications';
import { enqueueApplicationDecisionEmail } from '@/lib/notifications/email-workflows';
import {
  approveApplicationAtomically,
  LifecycleWorkflowError,
} from '@/lib/workflows/membership-lifecycle';

const reviewSchema = z.object({
  decision: z.enum(['under_review', 'approved', 'rejected']),
  reviewNotes: z.string().max(2000).optional().default(''),
  tier: z.string().max(80).optional().default('Standard Member'),
  approvedDepartmentId: z.string().uuid().optional().nullable(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireAuth(req);
    const { id } = await context.params;

    if (!isValidUuid(id)) {
      return NextResponse.json({ error: 'Valid application ID is required.' }, { status: 400 });
    }

    const body = await req.json();
    const parsed = reviewSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid application review payload.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { decision, reviewNotes, tier, approvedDepartmentId } = parsed.data;

    const canApprove =
      ctx.role === 'super_admin' ||
      ctx.hasPermission('members.edit') ||
      ctx.hasPermission('approvals.approve') ||
      ctx.hasPermission('review_applications');

    const canReject =
      canApprove || ctx.hasPermission('approvals.reject');

    const allowed = decision === 'rejected' ? canReject : canApprove;
    if (!allowed) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: `/api/applications/${id}/review (POST)`,
        reason: 'Missing application review permission',
        metadata: { decision },
      });
      return NextResponse.json(
        { error: 'You do not have permission to review membership applications.' },
        { status: 403 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const { data: app, error: fetchErr } = await supabase
      .from('membership_applications')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr) {
      console.error('Fetch application error:', fetchErr);
      return NextResponse.json({ error: 'Unable to load application.' }, { status: 500 });
    }

    if (!app) {
      return NextResponse.json({ error: 'Membership application not found.' }, { status: 404 });
    }

    if (app.status === 'withdrawn') {
      return NextResponse.json(
        { error: 'Withdrawn applications cannot be reviewed.' },
        { status: 400 }
      );
    }

    const now = new Date().toISOString();

    if (decision === 'under_review') {
      if (app.status === 'approved' || app.status === 'rejected') {
        return NextResponse.json(
          { error: 'Finalized applications cannot be moved back to under review.' },
          { status: 409 }
        );
      }

      const { data: updated, error: updErr } = await supabase
        .from('membership_applications')
        .update({
          status: 'under_review',
          review_notes: reviewNotes.trim(),
          reviewed_by: ctx.firebaseUser.uid,
          reviewed_at: now,
        })
        .eq('id', id)
        .in('status', ['draft', 'submitted'])
        .select('*')
        .maybeSingle();

      if (updErr) {
        return NextResponse.json(
          { error: 'Failed to mark application under review.' },
          { status: 500 }
        );
      }
      if (!updated) {
        return NextResponse.json(
          { error: 'Application status changed concurrently and cannot be moved to under review.' },
          { status: 409 }
        );
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'application_marked_under_review',
        entityType: 'membership_applications',
        entityId: id,
        metadata: { applicantUserId: app.applicant_user_id },
      });

      await createNotification(supabase, {
        userId: app.applicant_user_id,
        category: 'approval',
        title: 'Membership Application Under Review',
        body: 'An ORIVA administrator is currently reviewing your membership application.',
        actionHref: '/dashboard/membership',
        metadata: { applicationId: id },
      });

      return NextResponse.json({
        status: 'under_review',
        application: updated,
      });
    }

    if (decision === 'rejected') {
      if (app.status === 'approved') {
        return NextResponse.json(
          { error: 'Approved applications cannot be rejected from review.' },
          { status: 409 }
        );
      }

      const { data: updated, error: updErr } = await supabase
        .from('membership_applications')
        .update({
          status: 'rejected',
          review_notes: reviewNotes.trim(),
          reviewed_by: ctx.firebaseUser.uid,
          reviewed_at: now,
        })
        .eq('id', id)
        .neq('status', 'approved')
        .neq('status', 'withdrawn')
        .select('*')
        .maybeSingle();

      if (updErr) {
        return NextResponse.json(
          { error: 'Failed to reject membership application.' },
          { status: 500 }
        );
      }
      if (!updated) {
        return NextResponse.json(
          { error: 'Application status changed concurrently and cannot be rejected.' },
          { status: 409 }
        );
      }

      await recordMembershipTransition(supabase, {
        userId: app.applicant_user_id,
        previousStatus: app.status || 'applicant',
        newStatus: 'rejected',
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        reason: 'Membership application rejected',
        adminNote: reviewNotes.trim(),
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'application_rejected',
        entityType: 'membership_applications',
        entityId: id,
        logCategory: 'security',
        targetSummary: app.full_name || app.email,
        metadata: {
          applicantUserId: app.applicant_user_id,
          reviewNotes: reviewNotes.trim(),
        },
      });

      await createNotification(supabase, {
        userId: app.applicant_user_id,
        category: 'approval',
        title: 'Membership Application Update',
        body:
          reviewNotes.trim() ||
          'Your ORIVA membership application was not approved at this time.',
        actionHref: '/dashboard/membership',
        metadata: { applicationId: id },
      });

      await enqueueApplicationDecisionEmail(supabase, {
        applicationId: id,
        recipientUserId: app.applicant_user_id,
        recipientEmail: app.email,
        applicantName: app.full_name || 'Applicant',
        decision: 'rejected',
      });

      return NextResponse.json({
        status: 'rejected',
        application: updated,
      });
    }

    // decision === 'approved'
    const targetDeptId =
      approvedDepartmentId ||
      app.approved_department_id ||
      app.requested_department_id ||
      app.preferred_department_id ||
      null;

    if (!targetDeptId) {
      return NextResponse.json(
        { error: 'Select an active department before approving membership.' },
        { status: 400 }
      );
    }

    const result = await approveApplicationAtomically(supabase, {
      applicationId: id,
      approvedDepartmentId: targetDeptId,
      reviewerId: ctx.firebaseUser.uid,
      reviewerEmail: ctx.firebaseUser.email,
      reviewNotes: reviewNotes.trim(),
      tier: tier.trim() || 'Standard Member',
    });

    await supabase
      .from('profiles')
      .update({ account_classification: 'organizational_member' })
      .eq('id', result.applicantUserId)
      .then(() => undefined);

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'application_approved',
      entityType: 'membership_applications',
      entityId: id,
      logCategory: 'security',
      targetSummary: `${app.full_name || app.email} → ${result.departmentName}`,
      metadata: {
        applicantUserId: result.applicantUserId,
        memberCode: result.memberCode,
        departmentId: result.departmentId,
        departmentName: result.departmentName,
        defaultRoleName: result.defaultRoleName,
      },
    });

    await enqueueApplicationDecisionEmail(supabase, {
      applicationId: id,
      recipientUserId: result.applicantUserId,
      recipientEmail: app.email,
      applicantName: app.full_name || 'Member',
      decision: 'approved',
      departmentName: result.departmentName,
      memberCode: result.memberCode,
    });

    return NextResponse.json({
      status: 'approved',
      result,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    if (err instanceof LifecycleWorkflowError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('Application review error:', err);
    return NextResponse.json(
      { error: 'Unable to complete application review.' },
      { status: 500 }
    );
  }
}
