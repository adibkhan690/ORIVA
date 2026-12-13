import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  AuthError,
  logUnauthorizedAccess,
  requireAuth,
  writeAuditLog,
} from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { createNotification, notifySuperAdmins } from '@/lib/notifications/server-notifications';
import { recordTaskCreditEntry } from '@/lib/workflows/circulars-credits';
import { canManageDepartmentScopedTask, resolveTaskAuthority } from '@/lib/workflows/department-authority';

const submitProofSchema = z.object({
  taskId: z.string().uuid(),
  proofPaths: z.array(z.string().min(3).max(400)).min(1).max(6),
  submissionNote: z.string().max(2000).optional().default(''),
});

const reviewSubmissionSchema = z.object({
  taskId: z.string().uuid(),
  targetUserId: z.string().min(1),
  action: z.enum(['approve', 'reject', 'extend', 'excuse', 'reverse_deduction']),
  reviewNote: z.string().max(2000).optional().default(''),
  extendedUntil: z.string().nullable().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const body = await req.json();
    const parsed = submitProofSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Upload at least 1 task proof image before submitting for verification.' },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const { taskId, proofPaths, submissionNote } = parsed.data;
    const uid = ctx.firebaseUser.uid;

    const { data: task } = await supabase
      .from('tasks')
      .select('id, title, status, assigned_to')
      .eq('id', taskId)
      .maybeSingle();

    if (!task) {
      return NextResponse.json({ error: 'Task not found.' }, { status: 404 });
    }
    if (task.status === 'cancelled') {
      return NextResponse.json(
        { error: 'Cancelled tasks do not accept proof submissions.' },
        { status: 400 }
      );
    }

    const { data: directAssign } = await supabase
      .from('task_assignments')
      .select('id')
      .eq('task_id', taskId)
      .eq('user_id', uid)
      .maybeSingle();

    const isAssigned = task.assigned_to === uid || Boolean(directAssign);
    if (!isAssigned && ctx.role !== 'super_admin') {
      await logUnauthorizedAccess({
        actorUserId: uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/tasks/submissions (POST)',
        reason: 'Attempted proof submission for unassigned task',
      });
      return NextResponse.json(
        { error: 'Only assigned members may submit completion proof for this task.' },
        { status: 403 }
      );
    }

    const nowIso = new Date().toISOString();
    const { data: submission, error } = await supabase
      .from('task_submissions')
      .upsert(
        {
          task_id: taskId,
          user_id: uid,
          submission_state: 'submitted',
          proof_paths: proofPaths,
          submission_note: submissionNote.trim(),
          submitted_at: nowIso,
        },
        { onConflict: 'task_id,user_id' }
      )
      .select('*, profile:profiles!task_submissions_user_id_fkey(id, full_name, email, avatar_url)')
      .single();

    if (error) {
      if (error.code === '42P01') {
        return NextResponse.json(
          { error: 'Task submissions schema upgrade (migration 0007) is pending.' },
          { status: 503 }
        );
      }
      return NextResponse.json({ error: 'Failed to submit task completion proof.' }, { status: 500 });
    }

    if (task.status === 'todo' || task.status === 'in_progress') {
      await supabase.from('tasks').update({ status: 'in_review' }).eq('id', taskId);
    }

    await supabase.from('task_history').insert({
      task_id: taskId,
      actor_user_id: uid,
      actor_email: ctx.firebaseUser.email,
      event_type: 'proof_submitted',
      previous_value: task.status,
      new_value: 'submitted',
      note: `${proofPaths.length} proof image(s) submitted.${submissionNote ? ` Note: ${submissionNote.trim()}` : ''}`,
    });

    await notifySuperAdmins(supabase, {
      category: 'task',
      title: `Task Proof Submitted: ${task.title}`,
      body: `${ctx.profile?.full_name || ctx.firebaseUser.email} submitted completion proof (${proofPaths.length} image(s)).`,
      actionHref: '/dashboard/tasks',
      metadata: { taskId, userId: uid },
    });

    const { data: hrDept } = await supabase
      .from('departments')
      .select('head_user_id')
      .eq('slug', 'hr-and-administration')
      .maybeSingle();
    if (hrDept?.head_user_id && hrDept.head_user_id !== uid) {
      await createNotification(supabase, {
        userId: hrDept.head_user_id,
        category: 'task',
        title: `Task Proof Awaiting Verification: ${task.title}`,
        body: `${ctx.profile?.full_name || ctx.firebaseUser.email} submitted proof for verification.`,
        actionHref: '/dashboard/tasks',
        metadata: { taskId, userId: uid },
      });
    }

    await writeAuditLog({
      actorUserId: uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'task_proof_submitted',
      entityType: 'task_submissions',
      entityId: submission.id,
      metadata: { taskId, imageCount: proofPaths.length },
    });

    return NextResponse.json({ submission }, { status: 201 });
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
    const scope = resolveTaskAuthority(ctx);

    const body = await req.json();
    const parsed = reviewSubmissionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid task review payload.' }, { status: 400 });
    }

    const d = parsed.data;
    const actionAllowed =
      d.action === 'extend'
        ? scope.canExtend
        : d.action === 'excuse' || d.action === 'reverse_deduction'
          ? scope.canExcuse
          : scope.canVerifyProofs;

    if (!actionAllowed) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/tasks/submissions (PATCH)',
        reason: `Missing granular permission for action ${d.action}`,
      });
      return NextResponse.json(
        { error: 'Your current permissions do not authorize reviewing or adjusting task proofs.' },
        { status: 403 }
      );
    }

    const { data: task } = await supabase
      .from('tasks')
      .select('id, title, status, department_id, target_department_ids')
      .eq('id', d.taskId)
      .maybeSingle();
    if (!task) {
      return NextResponse.json({ error: 'Task not found.' }, { status: 404 });
    }

    if (
      !scope.canVerifyGlobally &&
      !canManageDepartmentScopedTask(scope, task.department_id, task.target_department_ids)
    ) {
      await logUnauthorizedAccess({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        resource: '/api/tasks/submissions (PATCH)',
        reason: `Cross-department task proof review blocked for task ${d.taskId}`,
      });
      return NextResponse.json(
        { error: 'You cannot verify or modify task submissions outside your headed department.' },
        { status: 403 }
      );
    }

    const { data: existingSub } = await supabase
      .from('task_submissions')
      .select('*')
      .eq('task_id', d.taskId)
      .eq('user_id', d.targetUserId)
      .maybeSingle();

    const nowIso = new Date().toISOString();

    if (d.action === 'reject' && !d.reviewNote.trim()) {
      return NextResponse.json(
        { error: 'Provide a clear rejection note so the member can resubmit corrected proof.' },
        { status: 400 }
      );
    }

    if (d.action === 'extend') {
      if (!d.extendedUntil || Number.isNaN(new Date(d.extendedUntil).getTime())) {
        return NextResponse.json({ error: 'Provide a valid extension date/time.' }, { status: 400 });
      }
      const { data: updated, error } = await supabase
        .from('task_submissions')
        .upsert(
          {
            task_id: d.taskId,
            user_id: d.targetUserId,
            submission_state: existingSub?.submission_state === 'overdue' ? 'pending' : existingSub?.submission_state || 'pending',
            extended_until: new Date(d.extendedUntil).toISOString(),
            reviewed_by: ctx.firebaseUser.uid,
            reviewed_by_email: ctx.firebaseUser.email,
            reviewed_at: nowIso,
            review_note: d.reviewNote.trim() || 'Deadline extended by administrator.',
          },
          { onConflict: 'task_id,user_id' }
        )
        .select('*')
        .single();

      if (error) {
        return NextResponse.json({ error: 'Failed to extend task deadline.' }, { status: 500 });
      }

      await createNotification(supabase, {
        userId: d.targetUserId,
        category: 'task',
        title: `Task Deadline Extended: ${task.title}`,
        body: `Your submission deadline has been extended to ${new Date(d.extendedUntil).toLocaleString()}.`,
        actionHref: '/dashboard/tasks',
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'task_deadline_extended',
        entityType: 'task_submissions',
        entityId: updated.id,
        metadata: { taskId: d.taskId, targetUserId: d.targetUserId, extendedUntil: d.extendedUntil },
      });

      return NextResponse.json({ submission: updated });
    }

    if (d.action === 'excuse' || d.action === 'reverse_deduction') {
      const reasonText =
        d.reviewNote.trim() ||
        (d.action === 'excuse'
          ? 'Marked excused by administration.'
          : 'Overdue penalty reversed by administration.');

      const { data: updated, error } = await supabase
        .from('task_submissions')
        .upsert(
          {
            task_id: d.taskId,
            user_id: d.targetUserId,
            submission_state: 'excused',
            is_excused: true,
            excuse_reason: reasonText,
            reviewed_by: ctx.firebaseUser.uid,
            reviewed_by_email: ctx.firebaseUser.email,
            reviewed_at: nowIso,
            review_note: reasonText,
          },
          { onConflict: 'task_id,user_id' }
        )
        .select('*')
        .single();

      if (error) {
        return NextResponse.json({ error: 'Failed to update excuse status.' }, { status: 500 });
      }

      // If a deduction (-1) was previously applied for this task+user, idempotently reverse (+1)
      const { data: existingDeduction } = await supabase
        .from('task_credit_ledger')
        .select('id')
        .eq('task_id', d.taskId)
        .eq('user_id', d.targetUserId)
        .eq('entry_type', 'deducted')
        .maybeSingle();

      let reversedCredit = false;
      if (existingDeduction) {
        const revRes = await recordTaskCreditEntry(supabase, {
          userId: d.targetUserId,
          taskId: d.taskId,
          submissionId: updated.id,
          entryType: 'reversed',
          delta: 1,
          reason: `Reversed overdue deduction (+1): ${reasonText}`,
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          idempotencyKey: `task_reversed:${d.taskId}:${d.targetUserId}`,
        });
        reversedCredit = revRes.inserted;
      }

      await createNotification(supabase, {
        userId: d.targetUserId,
        category: 'task',
        title: `Task Excuse / Credit Adjustment: ${task.title}`,
        body: reversedCredit
          ? `Your task submission was excused and the -1 overdue deduction was reversed (+1 credit). Note: ${reasonText}`
          : `Your task submission was marked excused. Note: ${reasonText}`,
        actionHref: '/dashboard/leaderboard',
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: d.action === 'excuse' ? 'task_submission_excused' : 'task_deduction_reversed',
        entityType: 'task_submissions',
        entityId: updated.id,
        logCategory: 'security',
        metadata: { taskId: d.taskId, targetUserId: d.targetUserId, reversedCredit, reasonText },
      });

      return NextResponse.json({ submission: updated, reversedCredit });
    }

    if (d.action === 'reject') {
      if (!existingSub) {
        return NextResponse.json({ error: 'No proof submission found to reject.' }, { status: 404 });
      }
      const { data: updated, error } = await supabase
        .from('task_submissions')
        .update({
          submission_state: 'rejected',
          reviewed_by: ctx.firebaseUser.uid,
          reviewed_by_email: ctx.firebaseUser.email,
          reviewed_at: nowIso,
          review_note: d.reviewNote.trim(),
        })
        .eq('id', existingSub.id)
        .select('*')
        .single();

      if (error) {
        return NextResponse.json({ error: 'Failed to reject submission.' }, { status: 500 });
      }

      await createNotification(supabase, {
        userId: d.targetUserId,
        category: 'task',
        title: `Task Proof Rejected: ${task.title}`,
        body: `Your proof submission requires revision: ${d.reviewNote.trim()}`,
        actionHref: '/dashboard/tasks',
      });

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'task_proof_rejected',
        entityType: 'task_submissions',
        entityId: updated.id,
        metadata: { taskId: d.taskId, targetUserId: d.targetUserId, note: d.reviewNote.trim() },
      });

      return NextResponse.json({ submission: updated });
    }

    // Approve & award +1 credit (idempotent; prevents duplicate credit awards)
    if (!existingSub || !existingSub.proof_paths || existingSub.proof_paths.length === 0) {
      return NextResponse.json(
        { error: 'At least one proof image must be submitted before approval can award task credit.' },
        { status: 400 }
      );
    }

    const { data: updated, error } = await supabase
      .from('task_submissions')
      .update({
        submission_state: 'approved',
        reviewed_by: ctx.firebaseUser.uid,
        reviewed_by_email: ctx.firebaseUser.email,
        reviewed_at: nowIso,
        review_note: d.reviewNote.trim(),
      })
      .eq('id', existingSub.id)
      .select('*')
      .single();

    if (error) {
      return NextResponse.json({ error: 'Failed to approve submission.' }, { status: 500 });
    }

    const creditRes = await recordTaskCreditEntry(supabase, {
      userId: d.targetUserId,
      taskId: d.taskId,
      submissionId: updated.id,
      entryType: 'earned',
      delta: 1,
      reason: `Task proof verified & approved for "${task.title}" (+1 credit).`,
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      idempotencyKey: `task_earned:${d.taskId}:${d.targetUserId}`,
    });

    await supabase.from('tasks').update({ status: 'completed' }).eq('id', d.taskId);

    await createNotification(supabase, {
      userId: d.targetUserId,
      category: 'task',
      title: `Task Proof Approved (+1 Credit): ${task.title}`,
      body: creditRes.duplicate
        ? `Your completion proof for "${task.title}" is approved.`
        : `Your completion proof was verified (+1 credit awarded to your leaderboard score).`,
      actionHref: '/dashboard/leaderboard',
    });

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'task_proof_approved',
      entityType: 'task_submissions',
      entityId: updated.id,
      logCategory: 'security',
      metadata: {
        taskId: d.taskId,
        targetUserId: d.targetUserId,
        creditAwarded: creditRes.inserted,
      },
    });

    return NextResponse.json({
      submission: updated,
      creditAwarded: creditRes.inserted,
      duplicateCreditPrevented: creditRes.duplicate,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
