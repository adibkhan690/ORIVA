import { NextRequest, NextResponse } from 'next/server';
import { AuthError, requireAuth } from '@/lib/auth/server-auth';
import { checkSharedRateLimit } from '@/lib/rate-limit';
import { sanitizePostgrestSearchTerm } from '@/lib/security/input';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

interface SearchResult {
  id: string;
  type:
    | 'member'
    | 'department'
    | 'task'
    | 'event'
    | 'ticket'
    | 'application'
    | 'document'
    | 'request'
    | 'calendar';
  title: string;
  subtitle: string;
  href: string;
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const rl = await checkSharedRateLimit(`search:${ctx.firebaseUser.uid}`, 60, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many search requests. Please pause briefly.' },
        {
          status: 429,
          headers: rl.retryAfterSeconds > 0 ? { 'Retry-After': String(rl.retryAfterSeconds) } : undefined,
        }
      );
    }

    const q = (req.nextUrl.searchParams.get('q') || '').trim();
    if (q.length < 2) {
      return NextResponse.json({ results: [] });
    }

    const sanitizedQ = sanitizePostgrestSearchTerm(q, 64);
    if (sanitizedQ.length < 2) {
      return NextResponse.json({ results: [] });
    }
    const pattern = `%${sanitizedQ}%`;
    const supabase = getSupabaseAdminClient();
    const isAdmin = ctx.role === 'super_admin' || ctx.role === 'administrator';
    const isMemberOrAbove = ['member', 'department_head', 'administrator', 'super_admin'].includes(
      ctx.role
    );

    const canViewMembers =
      ctx.role === 'super_admin' ||
      ctx.hasPermission('members.view') ||
      ctx.hasPermission('approvals.view') ||
      ctx.hasPermission('review_applications');
    const canViewDepts = ctx.role === 'super_admin' || ctx.hasPermission('departments.view');
    const canViewTasks = ctx.role === 'super_admin' || ctx.hasPermission('tasks.view');
    const canViewDocs = ctx.role === 'super_admin' || ctx.hasPermission('knowledge.view');

    const [deptsRes, eventsRes, membersRes, tasksRes, appsRes, ticketsRes, docsRes, requestsRes, calendarRes] =
      await Promise.all([
        canViewDepts
          ? supabase
              .from('departments')
              .select('id, name, status, mandate')
              .or(`name.ilike.${pattern},description.ilike.${pattern}`)
              .limit(5)
          : Promise.resolve({ data: [] }),
        supabase
          .from('events')
          .select('id, slug, title, venue_name, is_published')
          .ilike('title', pattern)
          .limit(5),
        canViewMembers
          ? supabase
              .from('memberships')
              .select('id, member_code, status, tier, profile:profiles!memberships_user_id_fkey(full_name, email)')
              .or(`member_code.ilike.${pattern},tier.ilike.${pattern}`)
              .limit(5)
          : Promise.resolve({ data: [] }),
        canViewTasks
          ? supabase
              .from('tasks')
              .select('id, title, status, priority, department:departments(name)')
              .ilike('title', pattern)
              .limit(5)
          : Promise.resolve({ data: [] }),
        canViewMembers
          ? supabase
              .from('membership_applications')
              .select('id, full_name, email, status')
              .or(`full_name.ilike.${pattern},email.ilike.${pattern}`)
              .limit(5)
          : supabase
              .from('membership_applications')
              .select('id, full_name, email, status')
              .eq('applicant_user_id', ctx.firebaseUser.uid)
              .ilike('full_name', pattern)
              .limit(3),
        isAdmin || ctx.hasPermission('events.view') || ctx.hasPermission('manage_events')
          ? supabase
              .from('tickets')
              .select('id, ticket_number, holder_name, status')
              .or(`ticket_number.ilike.${pattern},holder_name.ilike.${pattern}`)
              .limit(5)
          : supabase
              .from('tickets')
              .select('id, ticket_number, holder_name, status')
              .eq('holder_user_id', ctx.firebaseUser.uid)
              .ilike('ticket_number', pattern)
              .limit(5),
        canViewDocs
          ? supabase
              .from('documents')
              .select('id, title, category, visibility')
              .ilike('title', pattern)
              .limit(5)
          : Promise.resolve({ data: [] }),
        (canViewMembers
          ? supabase
              .from('membership_requests')
              .select('id, request_type, status, reason')
              .or(`reason.ilike.${pattern},request_type.ilike.${pattern}`)
              .limit(4)
          : supabase
              .from('membership_requests')
              .select('id, request_type, status, reason')
              .eq('user_id', ctx.firebaseUser.uid)
              .or(`reason.ilike.${pattern},request_type.ilike.${pattern}`)
              .limit(3)
        ).then((res) => (res.error ? { data: [] } : res)),
        supabase
          .from('calendar_events')
          .select('id, title, location, event_type, visibility')
          .or(`title.ilike.${pattern},location.ilike.${pattern}`)
          .limit(5)
          .then((res) => (res.error ? { data: [] } : res)),
      ]);

    const results: SearchResult[] = [];

    for (const d of deptsRes.data || []) {
      results.push({
        id: d.id,
        type: 'department',
        title: d.name,
        subtitle: `Department · ${d.status || 'active'}`,
        href: ctx.role === 'super_admin' ? '/admin/departments' : '/dashboard/departments',
      });
    }

    const seenProfileEmails = new Set<string>();
    for (const m of membersRes.data || []) {
      const profRaw = (m as { profile?: { full_name?: string; email?: string } | { full_name?: string; email?: string }[] | null }).profile;
      const prof = Array.isArray(profRaw) ? profRaw[0] : profRaw;
      if (prof?.email) {
        seenProfileEmails.add(prof.email.toLowerCase());
      }
      results.push({
        id: m.id,
        type: 'member',
        title: `${prof?.full_name || m.member_code} (${m.member_code})`,
        subtitle: `${m.tier} · ${m.status}`,
        href: ctx.role === 'super_admin' ? '/admin/users' : `/verify/${encodeURIComponent(m.member_code)}`,
      });
    }

    // Also search profiles by name/email when authorized to view members
    if (canViewMembers) {
      const { data: profMatches } = await supabase
        .from('profiles')
        .select('id, full_name, email, account_status')
        .or(`full_name.ilike.${pattern},email.ilike.${pattern}`)
        .limit(5);
      for (const p of profMatches || []) {
        const emailLower = (p.email || '').toLowerCase();
        if (emailLower && seenProfileEmails.has(emailLower)) continue;
        if (emailLower) seenProfileEmails.add(emailLower);
        results.push({
          id: p.id,
          type: 'member',
          title: p.full_name || p.email,
          subtitle: `${p.email} · ${p.account_status}`,
          href: ctx.role === 'super_admin' ? '/admin/users' : '/admin/applications',
        });
      }
    }

    for (const t of tasksRes.data || []) {
      const deptRaw = (t as { department?: { name?: string } | { name?: string }[] | null }).department;
      const dept = Array.isArray(deptRaw) ? deptRaw[0] : deptRaw;
      results.push({
        id: t.id,
        type: 'task',
        title: t.title,
        subtitle: `${dept?.name || 'Department'} · ${t.priority} priority · ${t.status}`,
        href: '/dashboard/tasks',
      });
    }

    for (const ev of eventsRes.data || []) {
      if (!ev.is_published && !isAdmin && !ctx.hasPermission('events.view')) continue;
      results.push({
        id: ev.id,
        type: 'event',
        title: ev.title,
        subtitle: ev.venue_name,
        href: `/events/${ev.slug}`,
      });
    }

    for (const app of appsRes.data || []) {
      results.push({
        id: app.id,
        type: 'application',
        title: app.full_name,
        subtitle: `${app.email} · ${app.status}`,
        href: canViewMembers ? '/admin/applications' : '/dashboard/membership',
      });
    }

    for (const tk of ticketsRes.data || []) {
      results.push({
        id: tk.id,
        type: 'ticket',
        title: `${tk.ticket_number} · ${tk.holder_name}`,
        subtitle: `Ticket status: ${tk.status}`,
        href: `/verify/${encodeURIComponent(tk.ticket_number)}`,
      });
    }

    for (const doc of docsRes.data || []) {
      if (doc.visibility === 'admin' && !isAdmin) continue;
      if (doc.visibility === 'members' && !isMemberOrAbove) continue;
      if (doc.visibility === 'department' && !isAdmin) continue;
      results.push({
        id: doc.id,
        type: 'document',
        title: doc.title,
        subtitle: `${doc.category} · ${doc.visibility}`,
        href: '/dashboard/knowledge',
      });
    }

    for (const reqItem of requestsRes.data || []) {
      const label = String(reqItem.request_type || 'membership').replace(/_/g, ' ');
      results.push({
        id: reqItem.id,
        type: 'request',
        title: `${label.charAt(0).toUpperCase() + label.slice(1)} request`,
        subtitle: `${reqItem.status} · ${String(reqItem.reason || '').slice(0, 60)}`,
        href: canViewMembers ? '/admin/approvals' : '/dashboard/membership',
      });
    }

    for (const cal of calendarRes.data || []) {
      if (cal.visibility === 'admin' && !isAdmin) continue;
      if (cal.visibility === 'member' && !isMemberOrAbove) continue;
      results.push({
        id: cal.id,
        type: 'calendar',
        title: cal.title,
        subtitle: `${String(cal.event_type || 'schedule').replace(/_/g, ' ')} · ${cal.location || 'ORIVA'}`,
        href: '/dashboard/calendar',
      });
    }

    return NextResponse.json({ results: results.slice(0, 20) });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Search unavailable.' }, { status: 500 });
  }
}
