import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import { verifyFirebaseIdToken } from '@/lib/firebase/server-verify';
import { writeAuditLog } from '@/lib/auth/server-auth';
import { checkSharedRateLimit, getClientIp } from '@/lib/rate-limit';
import { sanitizeStorageObjectPath } from '@/lib/security/input';
import { enqueuePaymentSubmittedEmail } from '@/lib/notifications/email-workflows';
import { appendFinancialLedgerEntry } from '@/lib/payments/ledger';

const submitPaymentSchema = z.object({
  orderId: z.string().uuid(),
  buyerEmail: z.string().email().optional(),
  method: z.enum(['bank_transfer', 'mobile_financial_service', 'cash']),
  transactionReference: z.string().min(2).max(120),
  payerAccountNote: z.string().max(400).optional().default(''),
  receiptPath: z.string().max(300).optional().default(''),
});

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const rl = await checkSharedRateLimit(`payment_submit:${ip}`, 20, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Rate limit exceeded. Please wait.' },
      {
        status: 429,
        headers: rl.retryAfterSeconds > 0 ? { 'Retry-After': String(rl.retryAfterSeconds) } : undefined,
      }
    );
  }

  try {
    const body = await req.json();
    const parsed = submitPaymentSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Please complete payment method and transaction reference.' },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const { data: order } = await supabase
      .from('orders')
      .select('*')
      .eq('id', parsed.data.orderId)
      .maybeSingle();

    if (!order) {
      return NextResponse.json({ error: 'Order not found.' }, { status: 404 });
    }

    // Authorize either signed-in owner or matching guest email
    let actorUid: string | null = null;
    const authHeader = req.headers.get('authorization') || '';
    if (authHeader.startsWith('Bearer ')) {
      try {
        const fbUser = await verifyFirebaseIdToken(authHeader.slice(7).trim());
        if (fbUser.emailVerified) {
          actorUid = fbUser.uid;
        }
      } catch {
        actorUid = null;
      }
    }

    const emailMatches =
      parsed.data.buyerEmail &&
      parsed.data.buyerEmail.trim().toLowerCase() === order.buyer_email.toLowerCase();
    const ownerMatches = Boolean(actorUid && order.buyer_user_id === actorUid);
    const authorized = order.buyer_user_id ? ownerMatches : Boolean(emailMatches);

    if (!authorized) {
      return NextResponse.json(
        { error: 'You are not authorized to submit payment for this order.' },
        { status: 403 }
      );
    }

    if (order.status === 'verified') {
      return NextResponse.json(
        { error: 'This order is already verified and tickets have been issued.' },
        { status: 400 }
      );
    }

    if (order.status === 'cancelled') {
      return NextResponse.json({ error: 'Cancelled orders cannot accept payments.' }, { status: 400 });
    }

    const { data: existingPayment } = await supabase
      .from('payments')
      .select('*')
      .eq('order_id', order.id)
      .maybeSingle();

    if (existingPayment?.status === 'verified') {
      return NextResponse.json({ error: 'Payment has already been verified.' }, { status: 400 });
    }

    let safeReceiptPath = '';
    if (parsed.data.receiptPath && parsed.data.receiptPath.trim().length > 0) {
      const sanitized = sanitizeStorageObjectPath(parsed.data.receiptPath, 300);
      const allowedOwnerPrefix =
        (sanitized && sanitized.startsWith(`${order.id}/`)) ||
        (sanitized && actorUid && sanitized.startsWith(`${actorUid}/`)) ||
        (sanitized && order.buyer_user_id && sanitized.startsWith(`${order.buyer_user_id}/`));
      if (!sanitized || !allowedOwnerPrefix) {
        return NextResponse.json(
          { error: 'Invalid payment receipt reference.' },
          { status: 400 }
        );
      }
      safeReceiptPath = sanitized;
    }

    const normalizedTxRef = parsed.data.transactionReference.trim();
    const escapedTxRef = normalizedTxRef.replace(/[\\%_]/g, '\\$&');
    const [{ data: dupOrderPays }, { data: dupMemberPays }] = await Promise.all([
      supabase
        .from('payments')
        .select('id, order_id, status')
        .ilike('transaction_reference', escapedTxRef)
        .neq('order_id', order.id)
        .in('status', ['pending', 'verified'])
        .limit(1),
      supabase
        .from('membership_payments')
        .select('id, status')
        .ilike('transaction_reference', escapedTxRef)
        .in('status', ['pending', 'verified'])
        .limit(1),
    ]);

    if ((dupOrderPays && dupOrderPays.length > 0) || (dupMemberPays && dupMemberPays.length > 0)) {
      return NextResponse.json(
        {
          error:
            'This transaction reference has already been submitted on another payment. Please verify your receipt reference.',
        },
        { status: 409 }
      );
    }

    const paymentPayload = {
      order_id: order.id,
      method: parsed.data.method,
      amount: order.total_amount,
      transaction_reference: normalizedTxRef,
      payer_account_note: parsed.data.payerAccountNote.trim(),
      receipt_path: safeReceiptPath,
      status: 'pending' as const,
      verification_notes: '',
      submitted_at: new Date().toISOString(),
    };

    const payRes = existingPayment
      ? await supabase
          .from('payments')
          .update(paymentPayload)
          .eq('id', existingPayment.id)
          .neq('status', 'verified')
          .select('*')
          .maybeSingle()
      : await supabase.from('payments').insert(paymentPayload).select('*').single();

    if (payRes.error) {
      return NextResponse.json({ error: 'Failed to save payment submission.' }, { status: 500 });
    }
    const payment = payRes.data;
    if (!payment) {
      return NextResponse.json(
        { error: 'Payment has already been verified and cannot be replaced.' },
        { status: 409 }
      );
    }

    await supabase
      .from('orders')
      .update({ status: 'payment_submitted' })
      .eq('id', order.id)
      .neq('status', 'verified')
      .neq('status', 'cancelled');

    await writeAuditLog({
      actorUserId: actorUid,
      actorEmail: order.buyer_email,
      action: 'payment_submitted',
      entityType: 'payments',
      entityId: payment.id,
      metadata: {
        order_id: order.id,
        order_number: order.order_number,
        method: parsed.data.method,
        transaction_reference: parsed.data.transactionReference.trim(),
      },
    });

    await appendFinancialLedgerEntry(supabase, {
      entryType: 'submission',
      sourceType: 'ticket_order',
      sourceId: order.id,
      amount: Number(order.total_amount || 0),
      currency: 'BDT',
      status: 'pending',
      transactionReference: normalizedTxRef,
      actorUserId: actorUid,
      actorEmail: order.buyer_email,
      reason: `Ticket order payment submitted (${order.order_number || order.id})`,
      idempotencyKey: `ledger:order_submit:${payment.id}:${normalizedTxRef}`,
      metadata: { order_number: order.order_number, method: parsed.data.method, payment_id: payment.id },
    });

    await enqueuePaymentSubmittedEmail(supabase, {
      paymentId: payment.id,
      recipientUserId: order.buyer_user_id || actorUid,
      recipientEmail: order.buyer_email,
      paymentType: 'ticket_order',
      referenceLabel: order.order_number || order.id,
      amount: Number(order.total_amount || 0),
      currency: 'BDT',
    });

    return NextResponse.json({ payment });
  } catch (err) {
    console.error('Submit payment error:', err);
    return NextResponse.json({ error: 'Server error while submitting payment.' }, { status: 500 });
  }
}
