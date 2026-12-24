import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, logUnauthorizedAccess, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { runAutomatedReminders } from '@/lib/reminders/engine';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const settingsActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('update_setting'),
    key: z.enum([
      'organization_info',
      'payment_instructions',
      'membership_policy',
      'reminder_policy',
      'audit_retention_policy',
      'membership_applications_enabled',
      'allow_multi_department_membership',
      'deletion_retention_policy',
      'reapplication_policy',
      'membership_fee_policy',
    ]),
    value: z.record(z.string(), z.unknown()),
  }),
  z.object({
    action: z.literal('run_automation_scan'),
    dryRun: z.boolean().optional().default(true),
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
    status: z.enum(['active', 'pending_renewal', 'suspended', 'expired', 'inactive', 'revoked']),
    renewalEnabled: z.boolean().optional(),
  }),
]);

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, {
      requireSuperAdmin: true,
    });

    const supabase = getSupabaseAdminClient();
    const [{ data: settings }, { data: memberships }, { data: auditLogs }, jobRunsRes] =
      await Promise.all([
        supabase.from('platform_settings').select('*'),
        supabase
          .from('memberships')
          .select('*, profile:profiles!memberships_user_id_fkey(id, full_name, email, organization_title)')
          .order('joined_at', { ascending: false }),
        ctx.hasPermission('audit.view')
          ? supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(200)
          : Promise.resolve({ data: [] }),
        supabase
          .from('automation_job_runs')
          .select('*')
          .order('started_at', { ascending: false })
          .limit(20),
      ]);

    const settingsList = [...(settings || [])];
    const hasKey = (k: string) => settingsList.some((s) => s.key === k);
    if (!hasKey('membership_applications_enabled')) {
      settingsList.push({
        key: 'membership_applications_enabled',
        value: { enabled: true },
        updated_at: new Date().toISOString(),
      });
    }
    if (!hasKey('allow_multi_department_membership')) {
      settingsList.push({
        key: 'allow_multi_department_membership',
        value: { enabled: false },
        updated_at: new Date().toISOString(),
      });
    }
    if (!hasKey('deletion_retention_policy')) {
      settingsList.push({
        key: 'deletion_retention_policy',
        value: { gracePeriodDays: 30, protectFinancialRecords: true, protectLegalHoldRecords: true },
        updated_at: new Date().toISOString(),
      });
    }
    if (!hasKey('reapplication_policy')) {
      settingsList.push({
        key: 'reapplication_policy',
        value: { mode: 'next_circular', cooldownDays: 30 },
        updated_at: new Date().toISOString(),
      });
    }
    if (!hasKey('membership_fee_policy')) {
      settingsList.push({
        key: 'membership_fee_policy',
        value: {
          enabled: false,
          amount: 500,
          currency: 'BDT',
          purposeLabel: 'Annual Membership Activation & Renewal Fee',
          instructions: 'Submit payment reference using the official ORIVA treasury account.',
        },
        updated_at: new Date().toISOString(),
      });
    }

    return NextResponse.json({
      settings: settingsList,
      memberships: memberships || [],
      auditLogs: auditLogs || [],
      automationJobRuns: jobRunsRes.error ? [] : jobRunsRes.data || [],
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to load platform settings.' }, { status: 500 });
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
      return NextResponse.json({ error: 'Invalid settings submission.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const payload = parsed.data;

    if (payload.action === 'run_automation_scan') {
      if (ctx.role !== 'super_admin') {
        await logUnauthorizedAccess({
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          resource: '/api/admin/settings (run_automation_scan)',
          reason: 'Non-Super-Admin attempted to execute manual automation scan',
        });
        return NextResponse.json(
          { error: 'Only Super Admin can run platform automation scans.' },
          { status: 403 }
        );
      }

      const result = await runAutomatedReminders(supabase, {
        dryRun: payload.dryRun,
        triggeredBy: payload.dryRun ? 'manual_dry_run' : 'manual_super_admin',
        actorEmail: ctx.firebaseUser.email,
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: payload.dryRun ? 'automation_dry_run_executed' : 'automation_live_run_executed',
        entityType: 'automation_job_runs',
        entityId: 'oriva_daily_automation',
        logCategory: 'security',
        metadata: result,
      });

      return NextResponse.json({ result });
    }

    if (payload.action === 'create_announcement') {
      if (
        ctx.role !== 'super_admin' &&
        ctx.role !== 'administrator' &&
        ctx.role !== 'department_head' &&
        !ctx.hasPermission('announcements.create')
      ) {
        return NextResponse.json({ error: 'Permission denied.' }, { status: 403 });
      }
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
      if (ctx.role !== 'super_admin' && !ctx.hasPermission('members.edit')) {
        await logUnauthorizedAccess({
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          resource: '/api/admin/settings (update_membership)',
          reason: 'Missing members.edit permission',
        });
        return NextResponse.json({ error: 'Permission denied.' }, { status: 403 });
      }

      const { data: membershipRow } = await supabase
        .from('memberships')
        .select('id, user_id, status, member_code')
        .eq('id', payload.membershipId)
        .maybeSingle();

      if (!membershipRow) {
        return NextResponse.json({ error: 'Membership record not found.' }, { status: 404 });
      }

      if (ctx.role !== 'super_admin') {
        const { data: targetRole } = await supabase
          .from('user_roles')
          .select('role')
          .eq('user_id', membershipRow.user_id)
          .maybeSingle();
        if (targetRole?.role === 'super_admin') {
          await logUnauthorizedAccess({
            actorUserId: ctx.firebaseUser.uid,
            actorEmail: ctx.firebaseUser.email,
            resource: '/api/admin/settings (update_membership)',
            reason: 'Non-Super-Admin attempted to modify a Super Admin membership',
          });
          return NextResponse.json(
            { error: 'HR and Administrators cannot alter Super Admin records.' },
            { status: 403 }
          );
        }
      }

      const updateObj: Record<string, unknown> = { status: payload.status };
      if (payload.renewalEnabled !== undefined) {
        updateObj.renewal_enabled = payload.renewalEnabled;
      }
      if (payload.status === 'suspended') {
        updateObj.digital_id_status = 'suspended';
      } else if (payload.status === 'revoked') {
        updateObj.digital_id_status = 'retired';
      } else if (payload.status === 'active') {
        updateObj.digital_id_status = 'active';
      }

      const { error } = await supabase.from('memberships').update(updateObj).eq('id', payload.membershipId);
      if (error) {
        return NextResponse.json(
          { error: 'Unable to update membership status. Ensure latest schema migration is applied.' },
          { status: 400 }
        );
      }

      if (payload.status === 'suspended') {
        await supabase
          .from('profiles')
          .update({ account_status: 'suspended' })
          .eq('id', membershipRow.user_id);
      } else if (payload.status === 'active' && membershipRow.status === 'suspended') {
        await supabase
          .from('profiles')
          .update({ account_status: 'active' })
          .eq('id', membershipRow.user_id)
          .eq('restriction_status', 'normal');
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'membership_updated',
        entityType: 'memberships',
        entityId: payload.membershipId,
        metadata: {
          member_code: membershipRow.member_code,
          previous_status: membershipRow.status,
          new_status: payload.status,
          renewal_enabled: payload.renewalEnabled,
        },
      });
      return NextResponse.json({ updated: true });
    }

    if (payload.action === 'update_setting') {
      if (ctx.role !== 'super_admin') {
        await logUnauthorizedAccess({
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          resource: '/api/admin/settings (update_setting)',
          reason: 'Non-Super-Admin attempted to modify platform settings',
        });
        return NextResponse.json({ error: 'Only Super Admin can change platform settings.' }, { status: 403 });
      }
      const { error: upsertErr } = await supabase.from('platform_settings').upsert(
        {
          key: payload.key,
          value: payload.value,
          updated_by: ctx.firebaseUser.uid,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      );
      if (upsertErr) {
        console.error('Platform setting upsert failed:', upsertErr.message);
        return NextResponse.json(
          { error: 'Unable to save platform setting. Please try again.' },
          { status: 500 }
        );
      }
      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'platform_setting_updated',
        entityType: 'platform_settings',
        entityId: payload.key,
        logCategory: 'security',
        metadata: { value: payload.value },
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
