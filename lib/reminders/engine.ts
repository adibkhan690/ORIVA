import type { SupabaseClient } from '@supabase/supabase-js';
import { writeAuditLog } from '@/lib/auth/server-auth';
import {
  createNotification,
  notifySuperAdmins,
  recordMembershipTransition,
} from '@/lib/notifications/server-notifications';
import { executeDueDeletions } from '@/lib/retention/deletion-lifecycle';
import {
  expireEndedEventGuestCustomers,
  recordTaskCreditEntry,
  syncCircularSchedules,
} from '@/lib/workflows/circulars-credits';
import { retireExpiredHoldIds } from '@/lib/workflows/membership-lifecycle';

export interface ReminderPolicyConfig {
  pendingApprovalHours: number;
  leaveReturnDaysBefore: number;
  taskDeadlineHoursBefore: number;
  upcomingEventHoursBefore: number;
  policyAckDaysBefore: number;
}

const DEFAULT_POLICY: ReminderPolicyConfig = {
  pendingApprovalHours: 48,
  leaveReturnDaysBefore: 3,
  taskDeadlineHoursBefore: 24,
  upcomingEventHoursBefore: 24,
  policyAckDaysBefore: 2,
};

async function claimReminderKey(
  supabase: SupabaseClient,
  params: {
    reminderKey: string;
    reminderType: string;
    targetUserId?: string | null;
    entityType: string;
    entityId: string;
    dryRun?: boolean;
  }
): Promise<boolean> {
  if (params.dryRun) {
    const { data } = await supabase
      .from('reminder_logs')
      .select('id')
      .eq('reminder_key', params.reminderKey)
      .maybeSingle();
    return !data;
  }
  const { error } = await supabase.from('reminder_logs').insert({
    reminder_key: params.reminderKey,
    reminder_type: params.reminderType,
    target_user_id: params.targetUserId || null,
    entity_type: params.entityType,
    entity_id: params.entityId,
  });
  return !error;
}

