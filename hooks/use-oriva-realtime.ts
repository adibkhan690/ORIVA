'use client';

import { useEffect, useRef, useState } from 'react';
import { getSupabaseFirebaseClient } from '@/lib/supabase/client';

export type RealtimeConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'offline';

const EVENT_DEBOUNCE_MS = 150;
const STALE_VISIBILITY_RECONCILE_MS = 15_000;

/**
 * Subscribes cleanly to Supabase Realtime Postgres changes using the
 * Firebase JWT third-party auth client, debounces burst events, reconciles
 * missed changes on network reconnect / tab visibility resume, and removes
 * channels cleanly on unmount.
 */
export function useOrivaRealtime(
  tables: string[],
  onChange: () => void,
  enabled = true,
  onStatusChange?: (status: RealtimeConnectionState) => void,
  filter?: string
) {
  const tableKey = Array.from(
    new Set(tables.map((t) => t.trim()).filter(Boolean))
  )
    .sort()
    .join(',');
  const filterKey = (filter || '').trim();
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
    let debounceTimer: number | null = null;
    let hiddenSinceMs: number | null = null;
    let wasDisconnected = false;

    const triggerDebouncedChange = () => {
      if (!isMounted) return;
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        if (isMounted) {
          onChangeRef.current();
        }
      }, EVENT_DEBOUNCE_MS);
    };

    const channelName = `oriva-rt-${tableKey}-${Math.random().toString(36).slice(2, 7)}`;
    const channel = supabase.channel(channelName);

    const tableList = tableKey.split(',').filter(Boolean);
    const applyFilter = Boolean(filterKey) && tableList.length === 1;

    for (const trimmed of tableList) {
      const config: {
        event: '*';
        schema: 'public';
        table: string;
        filter?: string;
      } = {
        event: '*',
        schema: 'public',
        table: trimmed,
      };
      if (applyFilter) {
        config.filter = filterKey;
      }
      channel.on('postgres_changes', config, triggerDebouncedChange);
    }

    channel.subscribe((status) => {
      if (!isMounted) return;
      if (status === 'SUBSCRIBED') {
        setConnectionState('connected');
        onStatusRef.current?.('connected');
        if (wasDisconnected) {
          wasDisconnected = false;
          triggerDebouncedChange();
        }
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        wasDisconnected = true;
        setConnectionState('reconnecting');
        onStatusRef.current?.('reconnecting');
      } else if (status === 'CLOSED') {
        wasDisconnected = true;
        setConnectionState('offline');
        onStatusRef.current?.('offline');
      }
    });

    const handleOnline = () => {
      if (!isMounted) return;
      triggerDebouncedChange();
    };

    const handleOffline = () => {
      if (!isMounted) return;
      wasDisconnected = true;
      setConnectionState('offline');
      onStatusRef.current?.('offline');
    };

    const handleVisibilityChange = () => {
      if (!isMounted) return;
      if (document.visibilityState === 'hidden') {
        hiddenSinceMs = Date.now();
      } else if (document.visibilityState === 'visible') {
        const awayMs = hiddenSinceMs ? Date.now() - hiddenSinceMs : 0;
        hiddenSinceMs = null;
        if (wasDisconnected || awayMs >= STALE_VISIBILITY_RECONCILE_MS) {
          triggerDebouncedChange();
        }
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      isMounted = false;
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      void supabase.removeChannel(channel);
    };
  }, [tableKey, filterKey, enabled]);

  return {
    connectionState: !enabled || !tableKey ? ('offline' as const) : connectionState,
  };
}
