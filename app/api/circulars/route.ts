import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  AuthError,
  logUnauthorizedAccess,
  requireAuth,
  writeAuditLog,
} from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { verifyFirebaseIdToken } from '@/lib/firebase/server-verify';
import { isHrHeadUser, syncCircularSchedules } from '@/lib/workflows/circulars-credits';
import {
  CIRCULAR_PRESET_CATEGORIES,
  validateScopedCategoryInput,
} from '@/lib/validation/scoped-category';

const createCircularSchema = z.object({
  title: z.string().min(3).max(160),
  description: z.string().max(3000).optional().default(''),
  recruitmentCycle: z.string().max(80).optional().default(''),
  customCategory: z.string().max(80).optional().default(''),
  departmentId: z.string().uuid().nullable().optional(),
  status: z.enum(['scheduled', 'open', 'closed', 'cancelled']).optional(),
  opensAt: z.string().min(10),
  closesAt: z.string().min(10),
  maxApplicants: z.coerce.number().int().min(1).max(10000).nullable().optional(),
});

const patchCircularSchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(3).max(160).optional(),
  description: z.string().max(3000).optional(),
  recruitmentCycle: z.string().max(80).optional(),
  customCategory: z.string().max(80).optional(),
  departmentId: z.string().uuid().nullable().optional(),
  status: z.enum(['scheduled', 'open', 'closed', 'cancelled']).optional(),
  opensAt: z.string().min(10).optional(),
  closesAt: z.string().min(10).optional(),
  maxApplicants: z.coerce.number().int().min(1).max(10000).nullable().optional(),
});

async function resolveCallerCapabilities(req: NextRequest) {
  const authHeader = req.headers.get('authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return { canManage: false, canDelete: false };
  }
  try {
    const ctx = await requireAuth(req);
    const supabase = getSupabaseAdminClient();
    const isHrHead = await isHrHeadUser(supabase, ctx.firebaseUser.uid);
    const canManage =
      ctx.role === 'super_admin' ||
      (isHrHead && !ctx.deniedPermissions.includes('circulars.create')) ||
      ctx.hasPermission('circulars.create') ||
      ctx.hasPermission('circulars.manage');
    const canDelete =
      ctx.role === 'super_admin' ||
      (isHrHead && !ctx.deniedPermissions.includes('circulars.delete')) ||
      ctx.hasPermission('circulars.delete');
    return { canManage, canDelete };
  } catch {
    // Allow unauthenticated callers to still read open/closed circulars cleanly
    try {
      const token = authHeader.slice(7).trim();
      if (token) await verifyFirebaseIdToken(token);
    } catch {
      // Ignore
    }
    return { canManage: false, canDelete: false };
  }
}

