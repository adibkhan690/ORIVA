import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth } from '@/lib/auth/server-auth';
import {
  OrivaAiError,
  confirmAiProposedAction,
  runOrivaAiAssistant,
} from '@/lib/ai/oriva-assistant';
import { checkRateLimit } from '@/lib/rate-limit';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const moduleEnum = z.enum([
  'command_centre',
  'digital_id',
  'events',
  'knowledge',
  'analytics',
  'support',
]);

const assistantRequestSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('ask'),
    module: moduleEnum.default('command_centre'),
    prompt: z.string().min(2).max(1200),
  }),
  z.object({
    mode: z.literal('confirm_action'),
    module: moduleEnum.default('command_centre'),
    actionType: z.enum(['navigate', 'draft_support_ticket']),
    targetHref: z.string().max(240).optional(),
    draftPayload: z
      .object({
        category: z.enum([
          'general',
          'membership',
          'ticketing',
          'payment',
          'technical',
          'governance',
        ]),
        priority: z.enum(['low', 'normal', 'high']).default('normal'),
        subject: z.string().min(3).max(180),
        description: z.string().min(5).max(2000),
      })
      .optional(),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const rl = checkRateLimit(`oriva_ai:${ctx.firebaseUser.uid}`, 20, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'AI rate limit reached. Please wait a minute before trying again.' },
        { status: 429 }
      );
    }

    const body = await req.json();
    const parsed = assistantRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid ORIVA AI request.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();

    if (parsed.data.mode === 'confirm_action') {
      const outcome = await confirmAiProposedAction({
        supabase,
        ctx,
        module: parsed.data.module,
        actionType: parsed.data.actionType,
        targetHref: parsed.data.targetHref,
        draftPayload: parsed.data.draftPayload,
      });
      return NextResponse.json(outcome);
    }

    const result = await runOrivaAiAssistant({
      supabase,
      ctx,
      module: parsed.data.module,
      prompt: parsed.data.prompt,
    });

    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    if (err instanceof OrivaAiError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to process ORIVA AI request.' }, { status: 500 });
  }
}
