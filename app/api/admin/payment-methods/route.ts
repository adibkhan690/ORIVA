import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, logUnauthorizedAccess, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const paymentMethodSchema = z.object({
  id: z.string().uuid().optional(),
  display_name: z.string().trim().min(2).max(100),
  provider: z.string().trim().min(2).max(80),
  payment_type: z.enum(['bank_transfer', 'mobile_banking', 'card_manual', 'cash_office', 'other']),
  account_holder: z.string().trim().max(120).optional().default(''),
  account_number: z.string().trim().max(100).optional().default(''),
  bank_name: z.string().trim().max(120).optional().default(''),
  branch_name: z.string().trim().max(120).optional().default(''),
  routing_or_swift: z.string().trim().max(60).optional().default(''),
  instructions: z.string().trim().max(1500).optional().default(''),
  requires_transaction_ref: z.boolean().optional().default(true),
  requires_sender_number: z.boolean().optional().default(false),
  requires_proof_upload: z.boolean().optional().default(true),
  is_active: z.boolean().optional().default(true),
  display_order: z.number().int().min(0).max(999).optional().default(0),
});

const toggleSchema = z.object({
  id: z.string().uuid(),
  is_active: z.boolean().optional(),
  display_order: z.number().int().min(0).max(999).optional(),
});

/**
 * GET /api/admin/payment-methods
 * - Super Admin (with ?includeInactive=true): returns all methods (active + disabled).
 * - Public / Authenticated Checkout: returns ONLY active payment methods for new transactions.
 */
export async function GET(req: NextRequest) {
  try {
    const supabase = getSupabaseAdminClient();
    const includeInactive = req.nextUrl.searchParams.get('includeInactive') === 'true';

    if (includeInactive) {
      await requireAuth(req, { requireSuperAdmin: true });
    }

    let query = supabase
      .from('payment_methods')
      .select('*')
      .order('display_order', { ascending: true })
      .order('created_at', { ascending: true });

    if (!includeInactive) {
      query = query.eq('is_active', true);
    }

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({
        methods: [],
        migrationPending: true,
        message: 'Apply migration 0011_oriva_platform_redesign.sql to enable configurable manual payment methods.',
      });
    }

    return NextResponse.json({ methods: data || [], migrationPending: false });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to load payment methods.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, { requireSuperAdmin: true });
    const body = await req.json();
    const parsed = paymentMethodSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid payment method payload.' },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const d = parsed.data;
    const nowIso = new Date().toISOString();

    const { data, error } = await supabase
      .from('payment_methods')
      .insert({
        display_name: d.display_name,
        provider: d.provider,
        payment_type: d.payment_type,
        account_holder: d.account_holder,
        account_number: d.account_number,
        bank_name: d.bank_name,
        branch_name: d.branch_name,
        routing_or_swift: d.routing_or_swift,
        instructions: d.instructions,
        requires_transaction_ref: d.requires_transaction_ref,
        requires_sender_number: d.requires_sender_number,
        requires_proof_upload: d.requires_proof_upload,
        is_active: d.is_active,
        display_order: d.display_order,
        created_by: ctx.firebaseUser.uid,
        created_at: nowIso,
        updated_at: nowIso,
      })
      .select('*')
      .single();

    if (error) {
      return NextResponse.json(
        { error: 'Unable to create payment method. Ensure migration 0011 is applied.' },
        { status: 500 }
      );
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'payment_method_created',
      entityType: 'payment_methods',
      entityId: data.id,
      logCategory: 'security',
      metadata: { display_name: d.display_name, provider: d.provider, payment_type: d.payment_type },
    });

    return NextResponse.json({ method: data }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, { requireSuperAdmin: true });
    const body = await req.json();

    const fullParsed = paymentMethodSchema.safeParse(body);
    const partialParsed = toggleSchema.safeParse(body);

    const supabase = getSupabaseAdminClient();
    const nowIso = new Date().toISOString();

    if (fullParsed.success && fullParsed.data.id) {
      const { id, ...fields } = fullParsed.data;
      const { data, error } = await supabase
        .from('payment_methods')
        .update({ ...fields, updated_at: nowIso })
        .eq('id', id)
        .select('*')
        .single();

      if (error || !data) {
        return NextResponse.json({ error: 'Payment method not found or update failed.' }, { status: 400 });
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'payment_method_updated',
        entityType: 'payment_methods',
        entityId: id,
        logCategory: 'security',
        metadata: { display_name: fields.display_name, is_active: fields.is_active },
      });

      return NextResponse.json({ method: data });
    }

    if (partialParsed.success) {
      const updates: Record<string, unknown> = { updated_at: nowIso };
      if (partialParsed.data.is_active !== undefined) updates.is_active = partialParsed.data.is_active;
      if (partialParsed.data.display_order !== undefined) updates.display_order = partialParsed.data.display_order;

      const { data, error } = await supabase
        .from('payment_methods')
        .update(updates)
        .eq('id', partialParsed.data.id)
        .select('*')
        .single();

      if (error || !data) {
        return NextResponse.json({ error: 'Payment method update failed.' }, { status: 400 });
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'payment_method_toggled',
        entityType: 'payment_methods',
        entityId: partialParsed.data.id,
        logCategory: 'security',
        metadata: updates,
      });

      return NextResponse.json({ method: data });
    }

    return NextResponse.json({ error: 'Invalid payment method update payload.' }, { status: 400 });
  } catch (err) {
    if (err instanceof AuthError) {
      await logUnauthorizedAccess({
        actorUserId: 'unknown',
        actorEmail: 'unknown',
        resource: '/api/admin/payment-methods (PATCH)',
        reason: err.message,
      });
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const ctx = await requireAuth(req, { requireSuperAdmin: true });
    const id = req.nextUrl.searchParams.get('id');
    if (!id) {
      return NextResponse.json({ error: 'Payment method id is required.' }, { status: 400 });
    }

    // Soft-disable rather than hard-delete to preserve historical payment references
    const supabase = getSupabaseAdminClient();
    const { data, error } = await supabase
      .from('payment_methods')
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('*')
      .single();

    if (error || !data) {
      return NextResponse.json({ error: 'Payment method not found.' }, { status: 404 });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'payment_method_disabled',
      entityType: 'payment_methods',
      entityId: id,
      logCategory: 'security',
      metadata: { preservedHistoricalRecords: true },
    });

    return NextResponse.json({ disabled: true, method: data });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