export async function evaluateOverdueTaskCredits(
  supabase: SupabaseClient,
  options: { dryRun?: boolean; now?: Date; actorEmail?: string } = {}
): Promise<{ evaluated: number; deducted: number }> {
  const dryRun = Boolean(options.dryRun);
  const now = options.now || new Date();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const actorEmail = options.actorEmail || 'cron@oriva.system';

  const { data: openTasks, error: tasksErr } = await supabase
    .from('tasks')
    .select('id, title, status, due_date, grace_period_hours, assigned_to')
    .not('status', 'in', '("completed","cancelled")')
    .not('due_date', 'is', null);

  if (tasksErr || !openTasks || openTasks.length === 0) {
    return { evaluated: 0, deducted: 0 };
  }

  const taskIds = openTasks.map((t) => t.id);
  const [{ data: assignRows }, { data: submissionRows }, { data: membershipRows }, { data: deductionRows }] =
    await Promise.all([
      supabase.from('task_assignments').select('task_id, user_id').in('task_id', taskIds),
      supabase.from('task_submissions').select('*').in('task_id', taskIds),
      supabase.from('memberships').select('user_id, status'),
      supabase
        .from('task_credit_ledger')
        .select('task_id, user_id')
        .in('task_id', taskIds)
        .eq('entry_type', 'deducted'),
    ]);

  const membershipStatusByUser = new Map<string, string>();
  for (const m of membershipRows || []) {
    membershipStatusByUser.set(m.user_id, m.status);
  }

  const deductedPairs = new Set<string>();
  for (const d of deductionRows || []) {
    if (d.task_id && d.user_id) {
      deductedPairs.add(`${d.task_id}:${d.user_id}`);
    }
  }

  const subByPair = new Map<
    string,
    {
      id?: string;
      submission_state?: string;
      is_excused?: boolean;
      extended_until?: string | null;
    }
  >();
  for (const s of submissionRows || []) {
    subByPair.set(`${s.task_id}:${s.user_id}`, s);
  }

  let evaluated = 0;
  let deducted = 0;

  for (const task of openTasks) {
    if (!task.due_date || task.status === 'completed' || task.status === 'cancelled') continue;
    const dueMs = new Date(task.due_date).getTime();
    if (Number.isNaN(dueMs)) continue;

    const graceHours = typeof task.grace_period_hours === 'number' ? task.grace_period_hours : 24;
    const graceMs = Math.max(0, graceHours) * 60 * 60 * 1000;

    const assignees = new Set<string>();
    if (task.assigned_to) assignees.add(task.assigned_to);
    for (const a of assignRows || []) {
      if (a.task_id === task.id) assignees.add(a.user_id);
    }

    for (const uid of assignees) {
      evaluated += 1;

      const memStatus = membershipStatusByUser.get(uid);
      if (memStatus === 'on_leave') continue;
      if (deductedPairs.has(`${task.id}:${uid}`)) continue;

      const sub = subByPair.get(`${task.id}:${uid}`);
      if (sub) {
        if (sub.is_excused) continue;
        if (['submitted', 'under_review', 'approved', 'excused'].includes(sub.submission_state || '')) continue;
      }

      const baseDeadlineMs = sub?.extended_until ? new Date(sub.extended_until).getTime() : dueMs;
      const effectiveCutoffMs = (Number.isNaN(baseDeadlineMs) ? dueMs : baseDeadlineMs) + graceMs;
      if (nowMs <= effectiveCutoffMs) continue;

      if (dryRun) {
        deducted += 1;
        continue;
      }

      let submissionId = sub?.id || null;
      if (submissionId) {
        await supabase
          .from('task_submissions')
          .update({
            submission_state: 'overdue',
            updated_at: nowIso,
          })
          .eq('id', submissionId);
      } else {
        const { data: upserted } = await supabase
          .from('task_submissions')
          .upsert(
            {
              task_id: task.id,
              user_id: uid,
              submission_state: 'overdue',
              updated_at: nowIso,
            },
            { onConflict: 'task_id,user_id' }
          )
          .select('id')
          .maybeSingle();
        submissionId = upserted?.id || null;
      }

      const ledgerRes = await recordTaskCreditEntry(supabase, {
        userId: uid,
        taskId: task.id,
        submissionId,
        entryType: 'deducted',
        delta: -1,
        reason: `Automatic -1 deduction for missing task "${task.title}" beyond ${graceHours}h grace period`,
        actorUserId: null,
        actorEmail,
        idempotencyKey: `overdue:${task.id}:${uid}`,
      });

      if (ledgerRes.inserted) {
        deducted += 1;
        await createNotification(supabase, {
          userId: uid,
          category: 'task',
          title: `Overdue Task Credit Deduction: ${task.title}`,
          body: '1 task credit was deducted because no proof was submitted within the deadline and grace period. HR Head or Super Admin may excuse or reverse if warranted.',
          actionHref: '/dashboard/tasks',
        });

        await writeAuditLog({
          actorUserId: null,
          actorEmail,
          action: 'task_overdue_credit_deducted',
          entityType: 'task_credit_ledger',
          entityId: task.id,
          metadata: { user_id: uid, delta: -1, grace_period_hours: graceHours },
        });
      }
    }
  }

  return { evaluated, deducted };
}

async function expireOverdueRoleAssignments(
  supabase: SupabaseClient,
  options: { dryRun: boolean; nowIso: string }
): Promise<{ scannedCount: number; expiredCount: number }> {
  const { data: overdue, error } = await supabase
    .from('user_role_assignments')
    .select('id, user_id, role_id, expires_at')
    .eq('status', 'active')
    .not('expires_at', 'is', null)
    .lte('expires_at', options.nowIso);

  if (error || !overdue) {
    return { scannedCount: 0, expiredCount: 0 };
  }
  if (options.dryRun || overdue.length === 0) {
    return { scannedCount: overdue.length, expiredCount: options.dryRun ? overdue.length : 0 };
  }

  const ids = overdue.map((r) => r.id);
  await supabase.from('user_role_assignments').update({ status: 'expired' }).in('id', ids);

  await writeAuditLog({
    actorUserId: null,
    actorEmail: 'cron@oriva.system',
    action: 'role_assignments_auto_expired',
    entityType: 'user_role_assignments',
    entityId: 'batch',
    logCategory: 'security',
    metadata: { expiredCount: ids.length, ids },
  });

  return { scannedCount: overdue.length, expiredCount: ids.length };
}

