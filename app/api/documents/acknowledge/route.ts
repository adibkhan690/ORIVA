import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const ackSchema = z.object({
  documentId: z.string().uuid(),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const supabase = getSupabaseAdminClient();
    const isAdmin =
      ctx.role === 'super_admin' ||
      ctx.role === 'administrator' ||
      ctx.hasPermission('knowledge.edit');

    const documentId = req.nextUrl.searchParams.get('documentId') || '';

    if (isAdmin && documentId) {
      const [{ data: doc }, { data: acks }, { data: activeMembers }, { data: profiles }] =
        await Promise.all([
          supabase.from('documents').select('id, title, version_number, visibility, department_id').eq('id', documentId).maybeSingle(),
          supabase
            .from('document_acknowledgements')
            .select('*')
            .eq('document_id', documentId)
            .order('acknowledged_at', { ascending: false }),
          supabase.from('memberships').select('user_id, member_code').eq('status', 'active'),
          supabase.from('profiles').select('id, full_name, email'),
        ]);

      if (!doc) {
        return NextResponse.json({ error: 'Document not found.' }, { status: 404 });
      }

      const profileMap = new Map((profiles || []).map((p) => [p.id, p]));
      const currentVersion = Number(doc.version_number || 1);
      const currentAcks = (acks || []).filter((a) => a.document_version === currentVersion);
      const ackedUserSet = new Set(currentAcks.map((a) => a.user_id));

      let targetMembers = activeMembers || [];
      if (doc.visibility === 'department' && doc.department_id) {
        const { data: dm } = await supabase
          .from('department_members')
          .select('user_id')
          .eq('department_id', doc.department_id);
        const dmSet = new Set((dm || []).map((x) => x.user_id));
        targetMembers = targetMembers.filter((m) => dmSet.has(m.user_id));
      }

      const pendingUsers = targetMembers
        .filter((m) => !ackedUserSet.has(m.user_id))
        .map((m) => ({
          user_id: m.user_id,
          member_code: m.member_code,
          full_name: profileMap.get(m.user_id)?.full_name || m.user_id,
          email: profileMap.get(m.user_id)?.email || '',
        }));

      return NextResponse.json({
        document: doc,
        acknowledgedCount: currentAcks.length,
        targetCount: targetMembers.length,
        acknowledged: currentAcks.map((a) => ({
          ...a,
          profile: profileMap.get(a.user_id) || null,
        })),
        pendingUsers,
      });
    }

    const [{ data: myAcks }, { data: allAcks }] = await Promise.all([
      supabase
        .from('document_acknowledgements')
        .select('*')
        .eq('user_id', ctx.firebaseUser.uid)
        .order('acknowledged_at', { ascending: false }),
      isAdmin
        ? supabase.from('document_acknowledgements').select('document_id, document_version, user_id')
        : Promise.resolve({ data: [] as { document_id: string; document_version: number; user_id: string }[] }),
    ]);

    return NextResponse.json({
      myAcknowledgements: myAcks || [],
      allAcknowledgements: allAcks || [],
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
    const ctx = await requireAuth(req);
    const body = await req.json();
    const parsed = ackSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Valid document ID required.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const { data: doc } = await supabase
      .from('documents')
      .select('id, title, version_number')
      .eq('id', parsed.data.documentId)
      .maybeSingle();

    if (!doc) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 });
    }

    const version = Number(doc.version_number || 1);
    const { data: ack, error } = await supabase
      .from('document_acknowledgements')
      .upsert(
        {
          document_id: doc.id,
          document_version: version,
          user_id: ctx.firebaseUser.uid,
          acknowledged_at: new Date().toISOString(),
        },
        { onConflict: 'document_id,document_version,user_id' }
      )
      .select('*')
      .single();

    if (error) {
      return NextResponse.json({ error: 'Failed to record policy acknowledgement.' }, { status: 500 });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'document_acknowledged',
      entityType: 'documents',
      entityId: doc.id,
      metadata: { title: doc.title, documentVersion: version },
    });

    return NextResponse.json({ acknowledgement: ack });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
