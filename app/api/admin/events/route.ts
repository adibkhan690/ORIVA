import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, logUnauthorizedAccess, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { createNotificationsBulk } from '@/lib/notifications/server-notifications';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { validateScopedCategoryInput } from '@/lib/validation/scoped-category';

const eventSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().min(3).max(180),
  summary: z.string().max(400).optional().default(''),
  description: z.string().max(6000).optional().default(''),
  categoryId: z.string().uuid().nullable().optional(),
  customCategory: z.string().max(80).nullable().optional(),
  departmentId: z.string().uuid().nullable().optional(),
  venueName: z.string().min(2).max(160),
  venueAddress: z.string().max(300).optional().default(''),
  timezone: z.string().min(2).max(80).optional().default('Asia/Dhaka'),
  showGoogleMaps: z.boolean().optional().default(false),
  ticketingMode: z.enum(['manual', 'external']).optional().default('manual'),
  externalTicketUrl: z.string().max(500).optional().default(''),
  isCancelled: z.boolean().optional().default(false),
  cancelledReason: z.string().max(600).optional().default(''),
  startAt: z.string().min(10),
  endAt: z.string().min(10),
  registrationDeadline: z.string().min(10),
  totalCapacity: z.number().int().min(1).max(100000),
  imageUrl: z.string().max(500).optional().default('/images/event-summit.jpg'),
  isPublished: z.boolean().default(false),
  ticketTypes: z
    .array(
      z.object({
        id: z.string().uuid().optional(),
        name: z.string().min(2).max(100),
        description: z.string().max(300).optional().default(''),
        priceAmount: z.number().min(0),
        currency: z.string().max(6).default('BDT'),
        quantityTotal: z.number().int().min(1),
        maxPerOrder: z.number().int().min(1).max(20).default(5),
        membersOnly: z.boolean().default(false),
        availableFrom: z.string().nullable().optional(),
        availableUntil: z.string().nullable().optional(),
      })
    )
    .optional()
    .default([]),
});

const patchEventSchema = z.object({
  id: z.string().uuid(),
  action: z.enum(['cancel', 'restore', 'publish', 'unpublish']),
  reason: z.string().max(600).optional().default(''),
});

