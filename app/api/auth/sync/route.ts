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
      console.error('Supabase profile sync error:', profileErr);
      const isMissingTable =
        profileErr.code === '42P01' || /does not exist|schema cache/i.test(profileErr.message || '');
      const isMissingGrant =
        profileErr.code === '42501' || /permission denied/i.test(profileErr.message || '');
      return NextResponse.json(
        {
          error: isMissingTable
            ? 'ORIVA database tables are missing. Run both SQL migration files in Supabase SQL Editor first.'
            : isMissingGrant
              ? 'ORIVA tables lack Supabase API role permissions. Re-run the updated 0002_oriva_rls_and_seed.sql in Supabase SQL Editor.'
              : `Failed to synchronize user profile (${profileErr.code || 'db'}): ${profileErr.message}`,
        },
        { status: 500 }
      );
    }

    // Do not assign privileged roles until email is verified
    let { data: roleRow, error: roleReadErr } = await supabase
      .from('user_roles')
      .select('*')
      .eq('user_id', firebaseUser.uid)
      .maybeSingle();

    if (roleReadErr) {
      console.error('Supabase role read error:', roleReadErr);
      return NextResponse.json(
        { error: `Failed to read role assignment: ${roleReadErr.message}` },
        { status: 500 }
      );
    }

    const superAdminEmails = (process.env.SUPER_ADMIN_EMAIL || '')
      .replace(/^["']|["']$/g, '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    const hasConfiguredSuperAdminEmail = superAdminEmails.length > 0;
    const userEmailLower = firebaseUser.email.trim().toLowerCase();
    const matchesConfiguredSuperAdmin = superAdminEmails.includes(userEmailLower);

    if (firebaseUser.emailVerified) {
      // Check if user matches configured SUPER_ADMIN_EMAIL
      if (hasConfiguredSuperAdminEmail && matchesConfiguredSuperAdmin) {
        if (!roleRow || roleRow.role !== 'super_admin') {
          const { data: updatedRole, error: roleUpsertErr } = await supabase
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
          if (roleUpsertErr) {
            return NextResponse.json(
              { error: `Failed to assign Super Admin role: ${roleUpsertErr.message}` },
              { status: 500 }
            );
          }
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
        if (!hasConfiguredSuperAdminEmail && parsed.data.claimInitialAdmin) {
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

        const { data: createdRole, error: roleInsertErr } = await supabase
          .from('user_roles')
          .insert({
            user_id: firebaseUser.uid,
            role: assignedRole,
            granted_permissions: [],
          })
          .select('*')
          .single();
        if (roleInsertErr) {
          return NextResponse.json(
            { error: `Failed to initialize user role: ${roleInsertErr.message}` },
            { status: 500 }
          );
        }
        roleRow = createdRole;
        await setFirebaseCustomRoleClaim(firebaseUser.uid, assignedRole).catch(() => false);
      } else if (
        !hasConfiguredSuperAdminEmail &&
        parsed.data.claimInitialAdmin &&
        roleRow.role !== 'super_admin'
      ) {
        // Allow claiming initial super_admin even if the user already had an applicant role row
        const { count } = await supabase
          .from('user_roles')
          .select('*', { count: 'exact', head: true })
          .eq('role', 'super_admin');
        if ((count ?? 0) === 0) {
          const { data: claimedRole, error: claimErr } = await supabase
            .from('user_roles')
            .update({ role: 'super_admin' })
            .eq('user_id', firebaseUser.uid)
            .select('*')
            .single();
          if (claimErr) {
            return NextResponse.json(
              { error: `Failed to claim initial Super Admin: ${claimErr.message}` },
              { status: 500 }
            );
          }
          roleRow = claimedRole;
          await setFirebaseCustomRoleClaim(firebaseUser.uid, 'super_admin').catch(() => false);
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

    const noSuperAdminYet = (superAdminCount ?? 0) === 0;

    return NextResponse.json({
      profile,
      role: (roleRow?.role as UserRoleType) || 'applicant',
      permissions: roleRow?.granted_permissions || [],
      membership: membership || null,
      departmentMemberships: deptMemberships || [],
      canClaimInitialSuperAdmin:
        firebaseUser.emailVerified && !hasConfiguredSuperAdminEmail && noSuperAdminYet,
      superAdminEmailMismatch:
        firebaseUser.emailVerified &&
        hasConfiguredSuperAdminEmail &&
        !matchesConfiguredSuperAdmin &&
        noSuperAdminYet,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Authentication sync error.';
    return NextResponse.json({ error: message }, { status: 401 });
  }
}
