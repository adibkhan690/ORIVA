import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, logUnauthorizedAccess, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { createNotificationsBulk } from '@/lib/notifications/server-notifications';
import { validateScopedCategoryInput } from '@/lib/validation/scoped-category';

const CATEGORY_ENUM = z.enum([
  'policy',
  'guideline',
  'sop',
  'training',
  'event_doc',
  'resource',
  'template',
  'report',
  'announcement',
]);

const DOC_PRESET_LABELS = [
  'Policy',
  'Guideline',
  'SOP / Procedure',
  'Training Material',
  'Event Documentation',
  'Resource',
  'Template',
  'Report',
  'Announcement Doc',
  'sop',
  'event_doc',
];

const docSchema = z.object({
  title: z.string().min(2).max(160),
  description: z.string().max(1000).optional().default(''),
  category: CATEGORY_ENUM.optional().default('resource'),
  customCategory: z.string().max(80).nullable().optional(),
  departmentId: z.string().uuid().nullable().optional(),
  visibility: z.enum(['public', 'members', 'department', 'admin']).default('members'),
  filePath: z.string().min(3).max(400),
  fileName: z.string().min(1).max(200),
  fileSizeBytes: z.number().int().min(0),
  mimeType: z.string().max(160),
  requiresAcknowledgement: z.boolean().optional().default(false),
  acknowledgementDeadline: z.string().max(40).nullable().optional(),
});

const newVersionSchema = z.object({
  id: z.string().uuid(),
  description: z.string().max(1000).optional(),
  requiresAcknowledgement: z.boolean().optional(),
  acknowledgementDeadline: z.string().max(40).nullable().optional(),
  filePath: z.string().min(3).max(400).optional(),
  fileName: z.string().min(1).max(200).optional(),
  fileSizeBytes: z.number().int().min(0).optional(),
  mimeType: z.string().max(160).optional(),
});

