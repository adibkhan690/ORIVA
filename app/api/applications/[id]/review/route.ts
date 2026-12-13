import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, logUnauthorizedAccess, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import {
  createNotification,
  recordMembershipTransition,
} from '@/lib/notifications/server-notifications';
import {
  approveApplicationAtomically,
  LifecycleWorkflowError,
} from '@/lib/workflows/membership-lifecycle';

const reviewSchema = z.object({
  decision: z.enum(['under_review', 'approved', 'rejected']),
  reviewNotes: z.string().max(2000).optional().default(''),
  tier: z.string().max(60).optional().default('Standard Member'),
  approvedDepartmentId: z.string().uuid().optional(),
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

    if (decision === 'approved') {
      const targetDeptId =
        parsed.data.approvedDepartmentId ||
        app.approved_department_id ||
        app.requested_department_id ||
        app.preferred_department_id;

      if (!targetDeptId) {
        return NextResponse.json(
          { error: 'An active department must be assigned before approving membership.' },
          { status: 400 }
        );
      }

      const approvalResult = await approveApplicationAtomically(supabase, {
        applicationId: id,
        approvedDepartmentId: targetDeptId,
        reviewerId: ctx.firebaseUser.uid,
        reviewerEmail: ctx.firebaseUser.email,
        reviewNotes: parsed.data.reviewNotes,
        tier: parsed.data.tier,
      });

      let { data: updatedApp, error: reloadErr } = await supabase
        .from('membership_applications')
        .select(
          '*, department:departments!membership_applications_preferred_department_id_fkey(id, name, slug)'
        )
        .eq('id', id)
        .single();

      if (reloadErr) {
        const plainRes = await supabase
          .from('membership_applications')
          .select('*')
          .eq('id', id)
          .single();
        updatedApp = plainRes.data;
      }

      return NextResponse.json({
        application: updatedApp,
        approval: approvalResult,
      });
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

    if (parsed.data.decision === 'rejected') {
      const [{ data: roleRow }, { data: profRow }] = await Promise.all([
        supabase.from('user_roles').select('role').eq('user_id', app.applicant_user_id).maybeSingle(),
        supabase
          .from('profiles')
          .select('is_guest_customer, account_classification')
          .eq('id', app.applicant_user_id)
          .maybeSingle(),
      ]);

      if (roleRow?.role === 'applicant') {
        const revertedRole = profRow?.is_guest_customer ? 'guest_customer' : 'public_visitor';
        await supabase
          .from('user_roles')
          .update({ role: revertedRole })
          .eq('user_id', app.applicant_user_id);
        await supabase
          .from('profiles')
          .update({
            account_classification: profRow?.is_guest_customer ? 'guest_customer' : 'visitor',
          })
          .eq('id', app.applicant_user_id);
      }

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
        metadata: { applicationId: id, circularId: app.circular_id || null },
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
    if (err instanceof AuthError || err instanceof LifecycleWorkflowError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
