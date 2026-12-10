import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { isSupabaseServerConfigured } from '@/lib/env';
import { checkRateLimit } from '@/lib/rate-limit';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  const ip = req.headers.get('x-forwarded-for') || 'unknown';
  const rl = checkRateLimit(`verify_public:${ip}`, 40, 60_000);
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Too many verification checks.' }, { status: 429 });
  }

  if (!isSupabaseServerConfigured()) {
    return NextResponse.json({ error: 'Verification service not configured yet.' }, { status: 503 });
  }

  const { code } = await context.params;
  const decoded = decodeURIComponent(code).trim();
  const supabase = getSupabaseAdminClient();

  if (decoded.startsWith('ORV-MEM-')) {
    const { data: membership } = await supabase
      .from('memberships')
      .select('member_code, status, tier, joined_at, expires_at, user_id')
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
        .select('role_title, department:departments(name, slug)')
        .eq('user_id', membership.user_id),
    ]);

    // Strictly expose ONLY non-sensitive public verification fields (no email, WhatsApp, Instagram, phone, or private docs)
    return NextResponse.json({
      found: true,
      type: 'member',
      verification: {
        memberCode: membership.member_code,
        status: membership.status,
        tier: membership.tier,
        joinedAt: membership.joined_at,
        expiresAt: membership.expires_at,
        fullName: profile?.full_name || 'ORIVA Member',
        title: profile?.organization_title || 'Member',
        avatarUrl: profile?.avatar_url || '',
        departments: (depts || []).map((d) => ({
          roleTitle: d.role_title,
          name: (d.department as { name?: string } | null)?.name || '',
        })),
      },
    });
  }

  const { data: ticket } = await supabase
    .from('tickets')
    .select(
      'ticket_number, status, issued_at, holder_name, event:events(title, start_at, venue_name), ticket_type:ticket_types(name)'
    )
    .or(`ticket_number.eq.${decoded},qr_token.eq.${decoded}`)
    .maybeSingle();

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
