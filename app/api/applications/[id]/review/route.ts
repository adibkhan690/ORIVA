import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const reviewSchema = z.object({
  decision: z.enum(['under_review', 'approved', 'rejected']),
  reviewNotes: z.string().max(2000).optional().default(''),
  tier: z.string().max(60).optional().default('Standard Member'),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireAuth(req, {
      allowedRoles: ['administrator', 'super_admin'],
      requiredPermission: 'review_applications',
    });

    const { id } = await context.params;
    const body = await req.json();
    const parsed = reviewSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid review decision payload.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const { data: app, error: fetchErr } = await supabase
      .from('membership_applications')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr || !app) {
      return NextResponse.json({ error: 'Application not found.' }, { status: 404 });
    }

    if (app.status === 'withdrawn') {
      return NextResponse.json({ error: 'Withdrawn applications cannot be reviewed.' }, { status: 400 });
    }

    const now = new Date().toISOString();
    const { data: updatedApp, error: updateErr } = await supabase
      .from('membership_applications')
      .update({
        status: parsed.data.decision,
        review_notes: parsed.data.reviewNotes,
        reviewed_by: ctx.firebaseUser.uid,
        reviewed_at: now,
      })
      .eq('id', id)
      .select('*')
      .single();

    if (updateErr) {
      return NextResponse.json({ error: 'Failed to update application status.' }, { status: 500 });
    }

    if (parsed.data.decision === 'approved') {
      // Check if membership already exists
      const { data: existingMembership } = await supabase
        .from('memberships')
        .select('*')
        .eq('user_id', app.applicant_user_id)
        .maybeSingle();

      if (!existingMembership) {
        const year = new Date().getUTCFullYear();
        const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
        const memberCode = `ORV-MEM-${year}-${suffix}`;
        const expiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();

        await supabase.from('memberships').insert({
          user_id: app.applicant_user_id,
          member_code: memberCode,
          status: 'active',
          tier: parsed.data.tier,
          joined_at: now,
          expires_at: expiresAt,
          renewal_enabled: true,
          approved_by: ctx.firebaseUser.uid,
        });
      } else {
        await supabase
          .from('memberships')
          .update({ status: 'active', approved_by: ctx.firebaseUser.uid })
          .eq('id', existingMembership.id);
      }

      // Only promote applicant or guest_customer to member; NEVER elevate or downgrade privileged roles
      const { data: currentRoleRow } = await supabase
        .from('user_roles')
        .select('role')
        .eq('user_id', app.applicant_user_id)
        .maybeSingle();

      if (!currentRoleRow || ['public_visitor', 'applicant', 'guest_customer'].includes(currentRoleRow.role)) {
        await supabase.from('user_roles').upsert(
          {
            user_id: app.applicant_user_id,
            role: 'member',
            assigned_by: ctx.firebaseUser.uid,
          },
          { onConflict: 'user_id' }
        );
      }

      // Assign to preferred department if chosen
      if (app.preferred_department_id) {
        await supabase.from('department_members').upsert(
          {
            department_id: app.preferred_department_id,
            user_id: app.applicant_user_id,
            role_title: 'Member',
          },
          { onConflict: 'department_id,user_id' }
        );
      }
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: `application_${parsed.data.decision}`,
      entityType: 'membership_applications',
      entityId: id,
      metadata: {
        applicant_user_id: app.applicant_user_id,
        review_notes: parsed.data.reviewNotes,
      },
    });

    return NextResponse.json({ application: updatedApp });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
