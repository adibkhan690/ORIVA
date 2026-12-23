import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import {
  checkMembershipApplicationEligibility,
  hasNonWhitespaceText,
  normalizeInstagramAccount,
  normalizePhoneNumber,
} from '@/lib/validation/membership';
import {
  notifyAuthorizedReviewers,
  recordMembershipTransition,
} from '@/lib/notifications/server-notifications';
import { enqueueApplicationReceivedEmail } from '@/lib/notifications/email-workflows';
import { syncCircularSchedules } from '@/lib/workflows/circulars-credits';

const applicationSchema = z.object({
  id: z.string().uuid().optional(),
  circularId: z.string().uuid().nullable().optional(),
  fullName: z.string().max(120).optional().default(''),
  email: z.string().max(160).optional().default(''),
  dateOfBirth: z.string().max(20).optional().default(''),
  cityCountry: z.string().max(160).optional().default(''),
  phoneCountryCode: z.string().max(10).optional().default('+880'),
  phoneNumber: z.string().max(40).optional().default(''),
  instagramInput: z.string().max(200).optional().default(''),
  educationBackground: z.string().max(300).optional().default(''),
  currentOccupation: z.string().max(200).optional().default(''),
  skills: z.string().max(1000).optional().default(''),
  availabilityHours: z.string().max(120).optional().default(''),
  preferredDepartmentId: z.string().uuid().nullable().optional(),
  motivation: z.string().max(4000).optional().default(''),
  experienceSummary: z.string().max(4000).optional().default(''),
  cvOptionalPath: z.string().max(300).optional().default(''),
  documentPaths: z.array(z.string().max(300)).max(5).optional().default([]),
  accuracyConfirmed: z.boolean().optional().default(false),
  action: z.enum(['save_draft', 'submit', 'withdraw']).default('submit'),
});

