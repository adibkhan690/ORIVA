import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { isValidUuid } from '@/lib/security/input';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const updateSupportSchema = z.object({
  status: z.enum(['open', 'in_progress', 'resolved', 'closed']).optional(),
  priority: z.enum(['low', 'normal', 'high']).optional(),
  assignedTo: z.string().max(160).nullable().optional(),
  resolutionNotes: z.string().max(2000).optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireAuth(req);
    const canManageSupport =
      ctx.role === 'super_admin' ||
      ctx.role === 'administrator' ||
      ctx.hasPermission('support.edit') ||
      ctx.hasPermission('manage_support');
    if (!canManageSupport) {
      return NextResponse.json(
        { error: 'Support management permissions are required to update tickets.' },
        { status: 403 }
      );
    }

    const { id } = await context.params;
    if (!isValidUuid(id)) {
      return NextResponse.json({ error: 'Invalid support request identifier.' }, { status: 400 });
    }
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }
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

    if (Object.keys(updateData).length === 0) {
      return NextResponse.json({ error: 'No fields provided to update.' }, { status: 400 });
    }

    const { data, error } = await supabase
      .from('support_requests')
      .update(updateData)
      .eq('id', id)
      .select('*')
      .maybeSingle();

    if (error) {
      return NextResponse.json({ error: 'Unable to update support request.' }, { status: 500 });
    }
    if (!data) {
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
