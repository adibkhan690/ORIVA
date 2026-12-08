import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyFirebaseIdToken, setFirebaseCustomRoleClaim } from '@/lib/firebase/server-verify';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { writeAuditLog } from '@/lib/auth/server-auth';
import type { UserRoleType } from '@/lib/types';

const syncSchema = z.object({
  fullName: z.string().max(120).optional(),
  phone: z.string().max(40).optional(),
  claimInitialAdmin: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get('authorization') || '';
    if (!authHeader.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Missing authorization token.' }, { status: 401 });
    }

    const token = authHeader.slice(7).trim();
    const firebaseUser = await verifyFirebaseIdToken(token);

    const body = await req.json().catch(() => ({}));
    const parsed = syncSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid profile payload.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const { data: existingProfile } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', firebaseUser.uid)
      .maybeSingle();

    const displayName =
      parsed.data.fullName?.trim() ||
      existingProfile?.full_name ||
      firebaseUser.name ||
      firebaseUser.email.split('@')[0] ||
      'ORIVA User';

    // Synchronize profile in Supabase
    const { data: profile, error: profileErr } = await supabase
      .from('profiles')
      .upsert(
        {
          id: firebaseUser.uid,
          email: firebaseUser.email.toLowerCase(),
          full_name: displayName,
          phone: parsed.data.phone ?? existingProfile?.phone ?? '',
          email_verified: firebaseUser.emailVerified,
          account_status: firebaseUser.emailVerified ? 'active' : 'pending_verification',
        },
        { onConflict: 'id' }
      )
      .select('*')
      .single();

    if (profileErr) {
      return NextResponse.json({ error: 'Failed to synchronize user profile.' }, { status: 500 });
    }

    // Do not assign privileged roles until email is verified
    let { data: roleRow } = await supabase
      .from('user_roles')
      .select('*')
      .eq('user_id', firebaseUser.uid)
      .maybeSingle();

    const superAdminEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
    const userEmailLower = firebaseUser.email.trim().toLowerCase();

    if (firebaseUser.emailVerified) {
      // Check if user matches configured SUPER_ADMIN_EMAIL
      if (superAdminEmail && userEmailLower === superAdminEmail) {
        if (!roleRow || roleRow.role !== 'super_admin') {
          const { data: updatedRole } = await supabase
            .from('user_roles')
            .upsert(
              {
                user_id: firebaseUser.uid,
                role: 'super_admin',
                granted_permissions: [],
              },
              { onConflict: 'user_id' }
            )
            .select('*')
            .single();
          roleRow = updatedRole;
          await setFirebaseCustomRoleClaim(firebaseUser.uid, 'super_admin').catch(() => false);
          await writeAuditLog({
            actorUserId: firebaseUser.uid,
            actorEmail: userEmailLower,
            action: 'super_admin_provisioned',
            entityType: 'user_roles',
            entityId: firebaseUser.uid,
            metadata: { method: 'env_super_admin_email' },
          });
        }
      } else if (!roleRow) {
        // Check if zero super_admins exist and SUPER_ADMIN_EMAIL is not configured and explicit claim requested
        let assignedRole: UserRoleType = 'applicant';
        if (!superAdminEmail && parsed.data.claimInitialAdmin) {
          const { count } = await supabase
            .from('user_roles')
            .select('*', { count: 'exact', head: true })
            .eq('role', 'super_admin');
          if ((count ?? 0) === 0) {
            assignedRole = 'super_admin';
            await writeAuditLog({
              actorUserId: firebaseUser.uid,
              actorEmail: userEmailLower,
              action: 'initial_super_admin_claimed',
              entityType: 'user_roles',
              entityId: firebaseUser.uid,
              metadata: { method: 'first_verified_bootstrap' },
            });
          }
        }

        const { data: createdRole } = await supabase
          .from('user_roles')
          .insert({
            user_id: firebaseUser.uid,
            role: assignedRole,
            granted_permissions: [],
          })
          .select('*')
          .single();
        roleRow = createdRole;
        await setFirebaseCustomRoleClaim(firebaseUser.uid, assignedRole).catch(() => false);
      }
    }

    const [{ data: membership }, { data: deptMemberships }, { count: superAdminCount }] =
      await Promise.all([
        supabase.from('memberships').select('*').eq('user_id', firebaseUser.uid).maybeSingle(),
        supabase
          .from('department_members')
          .select('*, department:departments(id, name, slug)')
          .eq('user_id', firebaseUser.uid),
        supabase
          .from('user_roles')
          .select('*', { count: 'exact', head: true })
          .eq('role', 'super_admin'),
      ]);

    return NextResponse.json({
      profile,
      role: (roleRow?.role as UserRoleType) || 'applicant',
      permissions: roleRow?.granted_permissions || [],
      membership: membership || null,
      departmentMemberships: deptMemberships || [],
      canClaimInitialSuperAdmin:
        firebaseUser.emailVerified && !superAdminEmail && (superAdminCount ?? 0) === 0,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Authentication sync error.';
    return NextResponse.json({ error: message }, { status: 401 });
  }
}
