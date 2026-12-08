import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const updateSupportSchema = z.object({
  status: z.enum(['open', 'in_progress', 'resolved', 'closed']).optional(),
  priority: z.enum(['low', 'normal', 'high']).optional(),
  assignedTo: z.string().nullable().optional(),
  resolutionNotes: z.string().max(2000).optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireAuth(req, {
      allowedRoles: ['administrator', 'super_admin'],
      requiredPermission: 'manage_support',
    });
    const { id } = await context.params;
    const body = await req.json();
    const parsed = updateSupportSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid update payload.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const updateData: Record<string, unknown> = {};
    if (parsed.data.status !== undefined) updateData.status = parsed.data.status;
    if (parsed.data.priority !== undefined) updateData.priority = parsed.data.priority;
    if (parsed.data.assignedTo !== undefined) updateData.assigned_to = parsed.data.assignedTo;
    if (parsed.data.resolutionNotes !== undefined) {
      updateData.resolution_notes = parsed.data.resolutionNotes;
    }

    const { data, error } = await supabase
      .from('support_requests')
      .update(updateData)
      .eq('id', id)
      .select('*')
      .single();

    if (error || !data) {
      return NextResponse.json({ error: 'Support request not found.' }, { status: 404 });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'support_request_updated',
      entityType: 'support_requests',
      entityId: id,
      metadata: updateData,
    });

    return NextResponse.json({ request: data });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
