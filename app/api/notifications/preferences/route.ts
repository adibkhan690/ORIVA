import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const prefsSchema = z.object({
  email_enabled: z.boolean(),
  event_reminders: z.boolean(),
  application_updates: z.boolean(),
  payment_updates: z.boolean(),
});

const DEFAULT_PREFS = {
  email_enabled: true,
  event_reminders: true,
  application_updates: true,
  payment_updates: true,
  security_alerts_locked: true,
};

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const supabase = getSupabaseAdminClient();
    const { data, error } = await supabase
      .from('notification_preferences')
      .select('email_enabled, event_reminders, application_updates, payment_updates, updated_at')
      .eq('user_id', ctx.firebaseUser.uid)
      .maybeSingle();

    if (error) {
      return NextResponse.json({ preferences: DEFAULT_PREFS, migrationPending: true });
    }

    return NextResponse.json({
      preferences: data
        ? { ...data, security_alerts_locked: true }
        : DEFAULT_PREFS,
      migrationPending: false,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to load notification preferences.' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const body = await req.json();
    const parsed = prefsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid preferences payload.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const { data, error } = await supabase
      .from('notification_preferences')
      .upsert(
        {
          user_id: ctx.firebaseUser.uid,
          email_enabled: parsed.data.email_enabled,
          event_reminders: parsed.data.event_reminders,
          application_updates: parsed.data.application_updates,
          payment_updates: parsed.data.payment_updates,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      )
      .select('email_enabled, event_reminders, application_updates, payment_updates, updated_at')
      .single();

    if (error) {
      return NextResponse.json(
        { error: 'Unable to save preferences. Ensure migration 0011 is applied.' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      preferences: { ...data, security_alerts_locked: true },
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