async function notifyDocumentAudience(
  supabase: ReturnType<typeof getSupabaseAdminClient>,
  doc: {
    id: string;
    title: string;
    visibility: string;
    department_id: string | null;
    version_number?: number;
    requires_acknowledgement?: boolean;
  },
  isNewVersion: boolean
) {
  let targetUserIds: string[] = [];
  if (doc.visibility === 'department' && doc.department_id) {
    const { data: dm } = await supabase
      .from('department_members')
      .select('user_id, status')
      .eq('department_id', doc.department_id);
    targetUserIds = (dm || [])
      .filter((r) => !r.status || r.status === 'active')
      .map((r) => r.user_id);
  } else if (doc.visibility === 'members' || doc.visibility === 'public') {
    const { data: mems } = await supabase
      .from('memberships')
      .select('user_id')
      .in('status', ['active', 'on_leave']);
    targetUserIds = (mems || []).map((m) => m.user_id);
  } else if (doc.visibility === 'admin') {
    const { data: admins } = await supabase
      .from('user_roles')
      .select('user_id')
      .in('role', ['administrator', 'super_admin']);
    targetUserIds = (admins || []).map((a) => a.user_id);
  }

  const uniqueIds = Array.from(new Set(targetUserIds));
  if (uniqueIds.length === 0) return;

  const ver = doc.version_number || 1;
  await createNotificationsBulk(
    supabase,
    uniqueIds.map((uid) => ({
      userId: uid,
      category: 'policy',
      title: isNewVersion
        ? `Updated Policy Version: ${doc.title} (v${ver})`
        : `Policy Acknowledgement Required: ${doc.title}`,
      body: doc.requires_acknowledgement
        ? `Please review and acknowledge ${doc.title} (v${ver}) in the Knowledge Base.`
        : `${doc.title} (v${ver}) has been published in the Knowledge Base.`,
      actionHref: '/dashboard/knowledge',
      metadata: { documentId: doc.id, versionNumber: ver },
    }))
  );
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const supabase = getSupabaseAdminClient();
    const isAdmin =
      ctx.role === 'super_admin' ||
      ctx.hasPermission('knowledge.edit') ||
      ctx.hasPermission('knowledge.manage');
    const isMember = ctx.hasPermission('knowledge.view');

    const [{ data: docs }, { data: deptMembers }, acksRes] = await Promise.all([
      supabase
        .from('documents')
        .select('*, department:departments(id, name)')
        .order('created_at', { ascending: false }),
      supabase
        .from('department_members')
        .select('department_id')
        .eq('user_id', ctx.firebaseUser.uid),
      supabase
        .from('document_acknowledgements')
        .select('document_id, document_version, acknowledged_at')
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

    return NextResponse.json({
      documents: visibleDocs,
      myAcknowledgements: acksRes.data || [],
    });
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
      requiredPermission: 'knowledge.create',
    });

    const body = await req.json();
    const parsed = docSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid document payload.' }, { status: 400 });
    }

    const d = parsed.data;
    const supabase = getSupabaseAdminClient();

    let validatedCustomCategory: string | null = null;
    if (d.customCategory && d.customCategory.trim()) {
      const catCheck = validateScopedCategoryInput({
        customCategory: d.customCategory,
        presetLabels: DOC_PRESET_LABELS,
      });
      if (!catCheck.valid) {
        return NextResponse.json(
          { error: catCheck.error || 'Invalid custom document category.' },
          { status: 400 }
        );
      }
      validatedCustomCategory = catCheck.value || null;
    }

    const insertObj: Record<string, unknown> = {
      title: d.title.trim(),
      description: d.description.trim(),
      category: validatedCustomCategory ? 'resource' : d.category,
      custom_category: validatedCustomCategory,
      department_id: d.departmentId || null,
      visibility: d.visibility,
      file_path: d.filePath,
      file_name: d.fileName,
      file_size_bytes: d.fileSizeBytes,
      mime_type: d.mimeType,
      uploaded_by: ctx.firebaseUser.uid,
      version_number: 1,
      requires_acknowledgement: d.requiresAcknowledgement,
      acknowledgement_deadline: d.acknowledgementDeadline
        ? new Date(d.acknowledgementDeadline).toISOString()
        : null,
    };

    let { data: created, error } = await supabase
      .from('documents')
      .insert(insertObj)
      .select('*, department:departments(id, name)')
      .single();

    if (error && error.code === '42703') {
      delete insertObj.custom_category;
      const retry = await supabase
        .from('documents')
        .insert(insertObj)
        .select('*, department:departments(id, name)')
        .single();
      created = retry.data;
      error = retry.error;
    }

    if (error || !created) {
      return NextResponse.json({ error: 'Failed to save document record.' }, { status: 500 });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'document_created',
      entityType: 'documents',
      entityId: created.id,
      metadata: {
        title: d.title,
        visibility: d.visibility,
        requiresAcknowledgement: d.requiresAcknowledgement,
      },
    });

    if (d.requiresAcknowledgement) {
      await notifyDocumentAudience(supabase, created, false);
    }

    return NextResponse.json({ document: created }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    if (
      ctx.role !== 'super_admin' &&
      !ctx.hasPermission('knowledge.edit') &&
      !ctx.hasPermission('knowledge.publish')
    ) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/admin/documents (PATCH)',
        reason: 'Missing knowledge.edit or knowledge.publish permission',
      });
      return NextResponse.json({ error: 'Access denied for updating document versions.' }, { status: 403 });
    }

    const body = await req.json();
    const parsed = newVersionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid version update payload.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const d = parsed.data;
    const { data: existing } = await supabase
      .from('documents')
      .select('*')
      .eq('id', d.id)
      .maybeSingle();

    if (!existing) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 });
    }

    const nextVersion = Number(existing.version_number || 1) + 1;
    const updateObj: Record<string, unknown> = {
      version_number: nextVersion,
      uploaded_by: ctx.firebaseUser.uid,
    };
    if (d.description !== undefined) updateObj.description = d.description.trim();
    if (d.requiresAcknowledgement !== undefined) {
      updateObj.requires_acknowledgement = d.requiresAcknowledgement;
    }
    if (d.acknowledgementDeadline !== undefined) {
      updateObj.acknowledgement_deadline = d.acknowledgementDeadline
        ? new Date(d.acknowledgementDeadline).toISOString()
        : null;
    }
    if (d.filePath) updateObj.file_path = d.filePath;
    if (d.fileName) updateObj.file_name = d.fileName;
    if (d.fileSizeBytes !== undefined) updateObj.file_size_bytes = d.fileSizeBytes;
    if (d.mimeType) updateObj.mime_type = d.mimeType;

    const { data: updated, error } = await supabase
      .from('documents')
      .update(updateObj)
      .eq('id', d.id)
      .select('*, department:departments(id, name)')
      .single();

    if (error) {
      return NextResponse.json({ error: 'Failed to publish new document version.' }, { status: 500 });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'document_version_published',
      entityType: 'documents',
      entityId: d.id,
      metadata: { title: updated.title, versionNumber: nextVersion },
    });

    await notifyDocumentAudience(supabase, updated, true);

    return NextResponse.json({ document: updated });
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
      requiredPermission: 'knowledge.delete',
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
