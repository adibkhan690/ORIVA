import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  AuthError,
  logUnauthorizedAccess,
  requireAuth,
  writeAuditLog,
} from '@/lib/auth/server-auth';
import { paginateItems } from '@/lib/department-directory';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const guestActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('create_guest'),
    fullName: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(160),
    phone: z.string().trim().max(40).optional().default(''),
    organizationAffiliation: z.string().trim().max(160).optional().default(''),
    notes: z.string().trim().max(1000).optional().default(''),
    userId: z.string().nullable().optional(),
  }),
  z.object({
    action: z.literal('update_guest'),
    id: z.string().uuid(),
    fullName: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(160),
    phone: z.string().trim().max(40).optional().default(''),
    organizationAffiliation: z.string().trim().max(160).optional().default(''),
    notes: z.string().trim().max(1000).optional().default(''),
    status: z.enum(['active', 'archived']).optional().default('active'),
  }),
]);

export interface GuestRegistrationEntry {
  orderId: string;
  orderNumber: string;
  eventId: string;
  eventTitle: string;
  eventStartAt: string | null;
  ticketCategory: string;
  quantity: number;
  totalAmount: number;
  currency: string;
  orderStatus: string;
  paymentStatus: string;
  paymentMethod: string;
  tickets: {
    id: string;
    ticketNumber: string;
    status: string;
    checkedInAt: string | null;
  }[];
  createdAt: string;
}

export interface AggregatedGuestRecord {
  key: string;
  id: string | null;
  userId: string | null;
  accountRef: string;
  fullName: string;
  email: string;
  phone: string;
  organizationAffiliation: string;
  notes: string;
  status: 'active' | 'archived';
  totalOrders: number;
  totalTickets: number;
  checkedInCount: number;
  registrations: GuestRegistrationEntry[];
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const canViewGuests =
      ctx.role === 'super_admin' ||
      ctx.hasPermission('guests.view') ||
      ctx.hasPermission('events.manage');

