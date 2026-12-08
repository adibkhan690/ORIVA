import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const settingsActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('update_setting'),
    key: z.enum(['organization_info', 'payment_instructions', 'membership_policy']),
    value: z.record(z.string(), z.unknown()),
  }),
  z.object({
    action: z.literal('create_announcement'),
    title: z.string().min(3).max(160),
    body: z.string().min(5).max(4000),
    priority: z.enum(['normal', 'important', 'urgent']).default('normal'),
    targetDepartmentId: z.string().uuid().nullable().optional(),
    isPinned: z.boolean().default(false),
  }),
  z.object({
    action: z.literal('update_membership'),
    membershipId: z.string().uuid(),
    status: z.enum(['active', 'pending_renewal', 'suspended', 'expired']),
    renewalEnabled: z.boolean().optional(),
  }),
]);

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, {
      allowedRoles: ['administrator', 'super_admin'],
    });

    const supabase = getSupabaseAdminClient();
    const [{ data: settings }, { data: memberships }, { data: auditLogs }] = await Promise.all([
      supabase.from('platform_settings').select('*'),
      supabase
        .from('memberships')
        .select('*, profile:profiles!memberships_user_id_fkey(id, full_name, email, organization_title)')
        .order('joined_at', { ascending: false }),
      ctx.role === 'super_admin'
        ? supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(100)
        : Promise.resolve({ data: [] }),
    ]);

    return NextResponse.json({
      settings: settings || [],
      memberships: memberships || [],
      auditLogs: auditLogs || [],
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
    const ctx = await requireAuth(req, {
      allowedRoles: ['department_head', 'administrator', 'super_admin'],
    });

    const body = await req.json();
    const parsed = settingsActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid settings payload.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const payload = parsed.data;

    if (payload.action === 'create_announcement') {
      const { data: created, error } = await supabase
        .from('announcements')
        .insert({
          title: payload.title,
          body: payload.body,
          priority: payload.priority,
          target_department_id: payload.targetDepartmentId || null,
          is_pinned: payload.isPinned,
          author_id: ctx.firebaseUser.uid,
        })
        .select('*')
        .single();

      if (error) {
        return NextResponse.json({ error: 'Failed to publish announcement.' }, { status: 500 });
      }
      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'announcement_published',
        entityType: 'announcements',
        entityId: created.id,
        metadata: { title: payload.title },
      });
      return NextResponse.json({ announcement: created }, { status: 201 });
    }

    if (payload.action === 'update_membership') {
      if (
        ctx.role !== 'super_admin' &&
        ctx.role !== 'administrator' &&
        !ctx.permissions.includes('manage_memberships')
      ) {
        return NextResponse.json({ error: 'Permission denied.' }, { status: 403 });
      }
      const updateObj: Record<string, unknown> = { status: payload.status };
      if (payload.renewalEnabled !== undefined) {
        updateObj.renewal_enabled = payload.renewalEnabled;
      }
      await supabase.from('memberships').update(updateObj).eq('id', payload.membershipId);
      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'membership_updated',
        entityType: 'memberships',
        entityId: payload.membershipId,
        metadata: updateObj,
      });
      return NextResponse.json({ updated: true });
    }

    if (payload.action === 'update_setting') {
      if (ctx.role !== 'super_admin') {
        return NextResponse.json({ error: 'Only Super Admin can change platform settings.' }, { status: 403 });
      }
      await supabase.from('platform_settings').upsert(
        {
          key: payload.key,
          value: payload.value,
          updated_by: ctx.firebaseUser.uid,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      );
      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'platform_setting_updated',
        entityType: 'platform_settings',
        entityId: payload.key,
      });
      return NextResponse.json({ updated: true });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