async function liftExpiredTemporaryRestrictions(
  supabase: SupabaseClient,
  options: { dryRun: boolean; nowIso: string }
): Promise<{ scannedCount: number; liftedCount: number }> {
  const { data: expiredProfiles, error } = await supabase
    .from('profiles')
    .select('id, email, email_verified, prior_membership_status')
    .eq('restriction_status', 'temporarily_restricted')
    .not('restriction_expires_at', 'is', null)
    .lte('restriction_expires_at', options.nowIso);

  if (error || !expiredProfiles) {
    return { scannedCount: 0, liftedCount: 0 };
  }

  let liftedCount = 0;
  for (const prof of expiredProfiles) {
    if (options.dryRun) {
      liftedCount += 1;
      continue;
    }

    await supabase
      .from('profiles')
      .update({
        restriction_status: 'normal',
        restriction_reason: '',
        restriction_expires_at: null,
        account_status: prof.email_verified ? 'active' : 'pending_verification',
        prior_membership_status: '',
      })
      .eq('id', prof.id);

    const { data: mem } = await supabase
      .from('memberships')
      .select('id, status')
      .eq('user_id', prof.id)
      .maybeSingle();

    if (mem && mem.status === 'suspended') {
      const prior = prof.prior_membership_status || 'active';
      const restoredStatus = ['active', 'on_leave', 'resignation_pending', 'pending_renewal'].includes(prior)
        ? prior
        : 'active';
      const restoredDid = restoredStatus === 'on_leave' ? 'on_leave' : 'active';
      await supabase
        .from('memberships')
        .update({ status: restoredStatus, digital_id_status: restoredDid })
        .eq('id', mem.id);

      await recordMembershipTransition(supabase, {
        userId: prof.id,
        membershipId: mem.id,
        previousStatus: 'suspended',
        newStatus: restoredStatus,
        actorUserId: null,
        actorEmail: 'cron@oriva.system',
        reason: 'Temporary account restriction expired automatically; valid membership standing restored.',
      });
    }

    await writeAuditLog({
      actorUserId: null,
      actorEmail: 'cron@oriva.system',
      action: 'temporary_restriction_expired',
      entityType: 'profiles',
      entityId: prof.id,
      logCategory: 'security',
      metadata: { email: prof.email },
    });
    liftedCount += 1;
  }

  return { scannedCount: expiredProfiles.length, liftedCount };
}

