import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { verifyFirebaseIdToken } from '@/lib/firebase/server-verify';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { checkSharedRateLimit, getClientIp } from '@/lib/rate-limit';

const createSupportSchema = z.object({
  requesterName: z.string().min(2).max(120),
  requesterEmail: z.string().email().max(160),
  category: z.enum(['general', 'membership', 'ticketing', 'payment', 'technical', 'governance']),
  subject: z.string().min(3).max(180),
  description: z.string().min(10).max(4000),
  priority: z.enum(['low', 'normal', 'high']).optional().default('normal'),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const supabase = getSupabaseAdminClient();
    const canManage =
      ctx.role === 'super_admin' ||
      ctx.role === 'administrator' ||
      ctx.hasPermission('support.edit');

    const scope = req.nextUrl.searchParams.get('scope');
    let query = supabase
      .from('support_requests')
      .select('*')
      .order('created_at', { ascending: false });

    if (!canManage || scope === 'mine') {
      query = query.eq('requester_user_id', ctx.firebaseUser.uid);
    }

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ error: 'Failed to load support requests.' }, { status: 500 });
    }
    return NextResponse.json({ requests: data || [] });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const rl = await checkSharedRateLimit(`support_create:${ip}`, 15, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many requests. Please wait a minute.' },
      {
        status: 429,
        headers: rl.retryAfterSeconds > 0 ? { 'Retry-After': String(rl.retryAfterSeconds) } : undefined,
      }
    );
  }

  try {
    const body = await req.json();
    const parsed = createSupportSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Please complete all support form fields.' }, { status: 400 });
    }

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

    const supabase = getSupabaseAdminClient();
    const ticketCode = `ORV-SUP-${new Date().getUTCFullYear()}-${crypto
      .randomBytes(2)
      .toString('hex')
      .toUpperCase()}`;

    const { data, error } = await supabase
      .from('support_requests')
      .insert({
        ticket_code: ticketCode,
        requester_user_id: uid,
        requester_name: parsed.data.requesterName.trim(),
        requester_email: parsed.data.requesterEmail.trim().toLowerCase(),
        category: parsed.data.category,
        subject: parsed.data.subject.trim(),
        description: parsed.data.description.trim(),
        priority: parsed.data.priority,
        status: 'open',
      })
      .select('*')
      .single();

    if (error || !data) {
      return NextResponse.json({ error: 'Unable to submit support request.' }, { status: 500 });
    }

    await writeAuditLog({
      actorUserId: uid,
      actorEmail: parsed.data.requesterEmail.trim().toLowerCase(),
      action: 'support_request_created',
      entityType: 'support_requests',
      entityId: data.id,
      metadata: { ticket_code: ticketCode, category: parsed.data.category },
    });

    return NextResponse.json({ request: data }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
