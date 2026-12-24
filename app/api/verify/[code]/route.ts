import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { isSupabaseServerConfigured } from '@/lib/env';
import { checkSharedRateLimit, getClientIp } from '@/lib/rate-limit';
import { isValidVerificationCode, safeDecodeUriComponent } from '@/lib/security/input';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  const ip = getClientIp(req);
  const rl = await checkSharedRateLimit(`verify_public:${ip}`, 40, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many verification checks.' },
      {
        status: 429,
        headers: rl.retryAfterSeconds > 0 ? { 'Retry-After': String(rl.retryAfterSeconds) } : undefined,
      }
    );
  }

  if (!isSupabaseServerConfigured()) {
    return NextResponse.json({ error: 'Verification service not configured yet.' }, { status: 503 });
  }

  const { code } = await context.params;
  const decodedRaw = safeDecodeUriComponent(code);
  if (decodedRaw === null) {
    return NextResponse.json({ found: false, error: 'Malformed verification code.' }, { status: 400 });
  }
  const decoded = decodedRaw.trim();
  if (!isValidVerificationCode(decoded)) {
    return NextResponse.json({ found: false, error: 'Invalid verification code format.' }, { status: 400 });
  }
  const supabase = getSupabaseAdminClient();

  if (decoded.startsWith('ORV-MEM-')) {
    const { data: membership } = await supabase
      .from('memberships')
      .select(
        'member_code, status, digital_id_status, on_hold_started_at, hold_expires_at, retired_at, tier, joined_at, expires_at, user_id'
      )
      .eq('member_code', decoded)
      .maybeSingle();

    if (!membership) {
      return NextResponse.json(
        { found: false, type: 'member', error: 'Digital ORIVA ID not found.' },
        { status: 404 }
      );
    }

    const [{ data: profile }, { data: depts }] = await Promise.all([
      supabase
        .from('profiles')
        .select('full_name, organization_title, avatar_url')
        .eq('id', membership.user_id)
        .maybeSingle(),
      supabase
        .from('department_members')
        .select('role_title, status, department:departments(name, slug, status)')
        .eq('user_id', membership.user_id),
    ]);

    const holdExpired = Boolean(
      membership.hold_expires_at && new Date(membership.hold_expires_at).getTime() <= Date.now()
    );
    const effectiveDigitalIdStatus =
      membership.digital_id_status === 'retired' || holdExpired
        ? 'retired'
        : membership.digital_id_status ||
          (membership.status === 'on_leave'
            ? 'on_leave'
            : membership.status === 'former_member'
              ? 'on_hold'
              : 'active');

    const activeDepts = (depts || []).filter((d) => {
      const dmStatus = (d as { status?: string }).status || 'active';
      const deptObj = d.department as { name?: string; status?: string } | null;
      return dmStatus !== 'ended' && (!deptObj?.status || deptObj.status === 'active');
    });

    // Strictly expose ONLY non-sensitive public verification fields (no email, Instagram, phone, or private docs)
    return NextResponse.json({
      found: true,
      type: 'member',
      verification: {
        memberCode: membership.member_code,
        status: membership.status,
        digitalIdStatus: effectiveDigitalIdStatus,
        onHoldStartedAt: membership.on_hold_started_at || null,
        holdExpiresAt: membership.hold_expires_at || null,
        retiredAt: membership.retired_at || null,
        tier: membership.tier,
        joinedAt: membership.joined_at,
        expiresAt: membership.expires_at,
        fullName: profile?.full_name || 'ORIVA Member',
        title: profile?.organization_title || 'Member',
        avatarUrl: profile?.avatar_url || '',
        departments: activeDepts.map((d) => ({
          roleTitle: d.role_title,
          name: (d.department as { name?: string } | null)?.name || '',
        })),
      },
    });
  }

  const { data: byNumber } = await supabase
    .from('tickets')
    .select(
      'ticket_number, status, issued_at, holder_name, event:events(title, start_at, venue_name), ticket_type:ticket_types(name)'
    )
    .eq('ticket_number', decoded)
    .maybeSingle();

  const ticket =
    byNumber ||
    (
      await supabase
        .from('tickets')
        .select(
          'ticket_number, status, issued_at, holder_name, event:events(title, start_at, venue_name), ticket_type:ticket_types(name)'
        )
        .eq('qr_token', decoded)
        .maybeSingle()
    ).data;

  if (!ticket) {
    return NextResponse.json(
      { found: false, type: 'ticket', error: 'Verification code not found.' },
      { status: 404 }
    );
  }

  return NextResponse.json({
    found: true,
    type: 'ticket',
    verification: {
      ticketNumber: ticket.ticket_number,
      status: ticket.status,
      holderName: ticket.holder_name,
      issuedAt: ticket.issued_at,
      event: ticket.event,
      ticketType: ticket.ticket_type,
    },
  });
}
