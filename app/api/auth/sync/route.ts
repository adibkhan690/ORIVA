import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyFirebaseIdToken, setFirebaseCustomRoleClaim } from '@/lib/firebase/server-verify';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { writeAuditLog } from '@/lib/auth/server-auth';
import { resolveEffectivePermissions } from '@/lib/permissions';
import type { CustomRoleRecord, UserRoleType } from '@/lib/types';

const syncSchema = z.object({
  fullName: z.string().max(120).optional(),
  phone: z.string().max(40).optional(),
  claimInitialAdmin: z.boolean().optional(),
});

async function ensureSuperAdminDigitalId(params: {
  userId: string;
  email: string;
}) {
  const supabase = getSupabaseAdminClient();
  const { data: existingMembership } = await supabase
    .from('memberships')
    .select('*')
    .eq('user_id', params.userId)
    .maybeSingle();

  const now = new Date().toISOString();

  if (existingMembership) {
    if (existingMembership.status !== 'active') {
      const { data: activated } = await supabase
        .from('memberships')
        .update({
          status: 'active',
          tier: existingMembership.tier || 'Founding Super Admin',
          approved_by: params.userId,
        })
        .eq('id', existingMembership.id)
        .select('*')
        .single();

      await writeAuditLog({
        actorUserId: params.userId,
        actorEmail: params.email,
        action: 'super_admin_digital_id_activated',
        entityType: 'memberships',
        entityId: existingMembership.id,
        metadata: { member_code: existingMembership.member_code },
      });
      return activated || existingMembership;
    }
    return existingMembership;
  }

  // Generate unique Digital ORIVA ID with collision retry
  const year = new Date().getUTCFullYear();
  for (let attempt = 0; attempt < 5; attempt++) {
    const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
    const memberCode = `ORV-MEM-${year}-${suffix}`;
    const { data: inserted, error } = await supabase
      .from('memberships')
      .insert({
        user_id: params.userId,
        member_code: memberCode,
        status: 'active',
        tier: 'Founding Super Admin',
        joined_at: now,
        expires_at: null,
        renewal_enabled: false,
        approved_by: params.userId,
      })
      .select('*')
      .single();

    if (!error && inserted) {
      await writeAuditLog({
        actorUserId: params.userId,
        actorEmail: params.email,
        action: 'super_admin_auto_verified_and_id_issued',
        entityType: 'memberships',
        entityId: inserted.id,
        metadata: {
          member_code: memberCode,
          tier: 'Founding Super Admin',
          bypassed_ordinary_doc_review: true,
        },
      });
      return inserted;
    }
  }

  const { data: fallback } = await supabase
    .from('memberships')
    .select('*')
    .eq('user_id', params.userId)
    .maybeSingle();
  return fallback || null;
}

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

    const nextAccountStatus =
      existingProfile?.account_status === 'suspended'
        ? 'suspended'
        : firebaseUser.emailVerified
          ? 'active'
          : 'pending_verification';

    // Synchronize profile in Supabase (never allow client to set role or verification status)
    const { data: profile, error: profileErr } = await supabase
      .from('profiles')
      .upsert(
        {
          id: firebaseUser.uid,
          email: firebaseUser.email.toLowerCase(),
          full_name: displayName,
          phone: parsed.data.phone ?? existingProfile?.phone ?? '',
          email_verified: firebaseUser.emailVerified,
          account_status: nextAccountStatus,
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
            ? 'ORIVA database tables are missing. Run the SQL migration files in Supabase SQL Editor first.'
            : isMissingGrant
              ? 'ORIVA tables lack Supabase API permissions. Re-run the role grants migration in Supabase SQL Editor.'
              : 'Failed to synchronize user profile.',
        },
        { status: 500 }
      );
    }

    let { data: roleRow, error: roleReadErr } = await supabase
      .from('user_roles')
      .select('*')
      .eq('user_id', firebaseUser.uid)
      .maybeSingle();

    if (roleReadErr) {
      console.error('Supabase role read error:', roleReadErr);
      return NextResponse.json({ error: 'Failed to read role assignment.' }, { status: 500 });
    }

    const superAdminEmails = (process.env.SUPER_ADMIN_EMAIL || '')
      .replace(/^["']|["']$/g, '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    const hasConfiguredSuperAdminEmail = superAdminEmails.length > 0;
    const userEmailLower = firebaseUser.email.trim().toLowerCase();
    const matchesConfiguredSuperAdmin = superAdminEmails.includes(userEmailLower);

    let isTrustedSuperAdmin = false;

    if (firebaseUser.emailVerified && nextAccountStatus !== 'suspended') {
      if (hasConfiguredSuperAdminEmail && matchesConfiguredSuperAdmin) {
        isTrustedSuperAdmin = true;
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
            return NextResponse.json({ error: 'Failed to provision Super Admin role.' }, { status: 500 });
          }
          roleRow = updatedRole;
          await setFirebaseCustomRoleClaim(firebaseUser.uid, 'super_admin').catch(() => false);
          await writeAuditLog({
            actorUserId: firebaseUser.uid,
            actorEmail: userEmailLower,
            action: 'super_admin_provisioned',
            entityType: 'user_roles',
            entityId: firebaseUser.uid,
            metadata: { method: 'trusted_env_identity' },
          });
        }
      } else if (!roleRow) {
        let assignedRole: UserRoleType = 'applicant';
        if (!hasConfiguredSuperAdminEmail && parsed.data.claimInitialAdmin) {
          const { count } = await supabase
            .from('user_roles')
            .select('*', { count: 'exact', head: true })
            .eq('role', 'super_admin');
          if ((count ?? 0) === 0) {
            assignedRole = 'super_admin';
            isTrustedSuperAdmin = true;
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
          return NextResponse.json({ error: 'Failed to initialize user role.' }, { status: 500 });
        }
        roleRow = createdRole;
        await setFirebaseCustomRoleClaim(firebaseUser.uid, assignedRole).catch(() => false);
      } else if (
        !hasConfiguredSuperAdminEmail &&
        parsed.data.claimInitialAdmin &&
        roleRow.role !== 'super_admin'
      ) {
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
            return NextResponse.json({ error: 'Failed to claim initial Super Admin.' }, { status: 500 });
          }
          roleRow = claimedRole;
          isTrustedSuperAdmin = true;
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
      } else if (roleRow.role === 'super_admin') {
        isTrustedSuperAdmin = true;
      }
    }

    // Automatically verify and issue unique Digital ORIVA ID for securely provisioned Super Admin
    let provisionedMembership = null;
    if (isTrustedSuperAdmin && firebaseUser.emailVerified && nextAccountStatus !== 'suspended') {
      provisionedMembership = await ensureSuperAdminDigitalId({
        userId: firebaseUser.uid,
        email: userEmailLower,
      });
    }

    const [{ data: membership }, { data: deptMemberships }, { count: superAdminCount }, customRolesRes] =
      await Promise.all([
        provisionedMembership
          ? Promise.resolve({ data: provisionedMembership })
          : supabase.from('memberships').select('*').eq('user_id', firebaseUser.uid).maybeSingle(),
        supabase
          .from('department_members')
          .select('*, department:departments(id, name, slug)')
          .eq('user_id', firebaseUser.uid),
        supabase
          .from('user_roles')
          .select('*', { count: 'exact', head: true })
          .eq('role', 'super_admin'),
        supabase
          .from('user_role_assignments')
          .select('role:roles(*)')
          .eq('user_id', firebaseUser.uid),
      ]);

    const assignedRoles: CustomRoleRecord[] = [];
    if (!customRolesRes.error && Array.isArray(customRolesRes.data)) {
      for (const row of customRolesRes.data) {
        const r = (row as { role?: CustomRoleRecord | CustomRoleRecord[] | null }).role;
        const roleObj = Array.isArray(r) ? r[0] : r;
        if (roleObj && roleObj.id) {
          assignedRoles.push(roleObj);
        }
      }
    }

    const resolvedRole = (roleRow?.role as UserRoleType) || 'applicant';
    const effectivePermissions = resolveEffectivePermissions({
      role: resolvedRole,
      directPermissions: roleRow?.granted_permissions || [],
      assignedRoles,
    });

    const noSuperAdminYet = (superAdminCount ?? 0) === 0;

    return NextResponse.json({
      profile,
      role: resolvedRole,
      permissions: effectivePermissions,
      assignedRoles,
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