    if (!canViewGuests) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/admin/guests',
        reason: 'Missing guests.view or events.manage permission',
      });
      return NextResponse.json(
        { error: 'Guest & Customer directory access requires guests.view or event management permissions.' },
        { status: 403 }
      );
    }

    const canEditGuests = ctx.role === 'super_admin' || ctx.hasPermission('guests.edit');
    const canViewFinance = ctx.role === 'super_admin' || ctx.hasPermission('finance.view');

    const { searchParams } = new URL(req.url);
    const search = (searchParams.get('search') || '').trim().toLowerCase();
    const eventId = searchParams.get('eventId') || '';
    const statusFilter = searchParams.get('status') || 'all';
    const page = Number(searchParams.get('page') || 1);
    const pageSize = Number(searchParams.get('pageSize') || 15);

    const supabase = getSupabaseAdminClient();
    const [guestsRes, ordersRes, paymentsRes, ticketsRes, checkinsRes, guestRolesRes] =
      await Promise.all([
        supabase.from('guest_customers').select('*').order('updated_at', { ascending: false }),
        supabase
          .from('orders')
          .select(
            'id, order_number, buyer_user_id, buyer_name, buyer_email, buyer_phone, event_id, ticket_type_id, quantity, total_amount, currency, status, is_guest_order, created_at, event:events(id, title, start_at), ticket_type:ticket_types(id, name)'
          )
          .order('created_at', { ascending: false }),
        supabase
          .from('payments')
          .select('order_id, method, status, transaction_reference, submitted_at, verified_at'),
        supabase
          .from('tickets')
          .select('id, ticket_number, order_id, event_id, holder_user_id, holder_name, holder_email, status, issued_at'),
        supabase.from('event_checkins').select('ticket_id, checked_in_at'),
        supabase.from('user_roles').select('user_id').eq('role', 'guest_customer'),
      ]);

    const migrationPending = Boolean(guestsRes.error && guestsRes.error.code === '42P01');

    const guestUserIds = new Set<string>(
      (guestRolesRes.data || []).map((r) => r.user_id as string)
    );

    const paymentByOrderId = new Map<
      string,
      { status: string; method: string; transaction_reference: string }
    >();
    for (const p of paymentsRes.data || []) {
      paymentByOrderId.set(p.order_id as string, {
        status: (p.status as string) || 'pending',
        method: (p.method as string) || '',
        transaction_reference: canViewFinance ? ((p.transaction_reference as string) || '') : '',
      });
    }

    const checkinByTicketId = new Map<string, string>();
    for (const c of checkinsRes.data || []) {
      checkinByTicketId.set(c.ticket_id as string, c.checked_in_at as string);
    }

    const ticketsByOrderId = new Map<
      string,
      { id: string; ticketNumber: string; status: string; checkedInAt: string | null }[]
    >();
    for (const t of ticketsRes.data || []) {
      const list = ticketsByOrderId.get(t.order_id as string) || [];
      list.push({
        id: t.id as string,
        ticketNumber: t.ticket_number as string,
        status: t.status as string,
        checkedInAt: checkinByTicketId.get(t.id as string) || null,
      });
      ticketsByOrderId.set(t.order_id as string, list);
    }

    const guestMap = new Map<string, AggregatedGuestRecord>();

    // Seed from authoritative guest_customers table if present
    if (!guestsRes.error && Array.isArray(guestsRes.data)) {
      for (const g of guestsRes.data) {
        const emailLower = ((g.email as string) || '').trim().toLowerCase();
        const key = g.user_id ? `uid:${g.user_id}` : `email:${emailLower}`;
        guestMap.set(key, {
          key,
          id: g.id as string,
          userId: (g.user_id as string) || null,
          accountRef: g.user_id ? `ACC-${String(g.user_id).slice(0, 8).toUpperCase()}` : 'GUEST-PROFILE',
          fullName: (g.full_name as string) || 'Guest Customer',
          email: (g.email as string) || '',
          phone: (g.phone as string) || '',
          organizationAffiliation: (g.organization_affiliation as string) || '',
          notes: (g.notes as string) || '',
          status: (g.status as 'active' | 'archived') || 'active',
          totalOrders: 0,
          totalTickets: 0,
          checkedInCount: 0,
          registrations: [],
        });
      }
    }

    // Merge guest orders & ticket registrations
    for (const ord of ordersRes.data || []) {
      const isGuest =
        Boolean(ord.is_guest_order) ||
        Boolean(ord.buyer_user_id && guestUserIds.has(ord.buyer_user_id as string));

      if (!isGuest) continue;

      const emailLower = ((ord.buyer_email as string) || '').trim().toLowerCase();
      const uidKey = ord.buyer_user_id ? `uid:${ord.buyer_user_id}` : '';
      const emailKey = `email:${emailLower}`;
      const matchedKey =
        (uidKey && guestMap.has(uidKey) ? uidKey : '') ||
        (guestMap.has(emailKey) ? emailKey : '') ||
        uidKey ||
        emailKey;

      if (!guestMap.has(matchedKey)) {
        guestMap.set(matchedKey, {
          key: matchedKey,
          id: null,
          userId: (ord.buyer_user_id as string) || null,
          accountRef: ord.buyer_user_id
            ? `ACC-${String(ord.buyer_user_id).slice(0, 8).toUpperCase()}`
            : `ORD-GUEST`,
          fullName: (ord.buyer_name as string) || 'Guest Attendee',
          email: (ord.buyer_email as string) || '',
          phone: (ord.buyer_phone as string) || '',
          organizationAffiliation: '',
          notes: '',
          status: 'active',
          totalOrders: 0,
          totalTickets: 0,
          checkedInCount: 0,
          registrations: [],
        });
      }

      const guestRec = guestMap.get(matchedKey)!;
      const evRaw = Array.isArray(ord.event) ? ord.event[0] : ord.event;
      const ttRaw = Array.isArray(ord.ticket_type) ? ord.ticket_type[0] : ord.ticket_type;
      const pay = paymentByOrderId.get(ord.id as string);
      const ordTickets = ticketsByOrderId.get(ord.id as string) || [];

      const reg: GuestRegistrationEntry = {
        orderId: ord.id as string,
        orderNumber: ord.order_number as string,
        eventId: ord.event_id as string,
        eventTitle: (evRaw as { title?: string } | null)?.title || 'ORIVA Event',
        eventStartAt: (evRaw as { start_at?: string } | null)?.start_at || null,
        ticketCategory: (ttRaw as { name?: string } | null)?.name || 'Standard',
        quantity: Number(ord.quantity || 1),
        totalAmount: Number(ord.total_amount || 0),
        currency: (ord.currency as string) || 'USD',
        orderStatus: ord.status as string,
        paymentStatus: pay?.status || 'pending',
        paymentMethod: pay?.method || 'manual',
        tickets: ordTickets,
        createdAt: ord.created_at as string,
      };

      guestRec.registrations.push(reg);
      guestRec.totalOrders += 1;
      guestRec.totalTickets += ordTickets.length;
      guestRec.checkedInCount += ordTickets.filter((t) => t.status === 'checked_in').length;
    }

    let list = Array.from(guestMap.values());

    if (eventId) {
      list = list.filter((g) => g.registrations.some((r) => r.eventId === eventId));
    }

    if (statusFilter !== 'all') {
      list = list.filter((g) => {
        if (statusFilter === 'checked_in') return g.checkedInCount > 0;
        if (statusFilter === 'verified') {
          return g.registrations.some((r) => r.orderStatus === 'verified');
        }
        if (statusFilter === 'pending') {
          return g.registrations.some(
            (r) => r.orderStatus === 'pending_payment' || r.orderStatus === 'payment_submitted'
          );
        }
        return g.status === statusFilter;
      });
    }

    if (search) {
      list = list.filter(
        (g) =>
          g.fullName.toLowerCase().includes(search) ||
          g.email.toLowerCase().includes(search) ||
          g.phone.toLowerCase().includes(search) ||
          g.organizationAffiliation.toLowerCase().includes(search) ||
          g.registrations.some(
            (r) =>
              r.orderNumber.toLowerCase().includes(search) ||
              r.eventTitle.toLowerCase().includes(search) ||
              r.tickets.some((t) => t.ticketNumber.toLowerCase().includes(search))
          )
      );
    }

    const summary = {
      totalGuests: list.length,
      totalRegistrations: list.reduce((acc, g) => acc + g.totalOrders, 0),
      totalIssuedTickets: list.reduce((acc, g) => acc + g.totalTickets, 0),
      totalCheckedIn: list.reduce((acc, g) => acc + g.checkedInCount, 0),
    };

    const paged = paginateItems(list, page, pageSize);

    return NextResponse.json({
      guests: paged.items,
      summary,
      pagination: {
        page: paged.page,
        pageSize: paged.pageSize,
        totalItems: paged.totalItems,
        totalPages: paged.totalPages,
      },
      canEditGuests,
      migrationPending,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to load guest customer records.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const canEditGuests = ctx.role === 'super_admin' || ctx.hasPermission('guests.edit');

    if (!canEditGuests) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/admin/guests',
        reason: 'Attempted guest profile mutation without guests.edit permission',
      });
      return NextResponse.json(
        { error: 'Only Super Admin or explicitly authorized guest editors may create or modify guest records.' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const parsed = guestActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Please provide valid guest details (name and email are required).' },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const payload = parsed.data;

    if (payload.action === 'create_guest') {
      const { data: created, error } = await supabase
        .from('guest_customers')
        .insert({
          user_id: payload.userId || null,
          full_name: payload.fullName,
          email: payload.email.toLowerCase(),
          phone: payload.phone,
          organization_affiliation: payload.organizationAffiliation,
          notes: payload.notes,
          status: 'active',
          created_by: ctx.firebaseUser.uid,
        })
        .select('*')
        .single();

      if (error) {
        if (error.code === '42P01') {
          return NextResponse.json(
            { error: 'Database schema update (0005) is required before saving standalone guest profiles.' },
            { status: 503 }
          );
        }
        return NextResponse.json({ error: 'Unable to create guest profile.' }, { status: 400 });
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'guest_customer_created',
        entityType: 'guest_customers',
        entityId: created.id,
        logCategory: 'security',
        metadata: { email: payload.email.toLowerCase(), full_name: payload.fullName },
      });

      return NextResponse.json({ guest: created }, { status: 201 });
    }

    if (payload.action === 'update_guest') {
      const { data: updated, error } = await supabase
        .from('guest_customers')
        .update({
          full_name: payload.fullName,
          email: payload.email.toLowerCase(),
          phone: payload.phone,
          organization_affiliation: payload.organizationAffiliation,
          notes: payload.notes,
          status: payload.status,
        })
        .eq('id', payload.id)
        .select('*')
        .single();

      if (error || !updated) {
        if (error?.code === '42P01') {
          return NextResponse.json(
            { error: 'Database schema update (0005) is required before editing guest profiles.' },
            { status: 503 }
          );
        }
        return NextResponse.json({ error: 'Unable to update guest profile.' }, { status: 400 });
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'guest_customer_updated',
        entityType: 'guest_customers',
        entityId: payload.id,
        logCategory: 'security',
        metadata: {
          email: payload.email.toLowerCase(),
          status: payload.status,
        },
      });

      return NextResponse.json({ guest: updated });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error processing guest record.' }, { status: 500 });
  }
}