export async function runAutomatedReminders(
  supabase: SupabaseClient,
  options: {
    dryRun?: boolean;
    triggeredBy?: string;
    actorEmail?: string;
  } = {}
) {
  const dryRun = Boolean(options.dryRun);
  const triggeredBy = options.triggeredBy || 'cron';
  const actorEmail = options.actorEmail || 'cron@oriva.system';
  let dispatchedCount = 0;

  const { data: settingRow } = await supabase
    .from('platform_settings')
    .select('value')
    .eq('key', 'reminder_policy')
    .maybeSingle();

  const policy: ReminderPolicyConfig = {
    ...DEFAULT_POLICY,
    ...((settingRow?.value as Partial<ReminderPolicyConfig> | undefined) || {}),
  };

  const now = new Date();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const todayIso = nowIso.slice(0, 10);

  // Lifecycle & governance passes (before dispatching reminder notifications)
  const [
    holdRetirements,
    expiredRoleAssignments,
    liftedRestrictions,
    retentionExecution,
    circularSync,
    overdueTaskCredits,
    guestReversions,
  ] = await Promise.all([
    retireExpiredHoldIds(supabase, { dryRun, now }),
    expireOverdueRoleAssignments(supabase, { dryRun, nowIso }),
    liftExpiredTemporaryRestrictions(supabase, { dryRun, nowIso }),
    executeDueDeletions(supabase, { dryRun, actorEmail, now }),
    dryRun ? Promise.resolve({ opened: 0, closed: 0 }) : syncCircularSchedules(supabase),
    evaluateOverdueTaskCredits(supabase, { dryRun, now, actorEmail }),
    dryRun ? Promise.resolve({ evaluated: 0, reverted: 0 }) : expireEndedEventGuestCustomers(supabase),
  ]);

  // 1. Overdue pending applications & membership requests -> escalate to Super Admins
  const approvalCutoff = new Date(
    nowMs - policy.pendingApprovalHours * 60 * 60 * 1000
  ).toISOString();

  const [{ data: overdueApps }, { data: overdueReqs }] = await Promise.all([
    supabase
      .from('membership_applications')
      .select('id, full_name, submitted_at, created_at')
      .in('status', ['submitted', 'under_review'])
      .lt('created_at', approvalCutoff),
    supabase
      .from('membership_requests')
      .select('id, request_type, user_id, created_at')
      .eq('status', 'pending_review')
      .lt('created_at', approvalCutoff),
  ]);

  for (const app of overdueApps || []) {
    const key = `overdue_app:${app.id}:${todayIso}`;
    if (
      await claimReminderKey(supabase, {
        reminderKey: key,
        reminderType: 'overdue_approval',
        entityType: 'membership_applications',
        entityId: app.id,
        dryRun,
      })
    ) {
      if (!dryRun) {
        await notifySuperAdmins(supabase, {
          category: 'approval',
          title: 'Overdue Membership Application',
          body: `Application from ${app.full_name} has been waiting over ${policy.pendingApprovalHours} hours.`,
          actionHref: '/admin/approvals',
        });
      }
      dispatchedCount += 1;
    }
  }

  for (const reqItem of overdueReqs || []) {
    const key = `overdue_req:${reqItem.id}:${todayIso}`;
    if (
      await claimReminderKey(supabase, {
        reminderKey: key,
        reminderType: 'overdue_approval',
        entityType: 'membership_requests',
        entityId: reqItem.id,
        dryRun,
      })
    ) {
      if (!dryRun) {
        await notifySuperAdmins(supabase, {
          category: 'approval',
          title: 'Overdue Membership Service Request',
          body: `A ${reqItem.request_type.replace(/_/g, ' ')} request has exceeded ${policy.pendingApprovalHours}h SLA.`,
          actionHref: '/admin/approvals',
        });
      }
      dispatchedCount += 1;
    }
  }

  // 2. Approved temporary leaves nearing return date (notify member) OR on/past return date (notify Super Admin to confirm return)
  const { data: onLeaveMembers } = await supabase
    .from('memberships')
    .select('user_id, member_code')
    .eq('status', 'on_leave');

  const onLeaveUserIds = (onLeaveMembers || []).map((m) => m.user_id);
  if (onLeaveUserIds.length > 0) {
    const { data: approvedLeaves } = await supabase
      .from('membership_requests')
      .select('id, user_id, expected_return_date, return_confirmed_at')
      .eq('request_type', 'temporary_leave')
      .eq('status', 'approved')
      .in('user_id', onLeaveUserIds)
      .order('created_at', { ascending: false });

    const handledUser = new Set<string>();
    const soonWindow = new Date(
      nowMs + policy.leaveReturnDaysBefore * 24 * 60 * 60 * 1000
    )
      .toISOString()
      .slice(0, 10);

    for (const leave of approvedLeaves || []) {
      if (handledUser.has(leave.user_id) || !leave.expected_return_date) continue;
      handledUser.add(leave.user_id);

      if (leave.expected_return_date <= todayIso && !leave.return_confirmed_at) {
        const key = `leave_return_admin:${leave.id}:${todayIso}`;
        if (
          await claimReminderKey(supabase, {
            reminderKey: key,
            reminderType: 'leave_return_confirmation',
            entityType: 'membership_requests',
            entityId: leave.id,
            dryRun,
          })
        ) {
          if (!dryRun) {
            await notifySuperAdmins(supabase, {
              category: 'leave',
              title: 'Member Leave Return Date Reached',
              body: `A member on leave reached expected return date (${leave.expected_return_date}). Super Admin confirmation is required to reactivate.`,
              actionHref: '/admin/approvals',
            });
          }
          dispatchedCount += 1;
        }
      } else if (leave.expected_return_date <= soonWindow && leave.expected_return_date > todayIso) {
        const key = `leave_return_member:${leave.id}`;
        if (
          await claimReminderKey(supabase, {
            reminderKey: key,
            reminderType: 'leave_return_upcoming',
            targetUserId: leave.user_id,
            entityType: 'membership_requests',
            entityId: leave.id,
            dryRun,
          })
        ) {
          if (!dryRun) {
            await createNotification(supabase, {
              userId: leave.user_id,
              category: 'leave',
              title: 'Upcoming Return From Leave',
              body: `Your temporary leave is scheduled to end on ${leave.expected_return_date}. If you need additional time, request a Leave Extension.`,
              actionHref: '/dashboard/membership',
            });
          }
          dispatchedCount += 1;
        }
      }
    }
  }

  // 3. Task deadlines approaching or overdue
  const taskWindow = new Date(
    nowMs + policy.taskDeadlineHoursBefore * 60 * 60 * 1000
  ).toISOString();

  const { data: dueTasks } = await supabase
    .from('tasks')
    .select('id, title, due_date, assigned_to, status')
    .not('status', 'in', '("completed","cancelled")')
    .not('due_date', 'is', null)
    .lte('due_date', taskWindow);

  if (dueTasks && dueTasks.length > 0) {
    const taskIds = dueTasks.map((t) => t.id);
    const { data: assignRows } = await supabase
      .from('task_assignments')
      .select('task_id, user_id')
      .in('task_id', taskIds);

    for (const t of dueTasks) {
      const recipients = new Set<string>();
      if (t.assigned_to) recipients.add(t.assigned_to);
      for (const a of assignRows || []) {
        if (a.task_id === t.id) recipients.add(a.user_id);
      }
      const isPast = new Date(t.due_date).getTime() < nowMs;
      for (const uid of recipients) {
        const key = `task_due:${t.id}:${uid}:${isPast ? 'overdue' : 'soon'}:${todayIso}`;
        if (
          await claimReminderKey(supabase, {
            reminderKey: key,
            reminderType: isPast ? 'task_overdue' : 'task_deadline_soon',
            targetUserId: uid,
            entityType: 'tasks',
            entityId: t.id,
            dryRun,
          })
        ) {
          if (!dryRun) {
            await createNotification(supabase, {
              userId: uid,
              category: 'task',
              title: isPast ? `Overdue Task: ${t.title}` : `Task Deadline Approaching: ${t.title}`,
              body: `Due ${new Date(t.due_date).toLocaleString()}.`,
              actionHref: '/dashboard/tasks',
            });
          }
          dispatchedCount += 1;
        }
      }
    }
  }

  // 4. Upcoming published events within window -> notify registered ticket holders
  const eventWindow = new Date(
    nowMs + policy.upcomingEventHoursBefore * 60 * 60 * 1000
  ).toISOString();

  const { data: upcomingEvents } = await supabase
    .from('events')
    .select('id, title, start_at, venue_name')
    .eq('is_published', true)
    .gte('start_at', nowIso)
    .lte('start_at', eventWindow);

  if (upcomingEvents && upcomingEvents.length > 0) {
    const eventIds = upcomingEvents.map((e) => e.id);
    const { data: ticketHolders } = await supabase
      .from('tickets')
      .select('event_id, holder_user_id')
      .eq('status', 'valid')
      .in('event_id', eventIds)
      .not('holder_user_id', 'is', null);

    for (const ev of upcomingEvents) {
      const holderIds = Array.from(
        new Set(
          (ticketHolders || [])
            .filter((t) => t.event_id === ev.id && t.holder_user_id)
            .map((t) => t.holder_user_id as string)
        )
      );
      for (const uid of holderIds) {
        const key = `event_soon:${ev.id}:${uid}`;
        if (
          await claimReminderKey(supabase, {
            reminderKey: key,
            reminderType: 'upcoming_event',
            targetUserId: uid,
            entityType: 'events',
            entityId: ev.id,
            dryRun,
          })
        ) {
          if (!dryRun) {
            await createNotification(supabase, {
              userId: uid,
              category: 'event',
              title: `Upcoming Event: ${ev.title}`,
              body: `Starts ${new Date(ev.start_at).toLocaleString()} at ${ev.venue_name || 'ORIVA Venue'}.`,
              actionHref: '/dashboard/tickets',
            });
          }
          dispatchedCount += 1;
        }
      }
    }
  }

  // 5. Required policy acknowledgements nearing deadline
  const ackWindow = new Date(
    nowMs + policy.policyAckDaysBefore * 24 * 60 * 60 * 1000
  ).toISOString();

  const { data: requiredDocs } = await supabase
    .from('documents')
    .select('id, title, version_number, acknowledgement_deadline, visibility, department_id')
    .eq('requires_acknowledgement', true)
    .not('acknowledgement_deadline', 'is', null)
    .lte('acknowledgement_deadline', ackWindow);

  if (requiredDocs && requiredDocs.length > 0) {
    const [{ data: activeMems }, { data: allAcks }] = await Promise.all([
      supabase.from('memberships').select('user_id').eq('status', 'active'),
      supabase.from('document_acknowledgements').select('document_id, document_version, user_id'),
    ]);
    const activeIds = (activeMems || []).map((m) => m.user_id);

    for (const doc of requiredDocs) {
      const ver = Number(doc.version_number || 1);
      const ackedSet = new Set(
        (allAcks || [])
          .filter((a) => a.document_id === doc.id && a.document_version === ver)
          .map((a) => a.user_id)
      );
      for (const uid of activeIds) {
        if (ackedSet.has(uid)) continue;
        const key = `policy_ack:${doc.id}:v${ver}:${uid}:${todayIso}`;
        if (
          await claimReminderKey(supabase, {
            reminderKey: key,
            reminderType: 'policy_acknowledgement',
            targetUserId: uid,
            entityType: 'documents',
            entityId: doc.id,
            dryRun,
          })
        ) {
          if (!dryRun) {
            await createNotification(supabase, {
              userId: uid,
              category: 'policy',
              title: `Policy Acknowledgement Due: ${doc.title} (v${ver})`,
              body: `Please review and acknowledge v${ver} (due ${new Date(doc.acknowledgement_deadline).toLocaleDateString()}).`,
              actionHref: '/dashboard/knowledge',
            });
          }
          dispatchedCount += 1;
        }
      }
    }
  }

  const summary = {
    dryRun,
    dispatchedCount: dryRun ? 0 : dispatchedCount,
    wouldDispatchCount: dispatchedCount,
    holdRetirements,
    expiredRoleAssignments,
    liftedRestrictions,
    retentionExecution,
    circularSync,
    overdueTaskCredits,
    guestReversions,
    scannedAt: nowIso,
    policy,
  };

  await supabase
    .from('automation_job_runs')
    .insert({
      job_name: 'oriva_daily_automation',
      triggered_by: triggeredBy,
      actor_email: actorEmail,
      dry_run: dryRun,
      status: 'success',
      attempt_count: 1,
      summary,
      started_at: nowIso,
      completed_at: new Date().toISOString(),
    })
    .then(() => undefined);

  return summary;
}
