import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { verifyFirebaseIdToken } from '@/lib/firebase/server-verify';
import { loadUserGovernanceData } from '@/lib/auth/server-auth';
import { hasEffectivePermission } from '@/lib/permissions';
import { checkSharedRateLimit, getClientIp } from '@/lib/rate-limit';
import { extensionForMime, isValidUuid } from '@/lib/security/input';
import {
  evaluateUploadSecurity,
  inspectUploadedFileContent,
} from '@/lib/integrations/file-security';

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
  const ip = getClientIp(req);
  const rl = await checkSharedRateLimit(`storage_upload:${ip}`, 25, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Upload rate limit exceeded.' },
      {
        status: 429,
        headers: rl.retryAfterSeconds > 0 ? { 'Retry-After': String(rl.retryAfterSeconds) } : undefined,
      }
    );
  }

  try {
    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      return NextResponse.json(
        { error: 'Expected a valid multipart/form-data upload request.' },
        { status: 400 }
      );
    }
    const bucket = String(formData.get('bucket') || '');
    const file = formData.get('file');
    const orderId = String(formData.get('orderId') || '');
    const buyerEmail = String(formData.get('buyerEmail') || '').trim().toLowerCase();
    const altText = String(formData.get('altText') || '').trim().slice(0, 240);
    const mediaCategory = String(formData.get('category') || 'general').trim().slice(0, 60);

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
    let userEmail = '';
    const authHeader = req.headers.get('authorization') || '';
    if (authHeader.startsWith('Bearer ')) {
      try {
        const fbUser = await verifyFirebaseIdToken(authHeader.slice(7).trim());
        if (fbUser.emailVerified) {
          uid = fbUser.uid;
          userEmail = fbUser.email || '';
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
        if (!orderId || !isValidUuid(orderId)) {
          return NextResponse.json({ error: 'Valid Order ID is required for receipt uploads.' }, { status: 400 });
        }
        const orderRl = await checkSharedRateLimit(`storage_upload_order:${orderId}`, 10, 60_000);
        if (!orderRl.allowed) {
          return NextResponse.json({ error: 'Too many uploads for this order. Please wait.' }, { status: 429 });
        }
        const { data: order } = await supabase
          .from('orders')
          .select('id, buyer_user_id, buyer_email, status')
          .eq('id', orderId)
          .maybeSingle();

        if (!order) {
          return NextResponse.json({ error: 'Order not found.' }, { status: 404 });
        }
        if (order.status === 'verified' || order.status === 'cancelled') {
          return NextResponse.json(
            { error: 'Receipts cannot be uploaded for verified or cancelled orders.' },
            { status: 400 }
          );
        }
        const authorized = order.buyer_user_id
          ? Boolean(uid && order.buyer_user_id === uid)
          : Boolean(buyerEmail && order.buyer_email.toLowerCase() === buyerEmail);
        if (!authorized) {
          return NextResponse.json({ error: 'Unauthorized receipt upload.' }, { status: 403 });
        }
      }
    } else if (bucket === 'application-documents' || bucket === 'profile-avatars' || bucket === 'task-proofs') {
      if (!uid) {
        return NextResponse.json({ error: 'Sign in with verified email to upload files.' }, { status: 401 });
      }
    } else {
      // org-documents & public-assets require authorized governance/RBAC permission
      if (!uid) {
        return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
      }
      const gov = await loadUserGovernanceData(uid);
      if (
        gov.isDeletedTombstoned ||
        gov.profile?.account_status === 'suspended' ||
        gov.accountState.restrictionStatus !== 'normal'
      ) {
        return NextResponse.json(
          { error: 'Account standing does not permit organizational file uploads.' },
          { status: 403 }
        );
      }
      const isWebsitePurpose = bucket === 'public-assets' && purpose === 'website-media';
      const allowed =
        gov.role === 'super_admin' ||
        (isWebsitePurpose
          ? hasEffectivePermission(gov.role, gov.effectivePermissions, 'website.media') ||
            hasEffectivePermission(gov.role, gov.effectivePermissions, 'website.edit')
          : ['administrator', 'department_head'].includes(gov.role) ||
            hasEffectivePermission(gov.role, gov.effectivePermissions, 'manage_documents') ||
            hasEffectivePermission(gov.role, gov.effectivePermissions, 'manage_events') ||
            hasEffectivePermission(gov.role, gov.effectivePermissions, 'knowledge.create') ||
            hasEffectivePermission(gov.role, gov.effectivePermissions, 'events.create') ||
            hasEffectivePermission(gov.role, gov.effectivePermissions, 'events.edit') ||
            hasEffectivePermission(gov.role, gov.effectivePermissions, 'website.media') ||
            hasEffectivePermission(gov.role, gov.effectivePermissions, 'website.edit'));

      if (!allowed) {
        return NextResponse.json({ error: 'Administrative or website media permission required.' }, { status: 403 });
      }
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const inspection = inspectUploadedFileContent({
      bytes: new Uint8Array(buffer),
      declaredMime: file.type,
      fileName: file.name,
    });
    if (!inspection.valid || !inspection.detectedMime) {
      return NextResponse.json(
        { error: inspection.reason || 'Uploaded file failed content safety validation.' },
        { status: 400 }
      );
    }

    const safeExt = extensionForMime(inspection.detectedMime);
    const folder =
      bucket === 'public-assets' && purpose === 'website-media'
        ? `website/${uid}`
        : uid || orderId || 'shared';
    const objectPath = `${folder}/${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${safeExt}`;

    const { error: uploadErr } = await supabase.storage
      .from(bucket)
      .upload(objectPath, buffer, {
        contentType: inspection.detectedMime,
        upsert: false,
      });

    if (uploadErr) {
      console.error('Supabase storage upload error:', uploadErr.message);
      return NextResponse.json({ error: 'Storage upload failed. Please try again.' }, { status: 500 });
    }

    const scanOutcome = await evaluateUploadSecurity({
      bucket,
      objectPath,
      fileName: file.name,
      detectedMime: inspection.detectedMime,
      sizeBytes: file.size,
      sha256: inspection.sha256,
      getBytes: async () => new Uint8Array(buffer),
    });

    const { error: scanRecordErr } = await supabase
      .from('file_scan_records')
      .upsert(
        {
          bucket,
          object_path: objectPath,
          uploaded_by: uid,
          original_filename: file.name,
          declared_mime: file.type,
          detected_mime: inspection.detectedMime,
          file_size_bytes: file.size,
          sha256_hash: inspection.sha256,
          scan_status: scanOutcome.status,
          scanner_name: scanOutcome.scannerName,
          quarantined_reason: scanOutcome.reason || null,
          scanned_at: scanOutcome.antivirusVerified ? new Date().toISOString() : null,
        },
        { onConflict: 'bucket,object_path' }
      );

    const isPrivateBucket = bucket !== 'public-assets' && bucket !== 'profile-avatars';
    if (scanRecordErr && scanRecordErr.code !== '42P01') {
      console.error('Failed to persist file_scan_records entry:', scanRecordErr.message);
      if (isPrivateBucket) {
        await supabase.storage.from(bucket).remove([objectPath]).catch(() => undefined);
        return NextResponse.json(
          { error: 'Unable to record file security status. Upload rolled back safely.' },
          { status: 500 }
        );
      }
    }

    if (scanOutcome.status === 'infected' || scanOutcome.quarantined) {
      await supabase.storage.from(bucket).remove([objectPath]).catch(() => undefined);
      return NextResponse.json(
        { error: scanOutcome.reason || 'Upload rejected and quarantined by security scan.' },
        { status: 400 }
      );
    }

    const isPublic = bucket === 'public-assets' || bucket === 'profile-avatars';
    let publicUrl = '';
    if (isPublic) {
      const { data } = supabase.storage.from(bucket).getPublicUrl(objectPath);
      publicUrl = data.publicUrl;
    }

    let mediaAsset = null;
    if (bucket === 'public-assets' && purpose === 'website-media' && publicUrl) {
      const { data: insertedAsset } = await supabase
        .from('site_media_assets')
        .insert({
          bucket,
          storage_path: objectPath,
          public_url: publicUrl,
          file_name: file.name,
          mime_type: inspection.detectedMime,
          file_size_bytes: file.size,
          alt_text: altText || file.name.replace(/\.[^.]+$/, ''),
          category: mediaCategory || 'general',
          uploaded_by: uid,
          uploaded_by_email: userEmail,
        })
        .select('*')
        .maybeSingle();
      mediaAsset = insertedAsset || null;
    }

    return NextResponse.json({
      bucket,
      path: objectPath,
      publicUrl,
      fileName: file.name,
      fileSizeBytes: file.size,
      mimeType: inspection.detectedMime,
      sha256: inspection.sha256,
      fileValidation: 'passed',
      scanStatus: scanOutcome.status,
      antivirusVerified: scanOutcome.antivirusVerified,
      asset: mediaAsset,
    });
  } catch (err) {
    console.error('Upload error:', err);
    return NextResponse.json({ error: 'Server error during file upload.' }, { status: 500 });
  }
}
