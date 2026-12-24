import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyFirebaseIdToken, setFirebaseCustomRoleClaim } from '@/lib/firebase/server-verify';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { loadUserGovernanceData, writeAuditLog } from '@/lib/auth/server-auth';
import { getRestrictionMessage } from '@/lib/account-status';
import { checkSharedRateLimit, getClientIp } from '@/lib/rate-limit';
import type { AccountRestrictionStatus, UserRoleType } from '@/lib/types';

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
    if (existingMembership.status !== 'active' || existingMembership.digital_id_status !== 'active') {
      const updatePayload: Record<string, unknown> = {
        status: 'active',
        digital_id_status: 'active',
        on_hold_started_at: null,
        hold_expires_at: null,
        retired_at: null,
        tier: existingMembership.tier || 'Founding Super Admin',
        approved_by: params.userId,
      };
      let { data: activated, error: actErr } = await supabase
        .from('memberships')
        .update(updatePayload)
        .eq('id', existingMembership.id)
        .select('*')
        .single();

      if (actErr && actErr.code === '42703') {
        const retry = await supabase
          .from('memberships')
          .update({
            status: 'active',
            tier: existingMembership.tier || 'Founding Super Admin',
            approved_by: params.userId,
          })
          .eq('id', existingMembership.id)
          .select('*')
          .single();
        activated = retry.data;
      }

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

  const year = new Date().getUTCFullYear();
  for (let attempt = 0; attempt < 5; attempt++) {
    const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
    const memberCode = `ORV-MEM-${year}-${suffix}`;
    const insertPayload: Record<string, unknown> = {
      user_id: params.userId,
      member_code: memberCode,
      status: 'active',
      digital_id_status: 'active',
      tier: 'Founding Super Admin',
      joined_at: now,
      expires_at: null,
      renewal_enabled: false,
      approved_by: params.userId,
    };

    let { data: inserted, error } = await supabase
      .from('memberships')
      .insert(insertPayload)
      .select('*')
      .single();

    if (error && error.code === '42703') {
      delete insertPayload.digital_id_status;
      const retry = await supabase
        .from('memberships')
        .insert(insertPayload)
        .select('*')
        .single();
      inserted = retry.data;
      error = retry.error;
    }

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
  const ip = getClientIp(req);
  const rl = await checkSharedRateLimit(`auth_sync:${ip}`, 40, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many authentication sync requests. Please wait briefly.' },
      {
        status: 429,
        headers: rl.retryAfterSeconds > 0 ? { 'Retry-After': String(rl.retryAfterSeconds) } : undefined,
      }
    );
  }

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
    const userEmailLower = firebaseUser.email.trim().toLowerCase();

    const [{ data: existingProfile }, { data: emailBlockedProfile }, { data: tombstoneRow }] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', firebaseUser.uid).maybeSingle(),
      supabase
        .from('profiles')
        .select('id, restriction_status, restriction_reason')
        .eq('email', userEmailLower)
        .eq('restriction_status', 'email_blocked')
        .maybeSingle(),
      supabase.from('deleted_account_tombstones').select('user_id').eq('user_id', firebaseUser.uid).maybeSingle(),
    ]);

    if (tombstoneRow?.user_id) {
      return NextResponse.json(
        {
          error: 'This ORIVA account has been permanently deleted.',
          accountDeleted: true,
        },
        { status: 403 }
      );
    }

    if (emailBlockedProfile) {
      return NextResponse.json(
        {
          error: getRestrictionMessage(
            'email_blocked',
            emailBlockedProfile.restriction_reason || 'Email address blocked'
          ),
          restriction: {
            status: 'email_blocked',
            reason: emailBlockedProfile.restriction_reason || '',
            expiresAt: null,
            updatedAt: null,
          },
        },
        { status: 403 }
      );
    }

    const existingRestriction = (existingProfile?.restriction_status || 'normal') as AccountRestrictionStatus;
    const isRestrictionExpired =
      existingRestriction === 'temporarily_restricted' &&
      existingProfile?.restriction_expires_at &&
      new Date(existingProfile.restriction_expires_at).getTime() <= Date.now();

    const effectiveRestriction: AccountRestrictionStatus = isRestrictionExpired
      ? 'normal'
      : existingRestriction;

    const isRestrictedOrSuspended =
      existingProfile?.account_status === 'suspended' ||
      (effectiveRestriction && effectiveRestriction !== 'normal');

    const displayName =
      parsed.data.fullName?.trim() ||
      existingProfile?.full_name ||
      firebaseUser.name ||
      userEmailLower.split('@')[0] ||
      'ORIVA User';

    const nextAccountStatus =
      isRestrictedOrSuspended && !isRestrictionExpired
        ? 'suspended'
        : firebaseUser.emailVerified
          ? 'active'
          : 'pending_verification';

    const superAdminEmails = (process.env.SUPER_ADMIN_EMAIL || '')
      .replace(/^["']|["']$/g, '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    const hasConfiguredSuperAdminEmail = superAdminEmails.length > 0;
    const matchesConfiguredSuperAdmin = superAdminEmails.includes(userEmailLower);

    const profileUpsertPayload: Record<string, unknown> = {
      id: firebaseUser.uid,
      email: userEmailLower,
      full_name: displayName,
      phone: parsed.data.phone ?? existingProfile?.phone ?? '',
      email_verified: firebaseUser.emailVerified,
      account_status: nextAccountStatus,
      account_classification:
        existingProfile?.account_classification ||
        (matchesConfiguredSuperAdmin ? 'organizational_member' : 'visitor'),
      restriction_status: effectiveRestriction,
      ...(isRestrictionExpired ? { restriction_reason: '', restriction_expires_at: null } : {}),
    };

    let { data: profile, error: profileErr } = await supabase
      .from('profiles')
      .upsert(profileUpsertPayload, { onConflict: 'id' })
      .select('*')
      .single();

    if (profileErr && profileErr.code === '42703') {
      delete profileUpsertPayload.account_classification;
      delete profileUpsertPayload.restriction_status;
      delete profileUpsertPayload.restriction_reason;
      delete profileUpsertPayload.restriction_expires_at;
      const retry = await supabase
        .from('profiles')
        .upsert(profileUpsertPayload, { onConflict: 'id' })
        .select('*')
        .single();
      profile = retry.data;
      profileErr = retry.error;
    }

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

    if (
      effectiveRestriction === 'permanently_banned' ||
      effectiveRestriction === 'email_blocked' ||
      effectiveRestriction === 'access_restricted'
    ) {
      return NextResponse.json(
        {
          error: getRestrictionMessage(effectiveRestriction, existingProfile?.restriction_reason),
          restriction: {
            status: effectiveRestriction,
            reason: existingProfile?.restriction_reason || '',
            expiresAt: existingProfile?.restriction_expires_at || null,
            updatedAt: existingProfile?.updated_at || null,
          },
        },
        { status: 403 }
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
        // Default new registration starts cleanly as public_visitor
        let assignedRole: UserRoleType = 'public_visitor';
        if (!hasConfiguredSuperAdminEmail && parsed.data.claimInitialAdmin) {
          const { data: rpcClaimed, error: rpcErr } = await supabase.rpc(
            'claim_initial_super_admin_tx',
            { p_user_id: firebaseUser.uid }
          );

          if (!rpcErr && rpcClaimed === true) {
            assignedRole = 'super_admin';
            isTrustedSuperAdmin = true;
            await writeAuditLog({
              actorUserId: firebaseUser.uid,
              actorEmail: userEmailLower,
              action: 'initial_super_admin_claimed',
              entityType: 'user_roles',
              entityId: firebaseUser.uid,
              metadata: { method: 'first_verified_bootstrap_atomic' },
            });
          } else if (rpcErr) {
            // Safe fallback before migration 0013 is applied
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
        }

        if (isTrustedSuperAdmin && !roleRow) {
          const { data: fetchedRole } = await supabase
            .from('user_roles')
            .select('*')
            .eq('user_id', firebaseUser.uid)
            .maybeSingle();
          roleRow = fetchedRole;
        }

        if (!roleRow) {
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
        }
        await setFirebaseCustomRoleClaim(firebaseUser.uid, roleRow.role).catch(() => false);
      } else if (
        !hasConfiguredSuperAdminEmail &&
        parsed.data.claimInitialAdmin &&
        roleRow.role !== 'super_admin'
      ) {
        const { data: rpcClaimed, error: rpcErr } = await supabase.rpc(
          'claim_initial_super_admin_tx',
          { p_user_id: firebaseUser.uid }
        );
        if (!rpcErr && rpcClaimed === true) {
          const { data: claimedRole } = await supabase
            .from('user_roles')
            .select('*')
            .eq('user_id', firebaseUser.uid)
            .single();
          if (claimedRole) roleRow = claimedRole;
          isTrustedSuperAdmin = true;
          await setFirebaseCustomRoleClaim(firebaseUser.uid, 'super_admin').catch(() => false);
          await writeAuditLog({
            actorUserId: firebaseUser.uid,
            actorEmail: userEmailLower,
            action: 'initial_super_admin_claimed',
            entityType: 'user_roles',
            entityId: firebaseUser.uid,
            metadata: { method: 'first_verified_bootstrap_atomic' },
          });
        } else if (rpcErr) {
          // Safe fallback before migration 0013 is applied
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
        }
      } else if (roleRow.role === 'super_admin') {
        isTrustedSuperAdmin = true;
      }
    }

    let provisionedMembership = null;
    if (isTrustedSuperAdmin && firebaseUser.emailVerified && nextAccountStatus !== 'suspended') {
      provisionedMembership = await ensureSuperAdminDigitalId({
        userId: firebaseUser.uid,
        email: userEmailLower,
      });
      await supabase
        .from('profiles')
        .update({ account_classification: 'organizational_member' })
        .eq('id', firebaseUser.uid);
    }

    const [{ data: membership }, { count: superAdminCount }, gov] = await Promise.all([
      provisionedMembership
        ? Promise.resolve({ data: provisionedMembership })
        : supabase.from('memberships').select('*').eq('user_id', firebaseUser.uid).maybeSingle(),
      supabase.from('user_roles').select('*', { count: 'exact', head: true }).eq('role', 'super_admin'),
      loadUserGovernanceData(firebaseUser.uid),
    ]);

    const noSuperAdminYet = (superAdminCount ?? 0) === 0;

    return NextResponse.json({
      profile: gov.profile || profile,
      role: gov.role,
      accountState: gov.accountState,
      permissions: gov.effectivePermissions,
      deniedPermissions: gov.deniedPermissions,
      assignedRoles: gov.assignedRoles,
      departmentMemberships: gov.departmentMemberships,
      headedDepartments: gov.headedDepartments,
      isHrHead: gov.isHrHead,
      activeTemporaryGrants: gov.activeTemporaryGrants,
      membership: membership || null,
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