function isSafeHttpsUrl(value: string): boolean {
  if (!value) return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const canAccessEventOps =
      ctx.role === 'super_admin' ||
      ctx.hasPermission('events.create') ||
      ctx.hasPermission('events.edit') ||
      ctx.hasPermission('events.manage') ||
      ctx.hasPermission('events.verify') ||
      ctx.hasPermission('guests.view');

    if (!canAccessEventOps) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/admin/events (GET)',
        reason: 'Missing Event Ops or guests.view permission',
      });
      return NextResponse.json({ error: 'Access denied to Event Operations Centre.' }, { status: 403 });
    }

    const supabase = getSupabaseAdminClient();
    const [{ data: events }, { data: categories }, { data: tickets }, { data: checkins }] =
      await Promise.all([
        supabase
          .from('events')
          .select('*, category:event_categories(*), department:departments(id, name), ticket_types(*)')
          .order('start_at', { ascending: false }),
        supabase.from('event_categories').select('*').order('name'),
        supabase
          .from('tickets')
          .select('*, event:events(title), ticket_type:ticket_types(name)')
          .order('issued_at', { ascending: false }),
        supabase.from('event_checkins').select('*').order('checked_in_at', { ascending: false }),
      ]);

    return NextResponse.json({
      events: events || [],
      categories: categories || [],
      tickets: tickets || [],
      checkins: checkins || [],
      canManageEvents: ctx.role === 'super_admin',
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    if (ctx.role !== 'super_admin') {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/admin/events (POST)',
        reason: 'Only Super Admin may create or edit events',
      });
      return NextResponse.json(
        { error: 'Only Super Admin can create, edit, or publish ORIVA events.' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const parsed = eventSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Please complete all required event details.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const d = parsed.data;
    if (d.ticketingMode === 'external' && !isSafeHttpsUrl(d.externalTicketUrl.trim())) {
      return NextResponse.json(
        { error: 'Provide a valid http(s) External Ticket URL when using external ticketing mode.' },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();
    let validatedCustomCategory: string | null = null;
    if (d.customCategory && d.customCategory.trim()) {
      const { data: presetRows } = await supabase.from('event_categories').select('name');
      const catCheck = validateScopedCategoryInput({
        customCategory: d.customCategory,
        presetLabels: (presetRows || []).map((row) => row.name),
      });
      if (!catCheck.valid) {
        return NextResponse.json(
          { error: catCheck.error || 'Invalid custom event category.' },
          { status: 400 }
        );
      }
      validatedCustomCategory = catCheck.value || null;
    }

    const eventFields: Record<string, unknown> = {
      title: d.title.trim(),
      summary: d.summary.trim(),
      description: d.description.trim(),
      category_id: validatedCustomCategory ? null : d.categoryId || null,
      custom_category: validatedCustomCategory,
      department_id: d.departmentId || null,
      venue_name: d.venueName.trim(),
      venue_address: d.venueAddress.trim(),
      timezone: d.timezone.trim() || 'Asia/Dhaka',
      show_google_maps: d.showGoogleMaps,
      ticketing_mode: d.ticketingMode,
      external_ticket_url: d.ticketingMode === 'external' ? d.externalTicketUrl.trim() : '',
      is_cancelled: d.isCancelled,
      cancelled_reason: d.isCancelled ? d.cancelledReason.trim() : '',
      cancelled_at: d.isCancelled ? new Date().toISOString() : null,
      start_at: d.startAt,
      end_at: d.endAt,
      registration_deadline: d.registrationDeadline,
      total_capacity: d.totalCapacity,
      image_url: d.imageUrl || '/images/event-summit.jpg',
      is_published: d.isPublished,
    };

    const stripExtendedFields = (payload: Record<string, unknown>) => {
      const copy = { ...payload };
      delete copy.custom_category;
      delete copy.timezone;
      delete copy.show_google_maps;
      delete copy.ticketing_mode;
      delete copy.external_ticket_url;
      delete copy.is_cancelled;
      delete copy.cancelled_reason;
      delete copy.cancelled_at;
      return copy;
    };

    if (d.id) {
      let { data: updated, error } = await supabase
        .from('events')
        .update(eventFields)
        .eq('id', d.id)
        .select('*')
        .single();

      if (error && error.code === '42703') {
        const retry = await supabase
          .from('events')
          .update(stripExtendedFields(eventFields))
          .eq('id', d.id)
          .select('*')
          .single();
        updated = retry.data;
        error = retry.error;
      }

      if (error || !updated) {
        return NextResponse.json({ error: 'Failed to update event.' }, { status: 500 });
      }

      for (const tt of d.ticketTypes) {
        const tierPayload: Record<string, unknown> = {
          name: tt.name.trim(),
          description: tt.description.trim(),
          price_amount: tt.priceAmount,
          currency: tt.currency,
          quantity_total: tt.quantityTotal,
          max_per_order: tt.maxPerOrder,
          members_only: tt.membersOnly,
          available_from: tt.availableFrom ? new Date(tt.availableFrom).toISOString() : null,
          available_until: tt.availableUntil ? new Date(tt.availableUntil).toISOString() : null,
        };

        if (tt.id) {
          const { error: ttErr } = await supabase
            .from('ticket_types')
            .update(tierPayload)
            .eq('id', tt.id);
          if (ttErr && ttErr.code === '42703') {
            delete tierPayload.available_from;
            delete tierPayload.available_until;
            await supabase.from('ticket_types').update(tierPayload).eq('id', tt.id);
          }
        } else {
          const { error: ttErr } = await supabase
            .from('ticket_types')
            .insert({ event_id: d.id, ...tierPayload });
          if (ttErr && ttErr.code === '42703') {
            delete tierPayload.available_from;
            delete tierPayload.available_until;
            await supabase.from('ticket_types').insert({ event_id: d.id, ...tierPayload });
          }
        }
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'event_updated',
        entityType: 'events',
        entityId: d.id,
        metadata: {
          title: d.title,
          is_published: d.isPublished,
          ticketing_mode: d.ticketingMode,
          is_cancelled: d.isCancelled,
        },
      });

      return NextResponse.json({ event: updated });
    }

    const baseSlug = d.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 60);
    const slug = `${baseSlug}-${crypto.randomBytes(2).toString('hex')}`;

    const insertPayload: Record<string, unknown> = {
      slug,
      ...eventFields,
      created_by: ctx.firebaseUser.uid,
    };

    let { data: created, error } = await supabase
      .from('events')
      .insert(insertPayload)
      .select('*')
      .single();

    if (error && error.code === '42703') {
      const retry = await supabase
        .from('events')
        .insert({ slug, ...stripExtendedFields(eventFields), created_by: ctx.firebaseUser.uid })
        .select('*')
        .single();
      created = retry.data;
      error = retry.error;
    }

    if (error || !created) {
      return NextResponse.json({ error: 'Failed to create event.' }, { status: 500 });
    }

    if (d.ticketTypes.length > 0) {
      const rows = d.ticketTypes.map((tt) => ({
        event_id: created.id,
        name: tt.name.trim(),
        description: tt.description.trim(),
        price_amount: tt.priceAmount,
        currency: tt.currency,
        quantity_total: tt.quantityTotal,
        max_per_order: tt.maxPerOrder,
        members_only: tt.membersOnly,
        available_from: tt.availableFrom ? new Date(tt.availableFrom).toISOString() : null,
        available_until: tt.availableUntil ? new Date(tt.availableUntil).toISOString() : null,
      }));
      const { error: ttErr } = await supabase.from('ticket_types').insert(rows);
      if (ttErr && ttErr.code === '42703') {
        await supabase.from('ticket_types').insert(
          d.ticketTypes.map((tt) => ({
            event_id: created.id,
            name: tt.name.trim(),
            description: tt.description.trim(),
            price_amount: tt.priceAmount,
            currency: tt.currency,
            quantity_total: tt.quantityTotal,
            max_per_order: tt.maxPerOrder,
            members_only: tt.membersOnly,
          }))
        );
      }
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'event_created',
      entityType: 'events',
      entityId: created.id,
      metadata: {
        title: d.title,
        is_published: d.isPublished,
        ticketing_mode: d.ticketingMode,
        timezone: d.timezone,
      },
    });

    return NextResponse.json({ event: created }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    if (ctx.role !== 'super_admin') {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/admin/events (PATCH)',
        reason: 'Only Super Admin may cancel, restore, or toggle event publication',
      });
      return NextResponse.json(
        { error: 'Only Super Admin can change event publication or cancellation status.' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const parsed = patchEventSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid event status action.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const { data: existing } = await supabase
      .from('events')
      .select('id, title, slug')
      .eq('id', parsed.data.id)
      .maybeSingle();

    if (!existing) {
      return NextResponse.json({ error: 'Event not found.' }, { status: 404 });
    }

    let updateObj: Record<string, unknown> = {};
    if (parsed.data.action === 'cancel') {
      updateObj = {
        is_cancelled: true,
        cancelled_reason: parsed.data.reason.trim() || 'Cancelled by Super Admin.',
        cancelled_at: new Date().toISOString(),
      };
    } else if (parsed.data.action === 'restore') {
      updateObj = {
        is_cancelled: false,
        cancelled_reason: '',
        cancelled_at: null,
      };
    } else if (parsed.data.action === 'publish') {
      updateObj = { is_published: true };
    } else if (parsed.data.action === 'unpublish') {
      updateObj = { is_published: false };
    }

    const { error } = await supabase.from('events').update(updateObj).eq('id', existing.id);
    if (error) {
      return NextResponse.json({ error: 'Unable to update event status.' }, { status: 500 });
    }

    if (parsed.data.action === 'cancel') {
      const { data: buyerOrders } = await supabase
        .from('orders')
        .select('buyer_user_id')
        .eq('event_id', existing.id)
        .not('buyer_user_id', 'is', null);

      const userIds = Array.from(
        new Set((buyerOrders || []).map((o) => o.buyer_user_id).filter(Boolean) as string[])
      );
      if (userIds.length > 0) {
        await createNotificationsBulk(
          supabase,
          userIds.map((uid) => ({
            userId: uid,
            category: 'event',
            title: `Event Cancelled: ${existing.title}`,
            body: parsed.data.reason.trim() || 'This ORIVA event has been cancelled by leadership.',
            actionHref: `/events/${existing.slug}`,
          }))
        );
      }
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: `event_${parsed.data.action}`,
      entityType: 'events',
      entityId: existing.id,
      logCategory: 'security',
      metadata: { title: existing.title, reason: parsed.data.reason },
    });

    return NextResponse.json({ updated: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    if (ctx.role !== 'super_admin') {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/admin/events (DELETE)',
        reason: 'Only Super Admin may delete events',
      });
      return NextResponse.json({ error: 'Only Super Admin can delete events.' }, { status: 403 });
    }

    const id = req.nextUrl.searchParams.get('id') || '';
    if (!id) {
      return NextResponse.json({ error: 'Event ID is required.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const [{ data: existing }, { count: ordersCount }, { count: ticketsCount }] = await Promise.all([
      supabase.from('events').select('id, title').eq('id', id).maybeSingle(),
      supabase.from('orders').select('*', { count: 'exact', head: true }).eq('event_id', id),
      supabase.from('tickets').select('*', { count: 'exact', head: true }).eq('event_id', id),
    ]);

    if (!existing) {
      return NextResponse.json({ error: 'Event not found.' }, { status: 404 });
    }

    if ((ordersCount || 0) > 0 || (ticketsCount || 0) > 0) {
      return NextResponse.json(
        {
          error:
            'This event has existing ticket orders or issued tickets. Cancel the event instead of deleting financial history.',
        },
        { status: 409 }
      );
    }

    const { error } = await supabase.from('events').delete().eq('id', id);
    if (error) {
      return NextResponse.json({ error: 'Unable to delete event.' }, { status: 500 });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'event_deleted',
      entityType: 'events',
      entityId: id,
      logCategory: 'security',
      metadata: { title: existing.title },
    });

    return NextResponse.json({ deleted: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}

