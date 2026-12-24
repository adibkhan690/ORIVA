import { NextRequest, NextResponse } from 'next/server';
import { buildEventIcsCalendar } from '@/lib/integrations/calendar-ics';
import { checkSharedRateLimit, getClientIp } from '@/lib/rate-limit';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

/**
 * GET /api/calendar/ics?eventId=<uuid>&method=PUBLISH|CANCEL
 * Streams a real downloadable RFC 5545 .ics calendar file for any published ORIVA event.
 */
export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  const rl = await checkSharedRateLimit(`calendar_ics:${ip}`, 40, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many calendar export requests. Please wait briefly.' },
      {
        status: 429,
        headers: rl.retryAfterSeconds > 0 ? { 'Retry-After': String(rl.retryAfterSeconds) } : undefined,
      }
    );
  }

  try {
    const eventId = req.nextUrl.searchParams.get('eventId') || req.nextUrl.searchParams.get('slug');
    const methodParam = req.nextUrl.searchParams.get('method') === 'CANCEL' ? 'CANCEL' : 'PUBLISH';

    if (!eventId) {
      return NextResponse.json({ error: 'Provide eventId or slug query parameter.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(eventId);
    const { data: ev, error } = await supabase
      .from('events')
      .select('id, slug, title, description, venue_name, start_at, end_at, is_published')
      .eq(isUuid ? 'id' : 'slug', eventId)
      .maybeSingle();

    if (error || !ev || !ev.is_published) {
      return NextResponse.json({ error: 'Published event not found.' }, { status: 404 });
    }

    const baseUrl = process.env.NEXT_PUBLIC_APP_URL?.trim() || '';
    const ics = buildEventIcsCalendar({
      id: ev.id,
      title: ev.title,
      description: ev.description || '',
      location: ev.venue_name || 'ORIVA Venue',
      startAt: ev.start_at,
      endAt: ev.end_at,
      timezone: 'Asia/Dhaka',
      method: methodParam,
      url: baseUrl ? `${baseUrl.replace(/\/$/, '')}/events/${ev.slug}` : undefined,
      organizerEmail: 'contact@oriva.org',
    });

    const safeFile = String(ev.slug || 'oriva-event').replace(/[^a-zA-Z0-9_-]/g, '');

    return new NextResponse(ics, {
      status: 200,
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': `attachment; filename="${safeFile}.ics"`,
        'Cache-Control': 'public, max-age=300',
      },
    });
  } catch (err) {
    console.error('Calendar ICS export error:', err);
    return NextResponse.json({ error: 'Unable to export calendar invite.' }, { status: 500 });
  }
}
