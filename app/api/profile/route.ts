import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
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
      const { data: mem } = await supabase
        .from('memberships')
        .select('*')
        .eq('user_id', ctx.firebaseUser.uid)
        .maybeSingle();
      if (mem && mem.renewal_enabled) {
        await supabase
          .from('memberships')
          .update({ status: 'pending_renewal' })
          .eq('id', mem.id);
        await writeAuditLog({
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          action: 'membership_renewal_requested',
          entityType: 'memberships',
          entityId: mem.id,
        });
      }
    }

    return NextResponse.json({ profile });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
