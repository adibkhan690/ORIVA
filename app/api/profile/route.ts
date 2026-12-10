import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import {
  notifySuperAdmins,
  recordMembershipTransition,
} from '@/lib/notifications/server-notifications';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const profileSchema = z.object({
  fullName: z.string().min(2).max(120),
  phone: z.string().max(40).optional().default(''),
  bio: z.string().max(1000).optional().default(''),
  organizationTitle: z.string().max(120).optional().default(''),
  avatarUrl: z.string().max(400).optional(),
  requestRenewal: z.boolean().optional(),
});

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const body = await req.json();
    const parsed = profileSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid profile details.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const updateObj: Record<string, unknown> = {
      full_name: parsed.data.fullName.trim(),
      phone: parsed.data.phone.trim(),
      bio: parsed.data.bio.trim(),
      organization_title: parsed.data.organizationTitle.trim(),
    };
    if (parsed.data.avatarUrl !== undefined) {
      const trimmedAvatar = parsed.data.avatarUrl.trim();
      if (trimmedAvatar && !/^(\/|https?:\/\/)/i.test(trimmedAvatar)) {
        return NextResponse.json({ error: 'Invalid avatar URL format.' }, { status: 400 });
      }
      updateObj.avatar_url = trimmedAvatar;
    }

    const { data: profile, error } = await supabase
      .from('profiles')
      .update(updateObj)
      .eq('id', ctx.firebaseUser.uid)
      .select('*')
      .single();

    if (error) {
      return NextResponse.json({ error: 'Failed to update profile.' }, { status: 500 });
    }

    if (parsed.data.requestRenewal) {
      if (ctx.role === 'super_admin') {
        return NextResponse.json(
          { error: 'Super Admin credentials do not require standard membership renewal.' },
          { status: 400 }
        );
      }
      const { data: mem } = await supabase
        .from('memberships')
        .select('*')
        .eq('user_id', ctx.firebaseUser.uid)
        .maybeSingle();
      if (!mem) {
        return NextResponse.json({ error: 'No membership record found to renew.' }, { status: 404 });
      }
      if (!mem.renewal_enabled) {
        return NextResponse.json({ error: 'Renewal is currently disabled on this membership.' }, { status: 400 });
      }
      if (mem.status === 'pending_renewal') {
        return NextResponse.json(
          { error: 'A renewal request is already pending administrative approval.' },
          { status: 409 }
        );
      }
      if (!['active', 'expired'].includes(mem.status)) {
        return NextResponse.json(
          { error: 'Only active or expired memberships can request renewal.' },
          { status: 400 }
        );
      }

      const prevStatus = mem.status;
      await supabase
        .from('memberships')
        .update({ status: 'pending_renewal' })
        .eq('id', mem.id);

      await recordMembershipTransition(supabase, {
        userId: ctx.firebaseUser.uid,
        membershipId: mem.id,
        previousStatus: prevStatus,
        newStatus: 'pending_renewal',
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        reason: 'Member requested membership renewal',
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'membership_renewal_requested',
        entityType: 'memberships',
        entityId: mem.id,
        metadata: { previousStatus: prevStatus, memberCode: mem.member_code },
      });

      await notifySuperAdmins(supabase, {
        category: 'approval',
        title: 'Membership Renewal Request Pending',
        body: `${profile.full_name || ctx.firebaseUser.email} (${mem.member_code}) requested membership renewal.`,
        actionHref: '/admin/approvals',
        metadata: { userId: ctx.firebaseUser.uid, memberCode: mem.member_code },
      });
    }

    return NextResponse.json({ profile });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
