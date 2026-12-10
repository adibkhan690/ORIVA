import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, logUnauthorizedAccess, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const eventSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().min(3).max(180),
  summary: z.string().max(400).optional().default(''),
  description: z.string().max(6000).optional().default(''),
  categoryId: z.string().uuid().nullable().optional(),
  departmentId: z.string().uuid().nullable().optional(),
  venueName: z.string().min(2).max(160),
  venueAddress: z.string().max(300).optional().default(''),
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
        currency: z.string().max(6).default('USD'),
        quantityTotal: z.number().int().min(1),
        maxPerOrder: z.number().int().min(1).max(20).default(5),
        membersOnly: z.boolean().default(false),
      })
    )
    .optional()
    .default([]),
});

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
    const body = await req.json();
    const parsed = eventSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Please complete all required event details.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const isUpdate = Boolean(d.id);
    const canModify =
      ctx.role === 'super_admin' ||
      (isUpdate
        ? ctx.hasPermission('events.edit') || ctx.hasPermission('events.manage')
        : ctx.hasPermission('events.create') || ctx.hasPermission('events.manage'));

    const canPublish =
      !d.isPublished ||
      ctx.role === 'super_admin' ||
      ctx.hasPermission('events.publish') ||
      ctx.hasPermission('events.manage');

    if (!canModify || !canPublish) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/admin/events (POST)',
        reason: 'Missing events.create / events.edit / events.publish permission',
      });
      return NextResponse.json({ error: 'Insufficient Event Operations permissions.' }, { status: 403 });
    }
    const supabase = getSupabaseAdminClient();

    if (d.id) {
      const { data: updated, error } = await supabase
        .from('events')
        .update({
          title: d.title,
          summary: d.summary,
          description: d.description,
          category_id: d.categoryId || null,
          department_id: d.departmentId || null,
          venue_name: d.venueName,
          venue_address: d.venueAddress,
          start_at: d.startAt,
          end_at: d.endAt,
          registration_deadline: d.registrationDeadline,
          total_capacity: d.totalCapacity,
          image_url: d.imageUrl,
          is_published: d.isPublished,
        })
        .eq('id', d.id)
        .select('*')
        .single();

      if (error || !updated) {
        return NextResponse.json({ error: 'Failed to update event.' }, { status: 500 });
      }

      for (const tt of d.ticketTypes) {
        if (tt.id) {
          await supabase
            .from('ticket_types')
            .update({
              name: tt.name,
              description: tt.description,
              price_amount: tt.priceAmount,
              currency: tt.currency,
              quantity_total: tt.quantityTotal,
              max_per_order: tt.maxPerOrder,
              members_only: tt.membersOnly,
            })
            .eq('id', tt.id);
        } else {
          await supabase.from('ticket_types').insert({
            event_id: d.id,
            name: tt.name,
            description: tt.description,
            price_amount: tt.priceAmount,
            currency: tt.currency,
            quantity_total: tt.quantityTotal,
            max_per_order: tt.maxPerOrder,
            members_only: tt.membersOnly,
          });
        }
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'event_updated',
        entityType: 'events',
        entityId: d.id,
        metadata: { title: d.title, is_published: d.isPublished },
      });

      return NextResponse.json({ event: updated });
    }

    const baseSlug = d.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 60);
    const slug = `${baseSlug}-${crypto.randomBytes(2).toString('hex')}`;

    const { data: created, error } = await supabase
      .from('events')
      .insert({
        slug,
        title: d.title,
        summary: d.summary,
        description: d.description,
        category_id: d.categoryId || null,
        department_id: d.departmentId || null,
        venue_name: d.venueName,
        venue_address: d.venueAddress,
        start_at: d.startAt,
        end_at: d.endAt,
        registration_deadline: d.registrationDeadline,
        total_capacity: d.totalCapacity,
        image_url: d.imageUrl || '/images/event-summit.jpg',
        is_published: d.isPublished,
        created_by: ctx.firebaseUser.uid,
      })
      .select('*')
      .single();

    if (error || !created) {
      return NextResponse.json({ error: 'Failed to create event.' }, { status: 500 });
    }

    if (d.ticketTypes.length > 0) {
      await supabase.from('ticket_types').insert(
        d.ticketTypes.map((tt) => ({
          event_id: created.id,
          name: tt.name,
          description: tt.description,
          price_amount: tt.priceAmount,
          currency: tt.currency,
          quantity_total: tt.quantityTotal,
          max_per_order: tt.maxPerOrder,
          members_only: tt.membersOnly,
        }))
      );
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'event_created',
      entityType: 'events',
      entityId: created.id,
      metadata: { title: d.title, is_published: d.isPublished },
    });

    return NextResponse.json({ event: created }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
