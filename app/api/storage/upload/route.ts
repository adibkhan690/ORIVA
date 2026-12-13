import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { verifyFirebaseIdToken } from '@/lib/firebase/server-verify';
import { checkRateLimit } from '@/lib/rate-limit';

const ALLOWED_BUCKETS = new Set([
  'application-documents',
  'payment-receipts',
  'profile-avatars',
  'public-assets',
  'org-documents',
  'task-proofs',
]);

const BUCKET_RULES: Record<string, { maxBytes: number; mimes: string[] }> = {
  'application-documents': {
    maxBytes: 10 * 1024 * 1024,
    mimes: [
      'application/pdf',
      'image/jpeg',
      'image/png',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ],
  },
  'payment-receipts': {
    maxBytes: 5 * 1024 * 1024,
    mimes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
  },
  'profile-avatars': {
    maxBytes: 2 * 1024 * 1024,
    mimes: ['image/jpeg', 'image/png', 'image/webp'],
  },
  'public-assets': {
    maxBytes: 5 * 1024 * 1024,
    mimes: ['image/jpeg', 'image/png', 'image/webp'],
  },
  'org-documents': {
    maxBytes: 15 * 1024 * 1024,
    mimes: [
      'application/pdf',
      'image/jpeg',
      'image/png',
      'text/plain',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ],
  },
  'task-proofs': {
    maxBytes: 6 * 1024 * 1024,
    mimes: ['image/jpeg', 'image/png', 'image/webp'],
  },
};

export async function POST(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for') || 'unknown';
  const rl = checkRateLimit(`storage_upload:${ip}`, 25, 60_000);
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Upload rate limit exceeded.' }, { status: 429 });
  }

  try {
    const formData = await req.formData();
    const bucket = String(formData.get('bucket') || '');
    const file = formData.get('file');
    const orderId = String(formData.get('orderId') || '');
    const buyerEmail = String(formData.get('buyerEmail') || '').trim().toLowerCase();

    if (!ALLOWED_BUCKETS.has(bucket)) {
      return NextResponse.json({ error: 'Invalid target storage bucket.' }, { status: 400 });
    }

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No file attached.' }, { status: 400 });
    }

    const rule = BUCKET_RULES[bucket];
    if (file.size > rule.maxBytes) {
      return NextResponse.json(
        { error: `File exceeds maximum size of ${Math.round(rule.maxBytes / (1024 * 1024))} MB.` },
        { status: 400 }
      );
    }

    if (!rule.mimes.includes(file.type)) {
      return NextResponse.json(
        { error: `Unsupported file type (${file.type || 'unknown'}).` },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();

    let uid: string | null = null;
    const authHeader = req.headers.get('authorization') || '';
    if (authHeader.startsWith('Bearer ')) {
      try {
        const fbUser = await verifyFirebaseIdToken(authHeader.slice(7).trim());
        if (fbUser.emailVerified) {
          uid = fbUser.uid;
        }
      } catch {
        uid = null;
      }
    }

    const purpose = String(formData.get('purpose') || '');
    // Enforce bucket authorization
    if (bucket === 'payment-receipts') {
      if (purpose === 'membership-payment') {
        if (!uid) {
          return NextResponse.json(
            { error: 'Sign in with verified email to upload membership payment receipts.' },
            { status: 401 }
          );
        }
      } else {
        if (!orderId) {
          return NextResponse.json({ error: 'Order ID is required for receipt uploads.' }, { status: 400 });
        }
        const { data: order } = await supabase
          .from('orders')
          .select('id, buyer_user_id, buyer_email')
          .eq('id', orderId)
          .maybeSingle();

        if (!order) {
          return NextResponse.json({ error: 'Order not found.' }, { status: 404 });
        }
        const authorized =
          (uid && order.buyer_user_id === uid) ||
          (buyerEmail && order.buyer_email.toLowerCase() === buyerEmail);
        if (!authorized) {
          return NextResponse.json({ error: 'Unauthorized receipt upload.' }, { status: 403 });
        }
      }
    } else if (bucket === 'application-documents' || bucket === 'profile-avatars' || bucket === 'task-proofs') {
      if (!uid) {
        return NextResponse.json({ error: 'Sign in with verified email to upload files.' }, { status: 401 });
      }
    } else {
      // org-documents & public-assets require department_head, administrator, or super_admin
      if (!uid) {
        return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
      }
      const { data: roleRow } = await supabase
        .from('user_roles')
        .select('role, granted_permissions')
        .eq('user_id', uid)
        .maybeSingle();

      const allowed =
        roleRow &&
        (['super_admin', 'administrator', 'department_head'].includes(roleRow.role) ||
          (roleRow.granted_permissions || []).includes('manage_documents') ||
          (roleRow.granted_permissions || []).includes('manage_events'));

      if (!allowed) {
        return NextResponse.json({ error: 'Administrative permission required.' }, { status: 403 });
      }
    }

    const safeExt = (file.name.split('.').pop() || 'bin').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
    const folder = uid || orderId || 'shared';
    const objectPath = `${folder}/${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${safeExt}`;

    const buffer = Buffer.from(await file.arrayBuffer());
    const { error: uploadErr } = await supabase.storage
      .from(bucket)
      .upload(objectPath, buffer, {
        contentType: file.type,
        upsert: false,
      });

    if (uploadErr) {
      return NextResponse.json({ error: 'Storage upload failed: ' + uploadErr.message }, { status: 500 });
    }

    const isPublic = bucket === 'public-assets' || bucket === 'profile-avatars';
    let publicUrl = '';
    if (isPublic) {
      const { data } = supabase.storage.from(bucket).getPublicUrl(objectPath);
      publicUrl = data.publicUrl;
    }

    return NextResponse.json({
      bucket,
      path: objectPath,
      publicUrl,
      fileName: file.name,
      fileSizeBytes: file.size,
      mimeType: file.type,
    });
  } catch (err) {
    console.error('Upload error:', err);
    return NextResponse.json({ error: 'Server error during file upload.' }, { status: 500 });
  }
}
