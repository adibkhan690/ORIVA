import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const signedUrlSchema = z.object({
  bucket: z.enum(['application-documents', 'payment-receipts', 'org-documents']),
  path: z.string().min(3).max(400),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const body = await req.json();
    const parsed = signedUrlSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid storage request.' }, { status: 400 });
    }

    const { bucket, path } = parsed.data;
    if (path.includes('..')) {
      return NextResponse.json({ error: 'Invalid object path.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const isAdmin = ctx.role === 'super_admin' || ctx.role === 'administrator';

    if (bucket === 'application-documents') {
      const ownsFile = path.startsWith(`${ctx.firebaseUser.uid}/`);
      const canReview = isAdmin || ctx.permissions.includes('review_applications');
      if (!ownsFile && !canReview) {
        return NextResponse.json({ error: 'Unauthorized document access.' }, { status: 403 });
      }
    } else if (bucket === 'payment-receipts') {
      const canVerify = isAdmin || ctx.permissions.includes('verify_payments');
      if (!canVerify) {
        const { data: order } = await supabase
          .from('orders')
          .select('id, buyer_user_id, payments!inner(receipt_path)')
          .eq('buyer_user_id', ctx.firebaseUser.uid)
          .eq('payments.receipt_path', path)
          .maybeSingle();

        if (!order) {
          return NextResponse.json({ error: 'Unauthorized receipt access.' }, { status: 403 });
        }
      }
    } else if (bucket === 'org-documents') {
      const { data: doc } = await supabase
        .from('documents')
        .select('*')
        .eq('file_path', path)
        .maybeSingle();

      if (!doc) {
        return NextResponse.json({ error: 'Document record not found.' }, { status: 404 });
      }

      if (doc.visibility === 'admin' && !isAdmin) {
        return NextResponse.json({ error: 'Admin access required for this document.' }, { status: 403 });
      }
      if (
        doc.visibility === 'members' &&
        !['member', 'department_head', 'administrator', 'super_admin'].includes(ctx.role)
      ) {
        return NextResponse.json({ error: 'Member access required.' }, { status: 403 });
      }
      if (doc.visibility === 'department' && !isAdmin) {
        const { data: deptMember } = await supabase
          .from('department_members')
          .select('id')
          .eq('department_id', doc.department_id)
          .eq('user_id', ctx.firebaseUser.uid)
          .maybeSingle();
        if (!deptMember) {
          return NextResponse.json({ error: 'Department access required.' }, { status: 403 });
        }
      }
    }

    const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 120);
    if (error || !data) {
      return NextResponse.json({ error: 'Unable to generate download URL.' }, { status: 500 });
    }

    return NextResponse.json({ signedUrl: data.signedUrl });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
