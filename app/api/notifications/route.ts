import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth } from '@/lib/auth/server-auth';
import { getSupabaseAdminClient } from '@/lib/supabase/server';

const patchSchema = z.object({
  notificationId: z.string().uuid().optional(),
  markAllRead: z.boolean().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const supabase = getSupabaseAdminClient();
    const uid = ctx.firebaseUser.uid;
    const category = req.nextUrl.searchParams.get('category') || '';
    const unreadOnly = req.nextUrl.searchParams.get('unreadOnly') === 'true';

    let query = supabase
      .from('notifications')
      .select('*')
      .eq('user_id', uid)
      .order('created_at', { ascending: false })
      .limit(100);

    if (category && category !== 'all') {
      query = query.eq('category', category);
    }
    if (unreadOnly) {
      query = query.eq('is_read', false);
    }

    const [listRes, countRes] = await Promise.all([
      query,
      supabase
        .from('notifications')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', uid)
        .eq('is_read', false),
    ]);

    if (listRes.error?.code === '42P01') {
      return NextResponse.json({
        notifications: [],
        unreadCount: 0,
        migrationPending: true,
      });
    }

    return NextResponse.json({
      notifications: listRes.data || [],
      unreadCount: countRes.count || 0,
    });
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
    const body = await req.json();
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid notification update request.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const uid = ctx.firebaseUser.uid;

    if (parsed.data.markAllRead) {
      await supabase
        .from('notifications')
        .update({ is_read: true })
        .eq('user_id', uid)
        .eq('is_read', false);
      return NextResponse.json({ updated: true });
    }

    if (parsed.data.notificationId) {
      await supabase
        .from('notifications')
        .update({ is_read: true })
        .eq('id', parsed.data.notificationId)
        .eq('user_id', uid);
      return NextResponse.json({ updated: true });
    }

    return NextResponse.json({ error: 'Specify notificationId or markAllRead.' }, { status: 400 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Server error.' }, { status: 500 });
  }
}
