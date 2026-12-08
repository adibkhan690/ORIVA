import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { setFirebaseCustomRoleClaim } from '@/lib/firebase/server-verify';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const updateUserRoleSchema = z.object({
  userId: z.string().min(1).max(128),
  role: z.enum([
    'public_visitor',
    'applicant',
    'member',
    'guest_customer',
    'department_head',
    'administrator',
    'super_admin',
  ]),
  grantedPermissions: z.array(z.string().max(60)).optional().default([]),
  accountStatus: z.enum(['active', 'suspended', 'pending_verification']).optional(),
});

export async function GET(req: NextRequest) {
  try {
    await requireAuth(req, {
      allowedRoles: ['administrator', 'super_admin'],
    });

    const supabase = getSupabaseAdminClient();
    const [{ data: profiles }, { data: roles }, { data: permissions }, { data: memberships }] =
      await Promise.all([
        supabase.from('profiles').select('*').order('created_at', { ascending: false }),
        supabase.from('user_roles').select('*'),
        supabase.from('permissions').select('*').order('category'),
        supabase.from('memberships').select('*'),
      ]);

    const roleMap = new Map((roles || []).map((r) => [r.user_id, r]));
    const membershipMap = new Map((memberships || []).map((m) => [m.user_id, m]));

    const users = (profiles || []).map((p) => ({
      ...p,
      role: roleMap.get(p.id)?.role || 'applicant',
      granted_permissions: roleMap.get(p.id)?.granted_permissions || [],
      membership: membershipMap.get(p.id) || null,
    }));

    return NextResponse.json({ users, permissions: permissions || [] });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, {
      allowedRoles: ['super_admin'],
    });

    const body = await req.json();
    const parsed = updateUserRoleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid role assignment payload.' }, { status: 400 });
    }

    const { userId, role, grantedPermissions, accountStatus } = parsed.data;
    if (userId === ctx.firebaseUser.uid && role !== 'super_admin') {
      return NextResponse.json(
        { error: 'Super Admin cannot downgrade their own active Super Admin role.' },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();
    await supabase.from('user_roles').upsert(
      {
        user_id: userId,
        role,
        granted_permissions: grantedPermissions,
        assigned_by: ctx.firebaseUser.uid,
      },
      { onConflict: 'user_id' }
    );

    if (accountStatus) {
      await supabase
        .from('profiles')
        .update({ account_status: accountStatus })
        .eq('id', userId);
    }

    await setFirebaseCustomRoleClaim(userId, role).catch(() => false);

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'user_role_updated',
      entityType: 'user_roles',
      entityId: userId,
      metadata: { role, grantedPermissions, accountStatus },
    });

    return NextResponse.json({ updated: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
