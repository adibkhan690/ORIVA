import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import {
  checkMembershipApplicationEligibility,
  hasNonWhitespaceText,
} from '@/lib/validation/membership';
import {
  notifySuperAdmins,
  recordMembershipTransition,
} from '@/lib/notifications/server-notifications';
import { isHoldWindowExpired } from '@/lib/workflows/membership-lifecycle';

const serviceRequestSchema = z.object({
  requestType: z.enum(['temporary_leave', 'leave_extension', 'resignation', 'rejoining']),
  reason: z.string().max(2000),
  additionalExplanation: z.string().max(3000).optional().default(''),
  startDate: z.string().max(20).optional(),
  expectedReturnDate: z.string().max(20).optional(),
  effectiveDate: z.string().max(20).optional(),
  requestedDepartmentId: z.string().uuid().optional(),
  supportingDocPath: z.string().max(300).optional().default(''),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const supabase = getSupabaseAdminClient();
    const uid = ctx.firebaseUser.uid;

    const [
      { data: membership },
      deptRowsRes,
      roleRowsRes,
      { data: departments },
      historyRes,
      requestsRes,
      eligibility,
    ] = await Promise.all([
      supabase.from('memberships').select('*').eq('user_id', uid).maybeSingle(),
      supabase
        .from('department_members')
        .select('id, role_title, status, is_primary, joined_at, department:departments(id, name, slug, status)')
        .eq('user_id', uid),
      supabase
        .from('user_role_assignments')
        .select('id, status, expires_at, role:roles(id, name, slug, description, status)')
        .eq('user_id', uid),
      supabase.from('departments').select('id, name, slug, status').eq('status', 'active').order('name'),
      supabase
        .from('membership_history')
        .select('*')
        .eq('user_id', uid)
        .order('created_at', { ascending: false }),
      supabase
        .from('membership_requests')
        .select('*, department:departments(id, name, slug)')
        .eq('user_id', uid)
        .order('created_at', { ascending: false }),
      checkMembershipApplicationEligibility(supabase, uid, ctx.role),
    ]);

    const deptRows =
      deptRowsRes.error?.code === '42703'
        ? (
            await supabase
              .from('department_members')
              .select('id, role_title, joined_at, department:departments(id, name, slug, status)')
              .eq('user_id', uid)
          ).data || []
        : (deptRowsRes.data || []).filter((d) => (d as { status?: string }).status !== 'ended');

    const roleRows =
      roleRowsRes.error?.code === '42703'
        ? (
            await supabase
              .from('user_role_assignments')
              .select('id, role:roles(id, name, slug, description)')
              .eq('user_id', uid)
          ).data || []
        : (roleRowsRes.data || []).filter((r) => {
            const st = (r as { status?: string }).status || 'active';
            const exp = (r as { expires_at?: string | null }).expires_at || null;
            return st === 'active' && (!exp || new Date(exp).getTime() > Date.now());
          });

    const migrationPending =
      historyRes.error?.code === '42P01' || requestsRes.error?.code === '42P01';

    return NextResponse.json({
      membership: membership || null,
      accountState: ctx.accountState,
      departmentMemberships: deptRows,
      assignedRoles: roleRows,
      departments: departments || [],
      history: historyRes.data || [],
      requests: requestsRes.data || [],
      eligibility,
      migrationPending,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const body = await req.json();
    const parsed = serviceRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid membership service request.' }, { status: 400 });
    }

    const {
      requestType,
      reason,
      additionalExplanation,
      startDate,
      expectedReturnDate,
      effectiveDate,
      requestedDepartmentId,
      supportingDocPath,
    } = parsed.data;

    if (!hasNonWhitespaceText(reason, 5)) {
      return NextResponse.json(
        { error: 'Please provide a clear non-empty reason (at least 5 characters).' },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const uid = ctx.firebaseUser.uid;

    const [{ data: membership }, { data: existingPending, error: pendingCheckErr }] = await Promise.all([
      supabase.from('memberships').select('*').eq('user_id', uid).maybeSingle(),
      supabase
        .from('membership_requests')
        .select('id, request_type')
        .eq('user_id', uid)
        .eq('status', 'pending_review')
        .eq('request_type', requestType),
    ]);

    if (pendingCheckErr?.code === '42P01') {
      return NextResponse.json(
        { error: 'Membership lifecycle migration (0004) must be applied before submitting requests.' },
        { status: 503 }
      );
    }

    if (!membership) {
      return NextResponse.json(
        { error: 'No membership record found for your account.' },
        { status: 404 }
      );
    }

    if (existingPending && existingPending.length > 0) {
      return NextResponse.json(
        { error: 'You already have a pending request of this type awaiting review.' },
        { status: 409 }
      );
    }

    if (requestType === 'temporary_leave') {
      if (!['active', 'pending_renewal'].includes(membership.status)) {
        return NextResponse.json(
          { error: 'Only active members can request a temporary leave.' },
          { status: 400 }
        );
      }
      if (!startDate || !expectedReturnDate || expectedReturnDate <= startDate) {
        return NextResponse.json(
          { error: 'Expected return date must be after the leave start date.' },
          { status: 400 }
        );
      }

      const { data: created, error } = await supabase
        .from('membership_requests')
        .insert({
          user_id: uid,
          membership_id: membership.id,
          request_type: 'temporary_leave',
          status: 'pending_review',
          reason: reason.trim(),
          additional_explanation: additionalExplanation.trim(),
          start_date: startDate,
          expected_return_date: expectedReturnDate,
          supporting_doc_path: supportingDocPath.trim(),
        })
        .select('*, department:departments(id, name, slug)')
        .single();

      if (error) {
        return NextResponse.json({ error: 'Unable to submit temporary leave request.' }, { status: 500 });
      }

      await writeAuditLog({
        actorUserId: uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'temporary_leave_requested',
        entityType: 'membership_requests',
        entityId: created.id,
        metadata: { startDate, expectedReturnDate },
      });

      await notifySuperAdmins(supabase, {
        category: 'leave',
        title: 'Temporary Leave Request Pending',
        body: `${ctx.profile?.full_name || ctx.firebaseUser.email} requested temporary leave (${startDate} to ${expectedReturnDate}).`,
        actionHref: '/admin/approvals',
        metadata: { requestId: created.id },
      });

      return NextResponse.json({ request: created }, { status: 201 });
    }

    if (requestType === 'leave_extension') {
      if (membership.status !== 'on_leave') {
        return NextResponse.json(
          { error: 'Leave extension requests are only available while your standing is On Leave.' },
          { status: 400 }
        );
      }
      if (!expectedReturnDate) {
        return NextResponse.json(
          { error: 'Please specify the new expected return date.' },
          { status: 400 }
        );
      }

      const { data: latestLeave } = await supabase
        .from('membership_requests')
        .select('id, expected_return_date')
        .eq('user_id', uid)
        .eq('request_type', 'temporary_leave')
        .eq('status', 'approved')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (latestLeave?.expected_return_date && expectedReturnDate <= latestLeave.expected_return_date) {
        return NextResponse.json(
          { error: `Extension return date must be after ${latestLeave.expected_return_date}.` },
          { status: 400 }
        );
      }

      const { data: created, error } = await supabase
        .from('membership_requests')
        .insert({
          user_id: uid,
          membership_id: membership.id,
          request_type: 'leave_extension',
          status: 'pending_review',
          reason: reason.trim(),
          additional_explanation: additionalExplanation.trim(),
          expected_return_date: expectedReturnDate,
          parent_request_id: latestLeave?.id || null,
          supporting_doc_path: supportingDocPath.trim(),
        })
        .select('*, department:departments(id, name, slug)')
        .single();

      if (error) {
        return NextResponse.json({ error: 'Unable to submit leave extension request.' }, { status: 500 });
      }

      await writeAuditLog({
        actorUserId: uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'leave_extension_requested',
        entityType: 'membership_requests',
        entityId: created.id,
        metadata: { expectedReturnDate },
      });

      await notifySuperAdmins(supabase, {
        category: 'leave',
        title: 'Leave Extension Request Pending',
        body: `${ctx.profile?.full_name || ctx.firebaseUser.email} requested a leave extension until ${expectedReturnDate}.`,
        actionHref: '/admin/approvals',
        metadata: { requestId: created.id },
      });

      return NextResponse.json({ request: created }, { status: 201 });
    }

    if (requestType === 'resignation') {
      if (ctx.role === 'super_admin') {
        return NextResponse.json(
          { error: 'Super Admin governance credentials cannot resign via self-service. Transfer Super Admin authority first.' },
          { status: 403 }
        );
      }
      if (!['active', 'on_leave', 'pending_renewal'].includes(membership.status)) {
        return NextResponse.json(
          { error: 'Only active or on-leave members can submit a permanent resignation.' },
          { status: 400 }
        );
      }
      if (!effectiveDate) {
        return NextResponse.json({ error: 'Effective resignation date is mandatory.' }, { status: 400 });
      }

      const { data: created, error } = await supabase
        .from('membership_requests')
        .insert({
          user_id: uid,
          membership_id: membership.id,
          request_type: 'resignation',
          status: 'pending_review',
          reason: reason.trim(),
          additional_explanation: additionalExplanation.trim(),
          effective_date: effectiveDate,
          supporting_doc_path: supportingDocPath.trim(),
        })
        .select('*, department:departments(id, name, slug)')
        .single();

      if (error) {
        return NextResponse.json({ error: 'Unable to submit resignation request.' }, { status: 500 });
      }

      const prevStatus = membership.status;
      await supabase
        .from('memberships')
        .update({ status: 'resignation_pending' })
        .eq('id', membership.id);

      await recordMembershipTransition(supabase, {
        userId: uid,
        membershipId: membership.id,
        previousStatus: prevStatus,
        newStatus: 'resignation_pending',
        actorUserId: uid,
        actorEmail: ctx.firebaseUser.email,
        reason: reason.trim(),
      });

      await writeAuditLog({
        actorUserId: uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'resignation_requested',
        entityType: 'membership_requests',
        entityId: created.id,
        metadata: { effectiveDate },
      });

      await notifySuperAdmins(supabase, {
        category: 'approval',
        title: 'Resignation Request Submitted',
        body: `${ctx.profile?.full_name || ctx.firebaseUser.email} submitted a resignation effective ${effectiveDate}.`,
        actionHref: '/admin/approvals',
        metadata: { requestId: created.id },
      });

      return NextResponse.json({ request: created }, { status: 201 });
    }

    // Rejoining Request (Former Members only)
    if (!['former_member', 'inactive', 'expired'].includes(membership.status)) {
      return NextResponse.json(
        { error: 'Rejoining requests are strictly for former ORIVA members.' },
        { status: 400 }
      );
    }

    const holdExpired =
      (membership as { digital_id_status?: string }).digital_id_status === 'retired' ||
      isHoldWindowExpired((membership as { hold_expires_at?: string | null }).hold_expires_at);

    if (holdExpired) {
      await supabase
        .from('memberships')
        .update({
          digital_id_status: 'retired',
          retired_at: (membership as { retired_at?: string | null }).retired_at || new Date().toISOString(),
        })
        .eq('id', membership.id)
        .then(() => undefined);

      return NextResponse.json(
        {
          error:
            'Your 3-month post-resignation Digital ORIVA ID hold has expired and your ID is now retired. Historical membership records remain preserved; contact administration for review.',
        },
        { status: 400 }
      );
    }

    if (!requestedDepartmentId) {
      return NextResponse.json(
        { error: 'Please select a preferred department for rejoining.' },
        { status: 400 }
      );
    }

    const { data: deptCheck } = await supabase
      .from('departments')
      .select('id, status')
      .eq('id', requestedDepartmentId)
      .maybeSingle();

    if (!deptCheck || (deptCheck.status && deptCheck.status !== 'active')) {
      return NextResponse.json({ error: 'Select an active department.' }, { status: 400 });
    }

    const { data: created, error } = await supabase
      .from('membership_requests')
      .insert({
        user_id: uid,
        membership_id: membership.id,
        request_type: 'rejoining',
        status: 'pending_review',
        reason: reason.trim(),
        additional_explanation: additionalExplanation.trim(),
        requested_department_id: requestedDepartmentId,
        supporting_doc_path: supportingDocPath.trim(),
      })
      .select('*, department:departments(id, name, slug)')
      .single();

    if (error) {
      return NextResponse.json({ error: 'Unable to submit rejoining request.' }, { status: 500 });
    }

    const prevStatus = membership.status;
    await supabase
      .from('memberships')
      .update({ status: 'rejoining_pending' })
      .eq('id', membership.id);

    await recordMembershipTransition(supabase, {
      userId: uid,
      membershipId: membership.id,
      previousStatus: prevStatus,
      newStatus: 'rejoining_pending',
      actorUserId: uid,
      actorEmail: ctx.firebaseUser.email,
      reason: reason.trim(),
    });

    await writeAuditLog({
      actorUserId: uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'rejoining_requested',
      entityType: 'membership_requests',
      entityId: created.id,
      metadata: { requestedDepartmentId, memberCode: membership.member_code },
    });

    await notifySuperAdmins(supabase, {
      category: 'approval',
      title: 'Former Member Rejoining Request',
      body: `${ctx.profile?.full_name || ctx.firebaseUser.email} (${membership.member_code}) requested to rejoin ORIVA.`,
      actionHref: '/admin/approvals',
      metadata: { requestId: created.id },
    });

    return NextResponse.json({ request: created }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
