'use client';

import { useEffect, useRef } from 'react';
import { getSupabaseFirebaseClient } from '@/lib/supabase/client';

/**
 * Subscribes efficiently to Supabase Realtime Postgres changes using the
 * Firebase JWT third-party auth client and cleans up on unmount.
 */
export function useOrivaRealtime(tables: string[], onChange: () => void, enabled = true) {
  const tableKey = tables.join(',');
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (!enabled || !tableKey) return;
    const supabase = getSupabaseFirebaseClient();
    if (!supabase) return;

    const channelName = `oriva-rt-${tableKey}-${Math.random().toString(36).slice(2, 7)}`;
    const channel = supabase.channel(channelName);

    for (const table of tableKey.split(',')) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        () => {
          onChangeRef.current();
        }
      );
    }

    channel.subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [tableKey, enabled]);
}
