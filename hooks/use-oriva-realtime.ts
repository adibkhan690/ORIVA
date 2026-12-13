'use client';

import { useEffect, useRef, useState } from 'react';
import { getSupabaseFirebaseClient } from '@/lib/supabase/client';

export type RealtimeConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'offline';

/**
 * Subscribes cleanly to Supabase Realtime Postgres changes using the
 * Firebase JWT third-party auth client, tracks reconnection status, and
 * cleans up channels on unmount.
 */
export function useOrivaRealtime(
  tables: string[],
  onChange: () => void,
  enabled = true,
  onStatusChange?: (status: RealtimeConnectionState) => void
) {
  const tableKey = tables.join(',');
  const onChangeRef = useRef(onChange);
  const onStatusRef = useRef(onStatusChange);
  const [connectionState, setConnectionState] = useState<RealtimeConnectionState>('connecting');

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    onStatusRef.current = onStatusChange;
  }, [onStatusChange]);

  useEffect(() => {
    if (!enabled || !tableKey) {
      return;
    }
    const supabase = getSupabaseFirebaseClient();
    if (!supabase) {
      void Promise.resolve().then(() => setConnectionState('offline'));
      return;
    }

    let isMounted = true;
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

    channel.subscribe((status) => {
      if (!isMounted) return;
      if (status === 'SUBSCRIBED') {
        setConnectionState('connected');
        onStatusRef.current?.('connected');
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        setConnectionState('reconnecting');
        onStatusRef.current?.('reconnecting');
      } else if (status === 'CLOSED') {
        setConnectionState('offline');
        onStatusRef.current?.('offline');
      }
    });

    return () => {
      isMounted = false;
      void supabase.removeChannel(channel);
    };
  }, [tableKey, enabled]);

  return {
    connectionState: !enabled || !tableKey ? ('offline' as const) : connectionState,
  };
}
