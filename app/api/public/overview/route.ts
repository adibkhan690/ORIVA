import { NextResponse } from 'next/server';
import { isSupabaseServerConfigured } from '@/lib/env';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { computeDepartmentStatsMap } from '@/lib/department-stats';
import { syncCircularSchedules } from '@/lib/workflows/circulars-credits';

const FALLBACK_DEPARTMENTS = [
  {
    id: 'dept-rnd',
    slug: 'research-and-development',
    name: 'Research and Development',
    description:
      'Drives institutional research, technical innovation, policy briefs, and analytical publications across ORIVA initiatives.',
    mandate:
      'Produce quarterly research publications, oversee technical working groups, and validate empirical standards.',
    image_url: '/images/event-symposium.jpg',
    status: 'active',
    is_core: true,
    member_count: 0,
  },
  {
    id: 'dept-hr',
    slug: 'hr-and-administration',
    name: 'HR and Administration',
    description:
      'Stewards membership onboarding, organizational governance, policy compliance, and internal operational continuity.',
    mandate:
      'Coordinate application reviews, maintain member standing records, and enforce governance charters.',
    image_url: '/images/hero-oriva.jpg',
    status: 'active',
    is_core: true,
    member_count: 0,
  },
  {
    id: 'dept-sponsors',
    slug: 'sponsors-and-partnerships',
    name: 'Sponsors and Partnerships',
    description:
      'Cultivates institutional alliances, sponsorship charters, grant stewardship, and external stakeholder relations.',
    mandate:
      'Manage strategic partner agreements, oversee institutional sponsorships, and align collaborative summits.',
    image_url: '/images/dept-atelier.jpg',
    status: 'active',
    is_core: true,
    member_count: 0,
  },
  {
    id: 'dept-marketing',
    slug: 'marketing-and-promotion',
    name: 'Marketing and Promotion',
    description:
      'Shapes ORIVA public communications, event outreach, editorial identity, and community engagement campaigns.',
    mandate:
      'Direct brand standards, publicize flagship assemblies, and publish official announcements.',
    image_url: '/images/event-summit.jpg',
    status: 'active',
    is_core: true,
    member_count: 0,
  },
];

export async function GET() {
  if (!isSupabaseServerConfigured()) {
    return NextResponse.json({
      configured: false,
      departments: FALLBACK_DEPARTMENTS,
      events: [],
      categories: [],
      openCirculars: [],
      membershipFeePolicy: null,
      stats: {
        activeMembers: 0,
        publishedEvents: 0,
        departments: 4,
      },
    });
  }

  try {
    const supabase = getSupabaseAdminClient();
    await syncCircularSchedules(supabase);

    const [
      { data: departments },
      statsMap,
      { data: events },
      { data: categories },
      { count: activeMembers },
      circularsRes,
      feePolicyRes,
    ] = await Promise.all([
      supabase
        .from('departments')
        .select('*, head_profile:profiles!departments_head_user_id_fkey(id, full_name, organization_title)')
        .order('name'),
      computeDepartmentStatsMap(supabase),
      supabase
        .from('events')
        .select('*, category:event_categories(*), department:departments(id, name, slug), ticket_types(*)')
        .eq('is_published', true)
        .order('start_at', { ascending: true }),
      supabase.from('event_categories').select('*').order('name'),
      supabase.from('memberships').select('*', { count: 'exact', head: true }).eq('status', 'active'),
      supabase
        .from('application_circulars')
        .select('id, title, description, recruitment_cycle, department_id, status, opens_at, closes_at, max_applicants')
        .eq('status', 'open')
        .order('closes_at', { ascending: true }),
      supabase
        .from('platform_settings')
        .select('value')
        .eq('key', 'membership_fee_policy')
        .maybeSingle(),
    ]);

    const rawDepts =
      departments && departments.length > 0 ? departments : FALLBACK_DEPARTMENTS;

    // Exclude archived/inactive departments from public overview while always keeping active ones
    const activeDepts = rawDepts.filter((d) => !d.status || d.status === 'active');

    const enrichedDepts = activeDepts.map((d) => {
      const stat = statsMap.get(d.id);
      return {
        ...d,
        status: d.status || 'active',
        member_count: stat?.active_member_count ?? 0,
        pending_assignments_count: stat?.pending_assignments_count ?? 0,
      };
    });

    return NextResponse.json({
      configured: true,
      departments: enrichedDepts,
      events: events || [],
      categories: categories || [],
      openCirculars: circularsRes.error ? [] : circularsRes.data || [],
      membershipFeePolicy: feePolicyRes.data?.value || null,
      stats: {
        activeMembers: activeMembers ?? 0,
        publishedEvents: (events || []).length,
        departments: enrichedDepts.length,
      },
    });
  } catch (err) {
    console.error('Public overview error:', err);
    return NextResponse.json({
      configured: false,
      departments: FALLBACK_DEPARTMENTS,
      events: [],
      categories: [],
      openCirculars: [],
      membershipFeePolicy: null,
      stats: { activeMembers: 0, publishedEvents: 0, departments: 4 },
    });
  }
}
