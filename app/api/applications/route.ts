import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const applicationSchema = z.object({
  id: z.string().uuid().optional(),
  fullName: z.string().min(2).max(120),
  phone: z.string().max(40).optional().default(''),
  preferredDepartmentId: z.string().uuid().nullable().optional(),
  motivation: z.string().min(10).max(4000),
  experienceSummary: z.string().max(4000).optional().default(''),
  documentPaths: z.array(z.string().max(300)).max(5).optional().default([]),
  action: z.enum(['save_draft', 'submit', 'withdraw']).default('submit'),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const supabase = getSupabaseAdminClient();
    const canReviewAll =
      ctx.role === 'super_admin' ||
      ctx.role === 'administrator' ||
      ctx.hasPermission('members.view') ||
      ctx.hasPermission('members.edit');

    const scope = req.nextUrl.searchParams.get('scope');
    let query = supabase
      .from('membership_applications')
      .select('*, department:departments(id, name, slug)')
      .order('created_at', { ascending: false });

    if (!canReviewAll || scope === 'mine') {
      query = query.eq('applicant_user_id', ctx.firebaseUser.uid);
    }

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ error: 'Unable to load applications.' }, { status: 500 });
    }
    return NextResponse.json({ applications: data || [] });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const body = await req.json();
    const parsed = applicationSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Please complete all required application fields.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const { action, id, fullName, phone, preferredDepartmentId, motivation, experienceSummary, documentPaths } =
      parsed.data;

    if (id) {
      const { data: existing } = await supabase
        .from('membership_applications')
        .select('*')
        .eq('id', id)
        .eq('applicant_user_id', ctx.firebaseUser.uid)
        .maybeSingle();

      if (!existing) {
        return NextResponse.json({ error: 'Application not found.' }, { status: 404 });
      }
      if (!['draft', 'submitted'].includes(existing.status)) {
        return NextResponse.json(
          { error: 'Applications currently under review or finalized cannot be edited.' },
          { status: 400 }
        );
      }

      const nextStatus =
        action === 'withdraw' ? 'withdrawn' : action === 'submit' ? 'submitted' : 'draft';

      const { data: updated, error } = await supabase
        .from('membership_applications')
        .update({
          full_name: fullName,
          phone,
          preferred_department_id: preferredDepartmentId || null,
          motivation,
          experience_summary: experienceSummary,
          document_paths: documentPaths,
          status: nextStatus,
          submitted_at: nextStatus === 'submitted' ? existing.submitted_at || new Date().toISOString() : existing.submitted_at,
        })
        .eq('id', id)
        .select('*, department:departments(id, name, slug)')
        .single();

      if (error) {
        return NextResponse.json({ error: 'Failed to update application.' }, { status: 500 });
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: `application_${nextStatus}`,
        entityType: 'membership_applications',
        entityId: updated.id,
      });

      return NextResponse.json({ application: updated });
    }

    const initialStatus = action === 'save_draft' ? 'draft' : 'submitted';
    const { data: created, error } = await supabase
      .from('membership_applications')
      .insert({
        applicant_user_id: ctx.firebaseUser.uid,
        full_name: fullName,
        email: ctx.firebaseUser.email.toLowerCase(),
        phone,
        preferred_department_id: preferredDepartmentId || null,
        motivation,
        experience_summary: experienceSummary,
        document_paths: documentPaths,
        status: initialStatus,
        submitted_at: initialStatus === 'submitted' ? new Date().toISOString() : null,
      })
      .select('*, department:departments(id, name, slug)')
      .single();

    if (error) {
      return NextResponse.json({ error: 'Failed to create membership application.' }, { status: 500 });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: `application_${initialStatus}`,
      entityType: 'membership_applications',
      entityId: created.id,
    });

    return NextResponse.json({ application: created }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