export async function GET(req: NextRequest) {
  try {
    const supabase = getSupabaseAdminClient();
    await syncCircularSchedules(supabase);

    const { canManage, canDelete } = await resolveCallerCapabilities(req);
    const includeAll = canManage && req.nextUrl.searchParams.get('includeAll') === 'true';

    let query = supabase
      .from('application_circulars')
      .select('*, department:departments(id, name, slug)')
      .order('opens_at', { ascending: false });

    if (!includeAll) {
      query = query.in('status', ['open', 'closed']);
    }

    const { data: circulars, error } = await query;
    if (error) {
      if (error.code === '42P01') {
        return NextResponse.json({
          circulars: [],
          canManageCirculars: canManage,
          canDeleteCirculars: canDelete,
          migrationPending: true,
        });
      }
      return NextResponse.json({ error: 'Unable to load application circulars.' }, { status: 500 });
    }

    const ids = (circulars || []).map((c) => c.id);
    const countMap = new Map<string, number>();
    if (ids.length > 0 && canManage) {
      const { data: apps } = await supabase
        .from('membership_applications')
        .select('circular_id')
        .in('circular_id', ids);
      for (const a of apps || []) {
        if (a.circular_id) {
          countMap.set(a.circular_id, (countMap.get(a.circular_id) || 0) + 1);
        }
      }
    }

    return NextResponse.json({
      circulars: (circulars || []).map((c) => ({
        ...c,
        application_count: countMap.get(c.id) || 0,
      })),
      canManageCirculars: canManage,
      canDeleteCirculars: canDelete,
    });
  } catch {
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const supabase = getSupabaseAdminClient();
    const isHrHead = await isHrHeadUser(supabase, ctx.firebaseUser.uid);

    const allowed =
      ctx.role === 'super_admin' ||
      (isHrHead && !ctx.deniedPermissions.includes('circulars.create')) ||
      ctx.hasPermission('circulars.create') ||
      ctx.hasPermission('circulars.manage');

    if (!allowed) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/circulars (POST)',
        reason: 'Only Super Admin, HR Head, or circular managers can publish application circulars',
      });
      return NextResponse.json(
        { error: 'Only Super Admin or HR Head may create Application Circulars.' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const parsed = createCircularSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid circular configuration.' }, { status: 400 });
    }

    const d = parsed.data;
    const catValidation = validateScopedCategoryInput({
      customCategory: d.customCategory,
      presetLabels: CIRCULAR_PRESET_CATEGORIES.map((c) => c.label),
      required: false,
    });
    if (!catValidation.valid) {
      return NextResponse.json({ error: catValidation.error || 'Invalid custom category.' }, { status: 400 });
    }

    const opensDate = new Date(d.opensAt);
    const closesDate = new Date(d.closesAt);
    if (Number.isNaN(opensDate.getTime()) || Number.isNaN(closesDate.getTime()) || closesDate <= opensDate) {
      return NextResponse.json(
        { error: 'Closing date/time must be strictly after the opening date/time.' },
        { status: 400 }
      );
    }

    const nowMs = Date.now();
    const computedStatus =
      d.status || (opensDate.getTime() <= nowMs && closesDate.getTime() > nowMs ? 'open' : 'scheduled');

    const insertRow: Record<string, unknown> = {
      title: d.title.trim(),
      description: d.description.trim(),
      recruitment_cycle: d.recruitmentCycle.trim(),
      custom_category: catValidation.value,
      department_id: d.departmentId || null,
      status: computedStatus,
      opens_at: opensDate.toISOString(),
      closes_at: closesDate.toISOString(),
      max_applicants: d.maxApplicants ?? null,
      created_by: ctx.firebaseUser.uid,
      created_by_email: ctx.firebaseUser.email,
      updated_by: ctx.firebaseUser.uid,
    };

    let { data: created, error } = await supabase
      .from('application_circulars')
      .insert(insertRow)
      .select('*, department:departments(id, name, slug)')
      .single();

    if (error?.code === '42703') {
      delete insertRow.custom_category;
      const retry = await supabase
        .from('application_circulars')
        .insert(insertRow)
        .select('*, department:departments(id, name, slug)')
        .single();
      created = retry.data;
      error = retry.error;
    }

    if (error) {
      if (error.code === '42P01') {
        return NextResponse.json(
          { error: 'Database migration 0007 has not been applied yet.' },
          { status: 503 }
        );
      }
      return NextResponse.json({ error: 'Failed to create application circular.' }, { status: 500 });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'application_circular_created',
      entityType: 'application_circulars',
      entityId: created.id,
      logCategory: 'security',
      targetSummary: `${created.title} (${created.status})`,
      metadata: {
        status: created.status,
        opens_at: created.opens_at,
        closes_at: created.closes_at,
      },
    });

    return NextResponse.json({ circular: created }, { status: 201 });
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
    const supabase = getSupabaseAdminClient();
    const isHrHead = await isHrHeadUser(supabase, ctx.firebaseUser.uid);

    const allowed =
      ctx.role === 'super_admin' ||
      (isHrHead && !ctx.deniedPermissions.includes('circulars.edit')) ||
      ctx.hasPermission('circulars.edit') ||
      ctx.hasPermission('circulars.manage');

    if (!allowed) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/circulars (PATCH)',
        reason: 'Missing circular update permission',
      });
      return NextResponse.json({ error: 'Permission denied.' }, { status: 403 });
    }

    const body = await req.json();
    const parsed = patchCircularSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid circular update payload.' }, { status: 400 });
    }

    const d = parsed.data;
    const { data: existing } = await supabase
      .from('application_circulars')
      .select('*')
      .eq('id', d.id)
      .maybeSingle();
    if (!existing) {
      return NextResponse.json({ error: 'Application circular not found.' }, { status: 404 });
    }

    const nextOpens = d.opensAt ? new Date(d.opensAt) : new Date(existing.opens_at);
    const nextCloses = d.closesAt ? new Date(d.closesAt) : new Date(existing.closes_at);
    if (Number.isNaN(nextOpens.getTime()) || Number.isNaN(nextCloses.getTime()) || nextCloses <= nextOpens) {
      return NextResponse.json(
        { error: 'Closing date/time must be strictly after opening date/time.' },
        { status: 400 }
      );
    }

    const updates: Record<string, unknown> = {
      updated_by: ctx.firebaseUser.uid,
    };
    if (d.title !== undefined) updates.title = d.title.trim();
    if (d.description !== undefined) updates.description = d.description.trim();
    if (d.recruitmentCycle !== undefined) updates.recruitment_cycle = d.recruitmentCycle.trim();
    if (d.customCategory !== undefined) {
      const catCheck = validateScopedCategoryInput({
        customCategory: d.customCategory,
        presetLabels: CIRCULAR_PRESET_CATEGORIES.map((c) => c.label),
        required: false,
      });
      if (!catCheck.valid) {
        return NextResponse.json({ error: catCheck.error || 'Invalid custom category.' }, { status: 400 });
      }
      updates.custom_category = catCheck.value;
    }
    if (d.departmentId !== undefined) updates.department_id = d.departmentId;
    if (d.status !== undefined) updates.status = d.status;
    if (d.opensAt !== undefined) updates.opens_at = nextOpens.toISOString();
    if (d.closesAt !== undefined) updates.closes_at = nextCloses.toISOString();
    if (d.maxApplicants !== undefined) updates.max_applicants = d.maxApplicants;

    let { data: updated, error } = await supabase
      .from('application_circulars')
      .update(updates)
      .eq('id', d.id)
      .select('*, department:departments(id, name, slug)')
      .single();

    if (error?.code === '42703') {
      delete updates.custom_category;
      const retry = await supabase
        .from('application_circulars')
        .update(updates)
        .eq('id', d.id)
        .select('*, department:departments(id, name, slug)')
        .single();
      updated = retry.data;
      error = retry.error;
    }

    if (error) {
      return NextResponse.json({ error: 'Failed to update circular.' }, { status: 500 });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'application_circular_updated',
      entityType: 'application_circulars',
      entityId: d.id,
      logCategory: 'security',
      targetSummary: `${updated.title} (${updated.status})`,
      metadata: updates,
    });

    return NextResponse.json({ circular: updated });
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
    const supabase = getSupabaseAdminClient();
    const isHrHead = await isHrHeadUser(supabase, ctx.firebaseUser.uid);

    const allowed =
      ctx.role === 'super_admin' ||
      (isHrHead && !ctx.deniedPermissions.includes('circulars.delete')) ||
      ctx.hasPermission('circulars.delete');

    if (!allowed) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/circulars (DELETE)',
        reason: 'Missing circular deletion permission',
      });
      return NextResponse.json(
        { error: 'Only Super Admin or HR Head may delete Application Circulars.' },
        { status: 403 }
      );
    }

    const id = req.nextUrl.searchParams.get('id') || '';
    if (!id) {
      return NextResponse.json({ error: 'Circular ID is required.' }, { status: 400 });
    }

    const { data: existing } = await supabase
      .from('application_circulars')
      .select('id, title')
      .eq('id', id)
      .maybeSingle();
    if (!existing) {
      return NextResponse.json({ error: 'Application circular not found.' }, { status: 404 });
    }

    const { count: linkedApps } = await supabase
      .from('membership_applications')
      .select('id', { count: 'exact', head: true })
      .eq('circular_id', id);

    if ((linkedApps || 0) > 0) {
      return NextResponse.json(
        {
          error:
            'This circular already has linked applications. Close or cancel it instead of deleting to preserve historical application audit integrity.',
        },
        { status: 409 }
      );
    }

    const { error } = await supabase.from('application_circulars').delete().eq('id', id);
    if (error) {
      return NextResponse.json({ error: 'Failed to delete circular.' }, { status: 500 });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'application_circular_deleted',
      entityType: 'application_circulars',
      entityId: id,
      logCategory: 'security',
      targetSummary: existing.title,
    });

    return NextResponse.json({ deleted: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
