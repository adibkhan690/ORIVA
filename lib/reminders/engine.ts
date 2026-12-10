import type { SupabaseClient } from '@supabase/supabase-js';
import { createNotification, notifySuperAdmins } from '@/lib/notifications/server-notifications';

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
  }
): Promise<boolean> {
  const { error } = await supabase.from('reminder_logs').insert({
    reminder_key: params.reminderKey,
    reminder_type: params.reminderType,
    target_user_id: params.targetUserId || null,
    entity_type: params.entityType,
    entity_id: params.entityId,
  });
  return !error;
}

export async function runAutomatedReminders(supabase: SupabaseClient) {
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
  const todayIso = now.toISOString().slice(0, 10);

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
      })
    ) {
      await notifySuperAdmins(supabase, {
        category: 'approval',
        title: 'Overdue Membership Application',
        body: `Application from ${app.full_name} has been waiting over ${policy.pendingApprovalHours} hours.`,
        actionHref: '/admin/approvals',
      });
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
      })
    ) {
      await notifySuperAdmins(supabase, {
        category: 'approval',
        title: 'Overdue Membership Service Request',
        body: `A ${reqItem.request_type.replace(/_/g, ' ')} request has exceeded ${policy.pendingApprovalHours}h SLA.`,
        actionHref: '/admin/approvals',
      });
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
          })
        ) {
          await notifySuperAdmins(supabase, {
            category: 'leave',
            title: 'Member Leave Return Date Reached',
            body: `A member on leave reached expected return date (${leave.expected_return_date}). Super Admin confirmation is required to reactivate.`,
            actionHref: '/admin/approvals',
          });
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
          })
        ) {
          await createNotification(supabase, {
            userId: leave.user_id,
            category: 'leave',
            title: 'Upcoming Return From Leave',
            body: `Your temporary leave is scheduled to end on ${leave.expected_return_date}. If you need additional time, request a Leave Extension.`,
            actionHref: '/dashboard/membership',
          });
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
    .select('id, title, due_date, assigned_to')
    .neq('status', 'completed')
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
          })
        ) {
          await createNotification(supabase, {
            userId: uid,
            category: 'task',
            title: isPast ? `Overdue Task: ${t.title}` : `Task Deadline Approaching: ${t.title}`,
            body: `Due ${new Date(t.due_date).toLocaleString()}.`,
            actionHref: '/dashboard/tasks',
          });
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
    .gte('start_at', now.toISOString())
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
          })
        ) {
          await createNotification(supabase, {
            userId: uid,
            category: 'event',
            title: `Upcoming Event: ${ev.title}`,
            body: `Starts ${new Date(ev.start_at).toLocaleString()} at ${ev.venue_name || 'ORIVA Venue'}.`,
            actionHref: '/dashboard/tickets',
          });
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
          })
        ) {
          await createNotification(supabase, {
            userId: uid,
            category: 'policy',
            title: `Policy Acknowledgement Due: ${doc.title} (v${ver})`,
            body: `Please review and acknowledge v${ver} (due ${new Date(doc.acknowledgement_deadline).toLocaleDateString()}).`,
            actionHref: '/dashboard/knowledge',
          });
          dispatchedCount += 1;
        }
      }
    }
  }

  return {
    dispatchedCount,
    scannedAt: now.toISOString(),
    policy,
  };
}
