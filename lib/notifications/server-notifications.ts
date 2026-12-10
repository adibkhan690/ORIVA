import type { SupabaseClient } from '@supabase/supabase-js';
import type { NotificationCategory } from '@/lib/types';

export async function createNotification(
  supabase: SupabaseClient,
  params: {
    userId: string;
    category: NotificationCategory;
    title: string;
    body: string;
    actionHref?: string;
    metadata?: Record<string, unknown>;
  }
) {
  try {
    await supabase.from('notifications').insert({
      user_id: params.userId,
      category: params.category,
      title: params.title,
      body: params.body,
      action_href: params.actionHref || '/dashboard',
      metadata: params.metadata || {},
    });
  } catch (err) {
    console.error('Notification insert failed:', err);
  }
}

export async function createNotificationsBulk(
  supabase: SupabaseClient,
  items: {
    userId: string;
    category: NotificationCategory;
    title: string;
    body: string;
    actionHref?: string;
    metadata?: Record<string, unknown>;
  }[]
) {
  if (items.length === 0) return;
  try {
    await supabase.from('notifications').insert(
      items.map((item) => ({
        user_id: item.userId,
        category: item.category,
        title: item.title,
        body: item.body,
        action_href: item.actionHref || '/dashboard',
        metadata: item.metadata || {},
      }))
    );
  } catch (err) {
    console.error('Bulk notification insert failed:', err);
  }
}

export async function notifySuperAdmins(
  supabase: SupabaseClient,
  params: {
    category: NotificationCategory;
    title: string;
    body: string;
    actionHref?: string;
    metadata?: Record<string, unknown>;
  }
) {
  const { data: superAdmins } = await supabase
    .from('user_roles')
    .select('user_id')
    .eq('role', 'super_admin');

  const ids = Array.from(new Set((superAdmins || []).map((r) => r.user_id).filter(Boolean)));
  await createNotificationsBulk(
    supabase,
    ids.map((uid) => ({
      userId: uid,
      category: params.category,
      title: params.title,
      body: params.body,
      actionHref: params.actionHref || '/admin/approvals',
      metadata: params.metadata,
    }))
  );
}

export async function notifyAuthorizedReviewers(
  supabase: SupabaseClient,
  params: {
    category: NotificationCategory;
    title: string;
    body: string;
    actionHref?: string;
    metadata?: Record<string, unknown>;
  }
) {
  const { data: rows } = await supabase
    .from('user_roles')
    .select('user_id, role, granted_permissions');

  const reviewerIds = new Set<string>();
  for (const r of rows || []) {
    if (
      r.role === 'super_admin' ||
      r.role === 'administrator' ||
      (Array.isArray(r.granted_permissions) &&
        (r.granted_permissions.includes('review_applications') ||
          r.granted_permissions.includes('approvals.approve')))
    ) {
      reviewerIds.add(r.user_id);
    }
  }

  await createNotificationsBulk(
    supabase,
    Array.from(reviewerIds).map((uid) => ({
      userId: uid,
      category: params.category,
      title: params.title,
      body: params.body,
      actionHref: params.actionHref || '/admin/approvals',
      metadata: params.metadata,
    }))
  );
}

export async function recordMembershipTransition(
  supabase: SupabaseClient,
  params: {
    userId: string;
    membershipId?: string | null;
    previousStatus: string;
    newStatus: string;
    actorUserId: string | null;
    actorEmail: string;
    reason?: string;
    adminNote?: string;
  }
) {
  try {
    await supabase.from('membership_history').insert({
      user_id: params.userId,
      membership_id: params.membershipId || null,
      previous_status: params.previousStatus || 'none',
      new_status: params.newStatus,
      actor_user_id: params.actorUserId,
      actor_email: params.actorEmail,
      reason: params.reason || '',
      admin_note: params.adminNote || '',
    });
  } catch (err) {
    console.error('Membership history write failed:', err);
  }
}
