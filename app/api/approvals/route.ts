import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, logUnauthorizedAccess, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import {
  createNotification,
  recordMembershipTransition,
} from '@/lib/notifications/server-notifications';

const decisionSchema = z.object({
  action: z.enum([
    'approve_leave',
    'reject_leave',
    'approve_extension',
    'reject_extension',
    'confirm_return',
    'approve_resignation',
    'reject_resignation',
    'approve_rejoining',
    'reject_rejoining',
    'approve_renewal',
    'reject_renewal',
  ]),
  requestId: z.string().uuid().optional(),
  userId: z.string().optional(),
  decisionNote: z.string().max(2000).optional().default(''),
  assignedDepartmentId: z.string().uuid().optional(),
  assignedTier: z.string().max(60).optional().default('Standard Member'),
  assignedRoleIds: z.array(z.string().uuid()).optional().default([]),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const canView =
      ctx.role === 'super_admin' ||
      ctx.hasPermission('approvals.view') ||
      ctx.hasPermission('approvals.approve') ||
      ctx.hasPermission('approvals.reject');

    if (!canView) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/approvals (GET)',
        reason: 'Missing approvals.view permission',
      });
      return NextResponse.json({ error: 'Approval center access denied.' }, { status: 403 });
    }

    const supabase = getSupabaseAdminClient();

    const [
      appsRes,
      requestsRes,
      onLeaveRes,
      pendingRenewalRes,
      paymentsRes,
      deptsRes,
      rolesRes,
      settingsRes,
      historyRes,
      profilesRes,
      membershipsRes,
    ] = await Promise.all([
      supabase
        .from('membership_applications')
        .select('*, department:departments(id, name, slug)')
        .in('status', ['submitted', 'under_review', 'approved', 'rejected'])
        .order('created_at', { ascending: false })
        .limit(100),
      supabase
        .from('membership_requests')
        .select('*, department:departments(id, name, slug)')
        .order('created_at', { ascending: false })
        .limit(150),
      supabase
        .from('memberships')
        .select('*')
        .eq('status', 'on_leave')
        .order('updated_at', { ascending: false }),
      supabase
        .from('memberships')
        .select('*')
        .eq('status', 'pending_renewal')
        .order('updated_at', { ascending: false }),
      supabase
        .from('payments')
        .select(
          '*, order:orders(id, order_number, buyer_name, buyer_email, total_amount, currency, quantity, event:events(title))'
        )
        .in('status', ['pending', 'verified', 'rejected'])
        .order('submitted_at', { ascending: false })
        .limit(100),
      supabase.from('departments').select('id, name, slug, status').eq('status', 'active').order('name'),
      supabase.from('roles').select('id, name, slug, status').eq('status', 'active').order('name'),
      supabase.from('platform_settings').select('value').eq('key', 'reminder_policy').maybeSingle(),
      supabase.from('membership_history').select('*').order('created_at', { ascending: false }).limit(80),
      supabase.from('profiles').select('id, full_name, email, organization_title'),
      supabase.from('memberships').select('user_id, member_code, status, tier'),
    ]);

    const profileMap = new Map(
      (profilesRes.data || []).map((p) => [p.id, p])
    );
    const membershipMap = new Map(
      (membershipsRes.data || []).map((m) => [m.user_id, m])
    );

    const policyVal = (settingsRes.data?.value as { pendingApprovalHours?: number } | undefined) || {};
    const pendingApprovalHours = Number(policyVal.pendingApprovalHours || 48);
    const cutoffMs = Date.now() - pendingApprovalHours * 60 * 60 * 1000;

    const applications = (appsRes.data || []).map((app) => ({
      ...app,
      isOverdue:
        ['submitted', 'under_review'].includes(app.status) &&
        new Date(app.submitted_at || app.created_at).getTime() < cutoffMs,
    }));

    const membershipRequests = (requestsRes.data || []).map((r) => ({
      ...r,
      profile: profileMap.get(r.user_id) || null,
      membership: membershipMap.get(r.user_id) || null,
      isOverdue:
        r.status === 'pending_review' && new Date(r.created_at).getTime() < cutoffMs,
    }));

    const onLeaveMembers = (onLeaveRes.data || []).map((m) => {
      const latestLeave = (requestsRes.data || []).find(
        (r) =>
          r.user_id === m.user_id &&
          ['temporary_leave', 'leave_extension'].includes(r.request_type) &&
          r.status === 'approved'
      );
      return {
        ...m,
        profile: profileMap.get(m.user_id) || null,
        expected_return_date: latestLeave?.expected_return_date || null,
        leave_start_date: latestLeave?.start_date || null,
        leave_reason: latestLeave?.reason || '',
      };
    });

    const pendingRenewals = (pendingRenewalRes.data || []).map((m) => ({
      ...m,
      profile: profileMap.get(m.user_id) || null,
      isOverdue: new Date(m.updated_at || m.created_at).getTime() < cutoffMs,
    }));

    const payments = (paymentsRes.data || []).map((p) => ({
      ...p,
      isOverdue:
        p.status === 'pending' && new Date(p.submitted_at).getTime() < cutoffMs,
    }));

    const history = (historyRes.data || []).map((h) => ({
      ...h,
      profile: profileMap.get(h.user_id) || null,
    }));

    return NextResponse.json({
      applications,
      membershipRequests,
      onLeaveMembers,
      pendingRenewals,
      payments,
      departments: deptsRes.data || [],
      customRoles: rolesRes.data || [],
      history,
      pendingApprovalHours,
      migrationPending: requestsRes.error?.code === '42P01',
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
    const parsed = decisionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid approval decision payload.' }, { status: 400 });
    }

    const isRejectAction = parsed.data.action.startsWith('reject_');
    const canApproveOrReject =
      ctx.role === 'super_admin' ||
      (isRejectAction
        ? ctx.hasPermission('approvals.reject') || ctx.hasPermission('approvals.approve')
        : ctx.hasPermission('approvals.approve'));

    if (!canApproveOrReject) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/approvals (POST)',
        reason: `Missing ${isRejectAction ? 'approvals.reject' : 'approvals.approve'} permission`,
        metadata: { action: parsed.data.action },
      });
      return NextResponse.json(
        { error: 'Only Super Admin or explicitly authorized approvers can finalize lifecycle approvals.' },
        { status: 403 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const {
      action,
      requestId,
      userId,
      decisionNote,
      assignedDepartmentId,
      assignedTier,
      assignedRoleIds,
    } = parsed.data;
    const now = new Date().toISOString();

    if (action === 'confirm_return') {
      if (!userId) {
        return NextResponse.json({ error: 'Member user ID is required to confirm return.' }, { status: 400 });
      }
      const { data: mem } = await supabase
        .from('memberships')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();
      if (!mem || mem.status !== 'on_leave') {
        return NextResponse.json({ error: 'Member is not currently on leave.' }, { status: 400 });
      }

      await supabase.from('memberships').update({ status: 'active' }).eq('id', mem.id);

      const { data: latestLeave } = await supabase
        .from('membership_requests')
        .select('id')
        .eq('user_id', userId)
        .eq('request_type', 'temporary_leave')
        .eq('status', 'approved')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (latestLeave) {
        await supabase
          .from('membership_requests')
          .update({
            return_confirmed_at: now,
            return_confirmed_by: ctx.firebaseUser.uid,
          })
          .eq('id', latestLeave.id);
      }

      await recordMembershipTransition(supabase, {
        userId,
        membershipId: mem.id,
        previousStatus: 'on_leave',
        newStatus: 'active',
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        reason: 'Super Admin confirmed return from temporary leave',
        adminNote: decisionNote,
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'leave_return_confirmed',
        entityType: 'memberships',
        entityId: mem.id,
        metadata: { userId, decisionNote },
      });

      await createNotification(supabase, {
        userId,
        category: 'leave',
        title: 'Welcome Back — Active Membership Restored',
        body: `Your return from leave (${mem.member_code}) has been confirmed by administration.`,
        actionHref: '/dashboard/membership',
      });

      return NextResponse.json({ status: 'active', memberCode: mem.member_code });
    }

    if (action === 'approve_renewal' || action === 'reject_renewal') {
      if (!userId) {
        return NextResponse.json({ error: 'Member user ID is required to process renewal.' }, { status: 400 });
      }
      const { data: mem } = await supabase
        .from('memberships')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();

      if (!mem || mem.status !== 'pending_renewal') {
        return NextResponse.json({ error: 'Member does not have a pending renewal request.' }, { status: 400 });
      }

      if (action === 'approve_renewal') {
        const baseDate =
          mem.expires_at && new Date(mem.expires_at).getTime() > Date.now()
            ? new Date(mem.expires_at)
            : new Date();
        baseDate.setFullYear(baseDate.getFullYear() + 1);
        const nextExpiryIso = baseDate.toISOString();

        await supabase
          .from('memberships')
          .update({
            status: 'active',
            expires_at: nextExpiryIso,
            approved_by: ctx.firebaseUser.uid,
          })
          .eq('id', mem.id);

        await recordMembershipTransition(supabase, {
          userId,
          membershipId: mem.id,
          previousStatus: 'pending_renewal',
          newStatus: 'active',
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          reason: 'Membership renewal approved (+1 year)',
          adminNote: decisionNote,
        });

        await writeAuditLog({
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          action: 'membership_renewal_approved',
          entityType: 'memberships',
          entityId: mem.id,
          metadata: { userId, memberCode: mem.member_code, expiresAt: nextExpiryIso, decisionNote },
        });

        await createNotification(supabase, {
          userId,
          category: 'membership',
          title: 'Membership Renewal Approved',
          body: `Your ORIVA membership (${mem.member_code}) has been renewed to Active standing through ${baseDate.toLocaleDateString()}.`,
          actionHref: '/dashboard/membership',
        });

        return NextResponse.json({ status: 'active', memberCode: mem.member_code, expiresAt: nextExpiryIso });
      }

      const wasExpired = Boolean(mem.expires_at && new Date(mem.expires_at).getTime() < Date.now());
      const revertedStatus = wasExpired ? 'expired' : 'active';

      await supabase.from('memberships').update({ status: revertedStatus }).eq('id', mem.id);

      await recordMembershipTransition(supabase, {
        userId,
        membershipId: mem.id,
        previousStatus: 'pending_renewal',
        newStatus: revertedStatus,
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        reason: 'Membership renewal request declined',
        adminNote: decisionNote,
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'membership_renewal_rejected',
        entityType: 'memberships',
        entityId: mem.id,
        metadata: { userId, memberCode: mem.member_code, revertedStatus, decisionNote },
      });

      await createNotification(supabase, {
        userId,
        category: 'membership',
        title: 'Membership Renewal Declined',
        body: decisionNote || `Your renewal request for ${mem.member_code} was declined.`,
        actionHref: '/dashboard/membership',
      });

      return NextResponse.json({ status: revertedStatus, memberCode: mem.member_code });
    }

    if (!requestId) {
      return NextResponse.json({ error: 'Request ID is required.' }, { status: 400 });
    }

    const { data: reqRow } = await supabase
      .from('membership_requests')
      .select('*')
      .eq('id', requestId)
      .maybeSingle();

    if (!reqRow) {
      return NextResponse.json({ error: 'Membership request not found.' }, { status: 404 });
    }
    if (reqRow.status !== 'pending_review') {
      return NextResponse.json({ error: 'This request has already been processed.' }, { status: 409 });
    }

    const { data: mem } = await supabase
      .from('memberships')
      .select('*')
      .eq('user_id', reqRow.user_id)
      .maybeSingle();

    if (!mem) {
      return NextResponse.json({ error: 'Associated membership record not found.' }, { status: 404 });
    }

    if (action === 'approve_leave') {
      await supabase
        .from('membership_requests')
        .update({
          status: 'approved',
          reviewed_by: ctx.firebaseUser.uid,
          reviewed_at: now,
          decision_note: decisionNote,
        })
        .eq('id', requestId);

      const prevStatus = mem.status;
      await supabase.from('memberships').update({ status: 'on_leave' }).eq('id', mem.id);

      await recordMembershipTransition(supabase, {
        userId: reqRow.user_id,
        membershipId: mem.id,
        previousStatus: prevStatus,
        newStatus: 'on_leave',
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        reason: reqRow.reason,
        adminNote: decisionNote,
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'temporary_leave_approved',
        entityType: 'membership_requests',
        entityId: requestId,
        metadata: { userId: reqRow.user_id, memberCode: mem.member_code, decisionNote },
      });

      await createNotification(supabase, {
        userId: reqRow.user_id,
        category: 'leave',
        title: 'Temporary Leave Approved',
        body: `Your temporary leave (${reqRow.start_date} to ${reqRow.expected_return_date}) was approved. Your Digital ORIVA ID remains preserved; an administrator must confirm your return when ready.`,
        actionHref: '/dashboard/membership',
      });

      return NextResponse.json({ status: 'approved', membershipStatus: 'on_leave' });
    }

    if (action === 'reject_leave' || action === 'reject_extension') {
      await supabase
        .from('membership_requests')
        .update({
          status: 'rejected',
          reviewed_by: ctx.firebaseUser.uid,
          reviewed_at: now,
          decision_note: decisionNote,
        })
        .eq('id', requestId);

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: action === 'reject_leave' ? 'temporary_leave_rejected' : 'leave_extension_rejected',
        entityType: 'membership_requests',
        entityId: requestId,
        metadata: { userId: reqRow.user_id, decisionNote },
      });

      await createNotification(supabase, {
        userId: reqRow.user_id,
        category: 'leave',
        title: action === 'reject_leave' ? 'Temporary Leave Declined' : 'Leave Extension Declined',
        body: decisionNote || 'Your leave request was not approved.',
        actionHref: '/dashboard/membership',
      });

      return NextResponse.json({ status: 'rejected' });
    }

    if (action === 'approve_extension') {
      await supabase
        .from('membership_requests')
        .update({
          status: 'approved',
          reviewed_by: ctx.firebaseUser.uid,
          reviewed_at: now,
          decision_note: decisionNote,
        })
        .eq('id', requestId);

      if (reqRow.parent_request_id && reqRow.expected_return_date) {
        await supabase
          .from('membership_requests')
          .update({ expected_return_date: reqRow.expected_return_date })
          .eq('id', reqRow.parent_request_id);
      }

      await recordMembershipTransition(supabase, {
        userId: reqRow.user_id,
        membershipId: mem.id,
        previousStatus: 'on_leave',
        newStatus: 'on_leave',
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        reason: `Leave extended to ${reqRow.expected_return_date}`,
        adminNote: decisionNote,
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'leave_extension_approved',
        entityType: 'membership_requests',
        entityId: requestId,
        metadata: { userId: reqRow.user_id, expectedReturnDate: reqRow.expected_return_date },
      });

      await createNotification(supabase, {
        userId: reqRow.user_id,
        category: 'leave',
        title: 'Leave Extension Approved',
        body: `Your temporary leave has been extended until ${reqRow.expected_return_date}.`,
        actionHref: '/dashboard/membership',
      });

      return NextResponse.json({ status: 'approved', expectedReturnDate: reqRow.expected_return_date });
    }

    if (action === 'approve_resignation') {
      await supabase
        .from('membership_requests')
        .update({
          status: 'approved',
          reviewed_by: ctx.firebaseUser.uid,
          reviewed_at: now,
          decision_note: decisionNote,
        })
        .eq('id', requestId);

      const prevStatus = mem.status;
      await supabase
        .from('memberships')
        .update({ status: 'former_member' })
        .eq('id', mem.id);

      // Revoke active operational roles/permissions while preserving Digital ORIVA ID & historical records
      const { data: roleRow } = await supabase
        .from('user_roles')
        .select('role')
        .eq('user_id', reqRow.user_id)
        .maybeSingle();

      if (roleRow && roleRow.role !== 'super_admin') {
        await supabase
          .from('user_roles')
          .update({ role: 'applicant', granted_permissions: [] })
          .eq('user_id', reqRow.user_id);
      }
      await supabase.from('user_role_assignments').delete().eq('user_id', reqRow.user_id);

      await recordMembershipTransition(supabase, {
        userId: reqRow.user_id,
        membershipId: mem.id,
        previousStatus: prevStatus,
        newStatus: 'former_member',
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        reason: reqRow.reason,
        adminNote: decisionNote,
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'resignation_approved',
        entityType: 'membership_requests',
        entityId: requestId,
        metadata: { userId: reqRow.user_id, memberCode: mem.member_code, decisionNote },
      });

      await createNotification(supabase, {
        userId: reqRow.user_id,
        category: 'membership',
        title: 'Resignation Approved — Former Member Status',
        body: `Your resignation has been processed. Your Digital ORIVA ID (${mem.member_code}) and organizational records remain preserved.`,
        actionHref: '/dashboard/membership',
      });

      return NextResponse.json({ status: 'approved', membershipStatus: 'former_member' });
    }

    if (action === 'reject_resignation') {
      await supabase
        .from('membership_requests')
        .update({
          status: 'rejected',
          reviewed_by: ctx.firebaseUser.uid,
          reviewed_at: now,
          decision_note: decisionNote,
        })
        .eq('id', requestId);

      await supabase.from('memberships').update({ status: 'active' }).eq('id', mem.id);

      await recordMembershipTransition(supabase, {
        userId: reqRow.user_id,
        membershipId: mem.id,
        previousStatus: mem.status,
        newStatus: 'active',
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        reason: 'Resignation request declined; membership kept active',
        adminNote: decisionNote,
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'resignation_rejected',
        entityType: 'membership_requests',
        entityId: requestId,
        metadata: { userId: reqRow.user_id, decisionNote },
      });

      await createNotification(supabase, {
        userId: reqRow.user_id,
        category: 'membership',
        title: 'Resignation Request Declined',
        body: decisionNote || 'Your resignation request was declined and your membership remains active.',
        actionHref: '/dashboard/membership',
      });

      return NextResponse.json({ status: 'rejected', membershipStatus: 'active' });
    }

    if (action === 'approve_rejoining') {
      const deptId = assignedDepartmentId || reqRow.requested_department_id;
      if (!deptId) {
        return NextResponse.json(
          { error: 'Assign an active department when approving a rejoining request.' },
          { status: 400 }
        );
      }

      await supabase
        .from('membership_requests')
        .update({
          status: 'approved',
          reviewed_by: ctx.firebaseUser.uid,
          reviewed_at: now,
          decision_note: decisionNote,
        })
        .eq('id', requestId);

      const prevStatus = mem.status;
      // Preserve exact original member_code — NEVER create a duplicate Digital ID
      await supabase
        .from('memberships')
        .update({
          status: 'active',
          tier: assignedTier || mem.tier || 'Standard Member',
          approved_by: ctx.firebaseUser.uid,
        })
        .eq('id', mem.id);

      const { data: roleRow } = await supabase
        .from('user_roles')
        .select('role')
        .eq('user_id', reqRow.user_id)
        .maybeSingle();

      if (!roleRow || ['public_visitor', 'applicant', 'guest_customer'].includes(roleRow.role)) {
        await supabase.from('user_roles').upsert(
          {
            user_id: reqRow.user_id,
            role: 'member',
            assigned_by: ctx.firebaseUser.uid,
          },
          { onConflict: 'user_id' }
        );
      }

      await supabase.from('department_members').upsert(
        {
          department_id: deptId,
          user_id: reqRow.user_id,
          role_title: 'Member',
        },
        { onConflict: 'department_id,user_id' }
      );

      if (assignedRoleIds.length > 0) {
        await supabase.from('user_role_assignments').upsert(
          assignedRoleIds.map((rid) => ({
            user_id: reqRow.user_id,
            role_id: rid,
            assigned_by: ctx.firebaseUser.uid,
          })),
          { onConflict: 'user_id,role_id' }
        );
      }

      await recordMembershipTransition(supabase, {
        userId: reqRow.user_id,
        membershipId: mem.id,
        previousStatus: prevStatus,
        newStatus: 'active',
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        reason: 'Former member rejoining approved (original Digital ID preserved)',
        adminNote: decisionNote,
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'rejoining_approved',
        entityType: 'membership_requests',
        entityId: requestId,
        metadata: {
          userId: reqRow.user_id,
          memberCode: mem.member_code,
          assignedDepartmentId: deptId,
          assignedRoleIds,
        },
      });

      await createNotification(supabase, {
        userId: reqRow.user_id,
        category: 'membership',
        title: 'Rejoining Approved — Welcome Back',
        body: `Your ORIVA membership (${mem.member_code}) has been reactivated with all prior records preserved.`,
        actionHref: '/dashboard/id-card',
      });

      return NextResponse.json({
        status: 'approved',
        membershipStatus: 'active',
        memberCode: mem.member_code,
      });
    }

    // reject_rejoining
    await supabase
      .from('membership_requests')
      .update({
        status: 'rejected',
        reviewed_by: ctx.firebaseUser.uid,
        reviewed_at: now,
        decision_note: decisionNote,
      })
      .eq('id', requestId);

    await supabase.from('memberships').update({ status: 'former_member' }).eq('id', mem.id);

    await recordMembershipTransition(supabase, {
      userId: reqRow.user_id,
      membershipId: mem.id,
      previousStatus: mem.status,
      newStatus: 'former_member',
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      reason: 'Rejoining request declined',
      adminNote: decisionNote,
    });

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'rejoining_rejected',
      entityType: 'membership_requests',
      entityId: requestId,
      metadata: { userId: reqRow.user_id, decisionNote },
    });

    await createNotification(supabase, {
      userId: reqRow.user_id,
      category: 'membership',
      title: 'Rejoining Request Update',
      body: decisionNote || 'Your rejoining request was declined at this time.',
      actionHref: '/dashboard/membership',
    });

    return NextResponse.json({ status: 'rejected', membershipStatus: 'former_member' });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