async function hydrateApplications(
  supabase: ReturnType<typeof getSupabaseAdminClient>,
  rows: Record<string, unknown>[]
) {
  if (rows.length === 0) return [];
  const deptIds = Array.from(
    new Set(
      rows
        .flatMap((r) => [
          r.preferred_department_id as string | null | undefined,
          r.approved_department_id as string | null | undefined,
          r.requested_department_id as string | null | undefined,
        ])
        .filter((id): id is string => Boolean(id))
    )
  );
  const circularIds = Array.from(
    new Set(
      rows
        .map((r) => r.circular_id as string | null | undefined)
        .filter((id): id is string => Boolean(id))
    )
  );

  const [deptsRes, circsRes] = await Promise.all([
    deptIds.length > 0
      ? supabase.from('departments').select('id, name, slug').in('id', deptIds)
      : Promise.resolve({ data: [] as { id: string; name: string; slug: string }[] }),
    circularIds.length > 0
      ? supabase
          .from('application_circulars')
          .select('id, title, recruitment_cycle, status, department_id')
          .in('id', circularIds)
      : Promise.resolve({
          data: [] as {
            id: string;
            title: string;
            recruitment_cycle: string;
            status: string;
            department_id: string | null;
          }[],
        }),
  ]);

  const deptMap = new Map((deptsRes.data || []).map((d) => [d.id, d]));
  const circMap = new Map((circsRes.data || []).map((c) => [c.id, c]));

  return rows.map((row) => {
    const deptKey =
      (row.preferred_department_id as string | null) ||
      (row.approved_department_id as string | null) ||
      (row.requested_department_id as string | null) ||
      null;
    const circKey = (row.circular_id as string | null) || null;
    return {
      ...row,
      department: deptKey ? deptMap.get(deptKey) || null : null,
      circular: circKey ? circMap.get(circKey) || null : null,
    };
  });
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const supabase = getSupabaseAdminClient();
    await syncCircularSchedules(supabase);
    const canReviewAll =
      ctx.role === 'super_admin' ||
      ctx.hasPermission('members.view') ||
      ctx.hasPermission('members.edit') ||
      ctx.hasPermission('approvals.view') ||
      ctx.hasPermission('review_applications');

    const scope = req.nextUrl.searchParams.get('scope');
    let query = supabase
      .from('membership_applications')
      .select('*')
      .order('created_at', { ascending: false });

    if (!canReviewAll || scope === 'mine') {
      query = query.eq('applicant_user_id', ctx.firebaseUser.uid);
    }

    const { data, error } = await query;
    if (error) {
      console.error('Applications GET error:', error);
      return NextResponse.json({ error: 'Unable to load applications.' }, { status: 500 });
    }

    const hydrated = await hydrateApplications(
      supabase,
      (data || []) as Record<string, unknown>[]
    );

    const eligibility =
      !canReviewAll || scope === 'mine'
        ? await checkMembershipApplicationEligibility(supabase, ctx.firebaseUser.uid, ctx.role)
        : null;

    return NextResponse.json({ applications: hydrated, eligibility });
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
    const parsed = applicationSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid application payload.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const data = parsed.data;

    // Handle Withdrawal separately without requiring full field validation
    if (data.action === 'withdraw') {
      if (!data.id) {
        return NextResponse.json({ error: 'Application ID is required to withdraw.' }, { status: 400 });
      }
      const { data: existing } = await supabase
        .from('membership_applications')
        .select('*')
        .eq('id', data.id)
        .eq('applicant_user_id', ctx.firebaseUser.uid)
        .maybeSingle();

      if (!existing) {
        return NextResponse.json({ error: 'Application not found.' }, { status: 404 });
      }
      if (!['draft', 'submitted'].includes(existing.status)) {
        return NextResponse.json(
          { error: 'Applications currently under review or finalized cannot be withdrawn.' },
          { status: 400 }
        );
      }

      const { data: updated, error } = await supabase
        .from('membership_applications')
        .update({ status: 'withdrawn' })
        .eq('id', data.id)
        .select('*')
        .single();

      if (error || !updated) {
        console.error('Application withdraw error:', error);
        return NextResponse.json({ error: 'Failed to withdraw application.' }, { status: 500 });
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'application_withdrawn',
        entityType: 'membership_applications',
        entityId: updated.id,
      });

      const [hydratedUpdated] = await hydrateApplications(supabase, [
        updated as Record<string, unknown>,
      ]);
      return NextResponse.json({ application: hydratedUpdated || updated });
    }

    // Check eligibility gate
    const eligibility = await checkMembershipApplicationEligibility(
      supabase,
      ctx.firebaseUser.uid,
      ctx.role
    );

    let existingRecord: { id: string; status: string; submitted_at: string | null } | null = null;
    if (data.id) {
      const { data: found } = await supabase
        .from('membership_applications')
        .select('id, status, submitted_at')
        .eq('id', data.id)
        .eq('applicant_user_id', ctx.firebaseUser.uid)
        .maybeSingle();
      if (!found) {
        return NextResponse.json({ error: 'Application not found.' }, { status: 404 });
      }
      if (!['draft', 'submitted'].includes(found.status)) {
        return NextResponse.json(
          { error: 'Applications currently under review or finalized cannot be edited.' },
          { status: 400 }
        );
      }
      existingRecord = found;
    }

    const editingOwnPending =
      Boolean(existingRecord) && eligibility.reasonCode === 'pending_application';
    if (!eligibility.eligibleForNewApplication && !editingOwnPending) {
      return NextResponse.json(
        { error: eligibility.message, reasonCode: eligibility.reasonCode },
        { status: eligibility.reasonCode === 'pending_application' ? 409 : 403 }
      );
    }

    const isSubmit = data.action === 'submit';

    // Resolve and validate Application Circular first so fixed-department locks & capacity work reliably
    let resolvedCircularId: string | null = data.circularId || null;
    let selectedCircular: {
      id: string;
      status: string;
      opens_at: string;
      closes_at: string;
      department_id: string | null;
      max_applicants: number | null;
    } | null = null;

    if (isSubmit || resolvedCircularId) {
      await syncCircularSchedules(supabase);
      const nowIso = new Date().toISOString();
      if (resolvedCircularId) {
        const { data: selectedCirc } = await supabase
          .from('application_circulars')
          .select('id, status, opens_at, closes_at, department_id, max_applicants')
          .eq('id', resolvedCircularId)
          .maybeSingle();
        if (
          isSubmit &&
          (!selectedCirc ||
            selectedCirc.status !== 'open' ||
            new Date(selectedCirc.opens_at).toISOString() > nowIso ||
            new Date(selectedCirc.closes_at).toISOString() < nowIso)
        ) {
          return NextResponse.json(
            {
              error: 'Select a currently open ORIVA Application Circular.',
              fieldErrors: { circularId: 'Select a currently open ORIVA Application Circular.' },
            },
            { status: 400 }
          );
        }
        selectedCircular = selectedCirc;
      } else if (isSubmit) {
        const { data: autoCirc } = await supabase
          .from('application_circulars')
          .select('id, status, opens_at, closes_at, department_id, max_applicants')
          .eq('status', 'open')
          .lte('opens_at', nowIso)
          .gte('closes_at', nowIso)
          .order('opens_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (!autoCirc) {
          return NextResponse.json(
            {
              error: 'No open Application Circular is accepting submissions.',
              fieldErrors: { circularId: 'No open Application Circular is accepting submissions.' },
            },
            { status: 400 }
          );
        }
        resolvedCircularId = autoCirc.id;
        selectedCircular = autoCirc;
      }
    }

    // Enforce circular maximum applicant capacity on submit
    if (isSubmit && selectedCircular?.max_applicants && selectedCircular.max_applicants > 0) {
      let countQuery = supabase
        .from('membership_applications')
        .select('id', { count: 'exact', head: true })
        .eq('circular_id', selectedCircular.id)
        .in('status', ['submitted', 'under_review', 'approved']);
      if (existingRecord?.id) {
        countQuery = countQuery.neq('id', existingRecord.id);
      }
      const { count } = await countQuery;
      if ((count ?? 0) >= selectedCircular.max_applicants) {
        return NextResponse.json(
          {
            error: 'This recruitment circular has reached its maximum applicant capacity.',
            fieldErrors: {
              circularId: 'This recruitment circular has reached its maximum applicant capacity.',
            },
          },
          { status: 409 }
        );
      }
    }

    // Enforce fixed-department lock when circular specifies department_id
    const lockedDeptId = selectedCircular?.department_id || null;
    const effectivePreferredDepartmentId = lockedDeptId || data.preferredDepartmentId || null;

    // Strict validation on all mandatory fields (except CV/Resume which is strictly optional)
    const fieldErrors: Record<string, string> = {};
    const trimmedName = data.fullName.trim();
    const effectiveEmail = (data.email || ctx.firebaseUser.email || '').trim().toLowerCase();

    if (lockedDeptId && data.preferredDepartmentId && data.preferredDepartmentId !== lockedDeptId) {
      fieldErrors.preferredDepartmentId =
        'This circular recruits exclusively for its assigned department. Department selection is locked.';
    }

    if (!hasNonWhitespaceText(trimmedName, 2)) {
      fieldErrors.fullName = 'Full name is required (at least 2 non-space characters).';
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(effectiveEmail)) {
      fieldErrors.email = 'A valid email address is required.';
    }

    const phoneResult =
      hasNonWhitespaceText(data.phoneNumber) || isSubmit
        ? normalizePhoneNumber(data.phoneCountryCode, data.phoneNumber)
        : {
            valid: true,
            countryCode: data.phoneCountryCode || '+880',
            nationalNumber: '',
            normalized: '',
          };

    if (isSubmit && !phoneResult.valid) {
      fieldErrors.phoneNumber = phoneResult.error || 'Valid contact phone number is mandatory.';
    } else if (hasNonWhitespaceText(data.phoneNumber) && !phoneResult.valid) {
      fieldErrors.phoneNumber = phoneResult.error || 'Invalid phone number format.';
    }

    const igResult =
      hasNonWhitespaceText(data.instagramInput) || isSubmit
        ? normalizeInstagramAccount(data.instagramInput)
        : { valid: true, handle: '', normalizedUrl: '' };

    if (isSubmit && !igResult.valid) {
      fieldErrors.instagramInput = igResult.error || 'Valid Instagram account is mandatory.';
    } else if (hasNonWhitespaceText(data.instagramInput) && !igResult.valid) {
      fieldErrors.instagramInput = igResult.error || 'Invalid Instagram account format.';
    }

    if (isSubmit) {
      if (!data.dateOfBirth || !/^\d{4}-\d{2}-\d{2}$/.test(data.dateOfBirth)) {
        fieldErrors.dateOfBirth = 'Date of birth is mandatory.';
      } else {
        const dobDate = new Date(`${data.dateOfBirth}T00:00:00Z`);
        if (Number.isNaN(dobDate.getTime()) || dobDate > new Date()) {
          fieldErrors.dateOfBirth = 'Enter a valid past date of birth.';
        }
      }
      if (!hasNonWhitespaceText(data.cityCountry, 2)) {
        fieldErrors.cityCountry = 'City and country are mandatory.';
      }
      if (!hasNonWhitespaceText(data.educationBackground, 2)) {
        fieldErrors.educationBackground = 'Educational background is mandatory.';
      }
      if (!hasNonWhitespaceText(data.currentOccupation, 2)) {
        fieldErrors.currentOccupation = 'Current occupation or role is mandatory.';
      }
      if (!hasNonWhitespaceText(data.skills, 2)) {
        fieldErrors.skills = 'Skills and competencies are mandatory.';
      }
      if (!hasNonWhitespaceText(data.availabilityHours, 1)) {
        fieldErrors.availabilityHours = 'Weekly availability is mandatory.';
      }
      if (!effectivePreferredDepartmentId) {
        fieldErrors.preferredDepartmentId = 'Preferred department selection is mandatory.';
      } else {
        const { data: deptExists } = await supabase
          .from('departments')
          .select('id, status')
          .eq('id', effectivePreferredDepartmentId)
          .maybeSingle();
        if (!deptExists || (deptExists.status && deptExists.status !== 'active')) {
          fieldErrors.preferredDepartmentId = 'Select an active department.';
        }
      }
      if (!hasNonWhitespaceText(data.motivation, 10)) {
        fieldErrors.motivation = 'Statement of motivation must be at least 10 characters.';
      }
      if (!hasNonWhitespaceText(data.experienceSummary, 5)) {
        fieldErrors.experienceSummary = 'Relevant experience summary is mandatory (min. 5 characters).';
      }
      if (!data.accuracyConfirmed) {
        fieldErrors.accuracyConfirmed = 'You must confirm accuracy of all submitted details.';
      }
    }

    if (Object.keys(fieldErrors).length > 0) {
      const firstError = Object.values(fieldErrors)[0];
      return NextResponse.json({ error: firstError, fieldErrors }, { status: 400 });
    }

    const mergedDocPaths = Array.from(
      new Set([
        ...(data.cvOptionalPath ? [data.cvOptionalPath] : []),
        ...(data.documentPaths || []),
      ])
    ).slice(0, 5);

    const payloadColumns = {
      full_name: trimmedName,
      email: effectiveEmail,
      phone: phoneResult.normalized || data.phoneNumber.trim(),
      instagram_input: data.instagramInput.trim(),
      instagram_handle: igResult.handle,
      date_of_birth: data.dateOfBirth || null,
      city_country: data.cityCountry.trim(),
      education_background: data.educationBackground.trim(),
      current_occupation: data.currentOccupation.trim(),
      skills: data.skills.trim(),
      availability_hours: data.availabilityHours.trim(),
      preferred_department_id: effectivePreferredDepartmentId,
      requested_department_id: effectivePreferredDepartmentId,
      circular_id: resolvedCircularId,
      motivation: data.motivation.trim(),
      experience_summary: data.experienceSummary.trim(),
      cv_optional_path: data.cvOptionalPath.trim(),
      document_paths: mergedDocPaths,
      accuracy_confirmed: Boolean(data.accuracyConfirmed),
    };

    if (existingRecord) {
      const nextStatus = isSubmit ? 'submitted' : 'draft';
      let { data: updated, error } = await supabase
        .from('membership_applications')
        .update({
          ...payloadColumns,
          status: nextStatus,
          submitted_at: isSubmit
            ? existingRecord.submitted_at || new Date().toISOString()
            : existingRecord.submitted_at,
        })
        .eq('id', existingRecord.id)
        .select('*')
        .single();

      if (error?.code === '42703') {
        const {
          requested_department_id: _omitReq,
          circular_id: _omitCirc,
          ...legacyColumns
        } = payloadColumns;
        void _omitReq;
        void _omitCirc;
        const retry = await supabase
          .from('membership_applications')
          .update({
            ...legacyColumns,
            status: nextStatus,
            submitted_at: isSubmit
              ? existingRecord.submitted_at || new Date().toISOString()
              : existingRecord.submitted_at,
          })
          .eq('id', existingRecord.id)
          .select('*')
          .single();
        updated = retry.data;
        error = retry.error;
      }

      if (error || !updated) {
        console.error('Application update error:', error);
        if (error?.code === '42703') {
          return NextResponse.json(
            { error: 'Membership schema upgrade is pending. Contact an administrator to complete setup.' },
            { status: 503 }
          );
        }
        return NextResponse.json({ error: 'Failed to update application.' }, { status: 500 });
      }

      if (isSubmit && phoneResult.normalized) {
        await supabase
          .from('profiles')
          .update({ phone: phoneResult.normalized, full_name: trimmedName })
          .eq('id', ctx.firebaseUser.uid)
          .eq('phone', '');
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: `application_${nextStatus}`,
        entityType: 'membership_applications',
        entityId: updated.id,
      });

      if (isSubmit) {
        if (existingRecord.status === 'draft') {
          if (ctx.role === 'public_visitor') {
            await supabase
              .from('user_roles')
              .update({ role: 'applicant' })
              .eq('user_id', ctx.firebaseUser.uid)
              .eq('role', 'public_visitor');
          }

          await recordMembershipTransition(supabase, {
            userId: ctx.firebaseUser.uid,
            previousStatus: 'none',
            newStatus: 'applicant',
            actorUserId: ctx.firebaseUser.uid,
            actorEmail: ctx.firebaseUser.email,
            reason: 'Membership application submitted',
          });
        }

        await notifyAuthorizedReviewers(supabase, {
          category: 'approval',
          title: 'New Membership Application Submitted',
          body: `${trimmedName} submitted an application for review.`,
          actionHref: '/admin/approvals',
          metadata: { applicationId: updated.id },
        });

        await enqueueApplicationReceivedEmail(supabase, {
          applicationId: updated.id,
          recipientUserId: ctx.firebaseUser.uid,
          recipientEmail: updated.email || ctx.firebaseUser.email,
          applicantName: trimmedName,
        });
      }

      const [hydratedUpdated] = await hydrateApplications(supabase, [
        updated as Record<string, unknown>,
      ]);
      return NextResponse.json({ application: hydratedUpdated || updated });
    }

    const initialStatus = isSubmit ? 'submitted' : 'draft';
    let { data: created, error } = await supabase
      .from('membership_applications')
      .insert({
        applicant_user_id: ctx.firebaseUser.uid,
        ...payloadColumns,
        status: initialStatus,
        submitted_at: isSubmit ? new Date().toISOString() : null,
      })
      .select('*')
      .single();

    if (error?.code === '42703') {
      const {
        requested_department_id: _omitReq,
        circular_id: _omitCirc,
        ...legacyColumns
      } = payloadColumns;
      void _omitReq;
      void _omitCirc;
      const retry = await supabase
        .from('membership_applications')
        .insert({
          applicant_user_id: ctx.firebaseUser.uid,
          ...legacyColumns,
          status: initialStatus,
          submitted_at: isSubmit ? new Date().toISOString() : null,
        })
        .select('*')
        .single();
      created = retry.data;
      error = retry.error;
    }

    if (error || !created) {
      console.error('Application insert error:', error);
      if (error?.code === '42703') {
        return NextResponse.json(
          { error: 'Membership schema upgrade is pending. Contact an administrator to complete setup.' },
          { status: 503 }
        );
      }
      if (error?.code === '23505') {
        return NextResponse.json(
          { error: 'You already have an active membership application under review.' },
          { status: 409 }
        );
      }
      return NextResponse.json({ error: 'Failed to create membership application.' }, { status: 500 });
    }

    if (isSubmit) {
      if (phoneResult.normalized) {
        await supabase
          .from('profiles')
          .update({ phone: phoneResult.normalized, full_name: trimmedName })
          .eq('id', ctx.firebaseUser.uid)
          .eq('phone', '');
      }

      if (ctx.role === 'public_visitor') {
        await supabase
          .from('user_roles')
          .update({ role: 'applicant' })
          .eq('user_id', ctx.firebaseUser.uid)
          .eq('role', 'public_visitor');
      }

      await recordMembershipTransition(supabase, {
        userId: ctx.firebaseUser.uid,
        previousStatus: 'none',
        newStatus: 'applicant',
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        reason: 'Membership application submitted',
      });

      await notifyAuthorizedReviewers(supabase, {
        category: 'approval',
        title: 'New Membership Application Submitted',
        body: `${trimmedName} submitted an application for review.`,
        actionHref: '/admin/approvals',
        metadata: { applicationId: created.id, circularId: resolvedCircularId },
      });

      await enqueueApplicationReceivedEmail(supabase, {
        applicationId: created.id,
        recipientUserId: ctx.firebaseUser.uid,
        recipientEmail: created.email || ctx.firebaseUser.email,
        applicantName: trimmedName,
      });
    }

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: `application_${initialStatus}`,
      entityType: 'membership_applications',
      entityId: created.id,
    });

    const [hydratedCreated] = await hydrateApplications(supabase, [
      created as Record<string, unknown>,
    ]);
    return NextResponse.json({ application: hydratedCreated || created }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('Applications POST error:', err);
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
