import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const docSchema = z.object({
  title: z.string().min(2).max(160),
  description: z.string().max(1000).optional().default(''),
  category: z.enum(['policy', 'guideline', 'resource', 'template', 'report']),
  departmentId: z.string().uuid().nullable().optional(),
  visibility: z.enum(['public', 'members', 'department', 'admin']).default('members'),
  filePath: z.string().min(3).max(400),
  fileName: z.string().min(1).max(200),
  fileSizeBytes: z.number().int().min(0),
  mimeType: z.string().max(160),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const supabase = getSupabaseAdminClient();
    const isAdmin =
      ctx.role === 'super_admin' ||
      ctx.role === 'administrator' ||
      ctx.hasPermission('knowledge.edit');
    const isMember =
      ['member', 'department_head', 'administrator', 'super_admin'].includes(ctx.role) ||
      ctx.hasPermission('knowledge.view');

    const [{ data: docs }, { data: deptMembers }] = await Promise.all([
      supabase
        .from('documents')
        .select('*, department:departments(id, name)')
        .order('created_at', { ascending: false }),
      supabase
        .from('department_members')
        .select('department_id')
        .eq('user_id', ctx.firebaseUser.uid),
    ]);

    const myDeptIds = new Set((deptMembers || []).map((d) => d.department_id));

    const visibleDocs = (docs || []).filter((doc) => {
      if (isAdmin) return true;
      if (doc.visibility === 'public') return true;
      if (doc.visibility === 'members' && isMember) return true;
      if (doc.visibility === 'department' && doc.department_id && myDeptIds.has(doc.department_id)) {
        return true;
      }
      return false;
    });

    return NextResponse.json({ documents: visibleDocs });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, {
      allowedRoles: ['department_head', 'administrator', 'super_admin'],
      requiredPermission: 'manage_documents',
    });

    const body = await req.json();
    const parsed = docSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid document payload.' }, { status: 400 });
    }

    const d = parsed.data;
    const supabase = getSupabaseAdminClient();

    const { data: created, error } = await supabase
      .from('documents')
      .insert({
        title: d.title,
        description: d.description,
        category: d.category,
        department_id: d.departmentId || null,
        visibility: d.visibility,
        file_path: d.filePath,
        file_name: d.fileName,
        file_size_bytes: d.fileSizeBytes,
        mime_type: d.mimeType,
        uploaded_by: ctx.firebaseUser.uid,
      })
      .select('*, department:departments(id, name)')
      .single();

    if (error) {
      return NextResponse.json({ error: 'Failed to save document record.' }, { status: 500 });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'document_created',
      entityType: 'documents',
      entityId: created.id,
      metadata: { title: d.title, visibility: d.visibility },
    });

    return NextResponse.json({ document: created }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, {
      allowedRoles: ['administrator', 'super_admin'],
      requiredPermission: 'manage_documents',
    });

    const id = req.nextUrl.searchParams.get('id');
    if (!id) {
      return NextResponse.json({ error: 'Document ID required.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const { data: doc } = await supabase.from('documents').select('*').eq('id', id).maybeSingle();
    if (!doc) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 });
    }

    if (doc.file_path) {
      await supabase.storage.from('org-documents').remove([doc.file_path]);
    }
    await supabase.from('documents').delete().eq('id', id);

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'document_deleted',
      entityType: 'documents',
      entityId: id,
      metadata: { title: doc.title },
    });

    return NextResponse.json({ deleted: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
