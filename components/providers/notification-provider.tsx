'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

export type NotificationKind = 'success' | 'error' | 'warning' | 'info';

export interface AppNotification {
  id: string;
  kind: NotificationKind;
  title: string;
  description?: string;
  persistent?: boolean;
}

interface NotifyInput {
  title: string;
  description?: string;
  persistent?: boolean;
  durationMs?: number;
}

interface NotificationContextValue {
  notifications: AppNotification[];
  notify: {
    success: (title: string, description?: string, opts?: Omit<NotifyInput, 'title' | 'description'>) => string;
    error: (title: string, description?: string, opts?: Omit<NotifyInput, 'title' | 'description'>) => string;
    warning: (title: string, description?: string, opts?: Omit<NotifyInput, 'title' | 'description'>) => string;
    info: (title: string, description?: string, opts?: Omit<NotifyInput, 'title' | 'description'>) => string;
  };
  success: (title: string, description?: string, opts?: Omit<NotifyInput, 'title' | 'description'>) => string;
  error: (title: string, description?: string, opts?: Omit<NotifyInput, 'title' | 'description'>) => string;
  warning: (title: string, description?: string, opts?: Omit<NotifyInput, 'title' | 'description'>) => string;
  info: (title: string, description?: string, opts?: Omit<NotifyInput, 'title' | 'description'>) => string;
  dismiss: (id: string) => void;
  clearAll: () => void;
}

const NotificationContext = createContext<NotificationContextValue | null>(null);

export function friendlyErrorMessage(raw: unknown, fallback = 'An unexpected error occurred. Please try again.'): string {
  if (!raw) return fallback;
  const msg = raw instanceof Error ? raw.message : String(raw);

  // Translate Firebase Auth codes to plain, actionable language
  if (/auth\/invalid-credential|auth\/wrong-password|auth\/user-not-found/i.test(msg)) {
    return 'Invalid email or password. Double-check your credentials and try again.';
  }
  if (/auth\/email-already-in-use/i.test(msg)) {
    return 'An account with this email already exists. Try signing in instead.';
  }
  if (/auth\/too-many-requests/i.test(msg)) {
    return 'Too many attempts detected. Wait a moment before trying again.';
  }
  if (/auth\/network-request-failed|failed to fetch|networkerror/i.test(msg)) {
    return 'Network connection error. Check your internet connection and retry.';
  }
  if (/auth\/weak-password/i.test(msg)) {
    return 'Password is too weak. Use at least 8 characters.';
  }
  if (/auth\/requires-recent-login/i.test(msg)) {
    return 'Your session expired for sensitive changes. Please sign in again.';
  }

  // Strip raw technical prefixes or internal DB error artifacts
  if (/Firebase:|PGRST|SQLSTATE|42P01|42501|stack|postgres|supabase\.co/i.test(msg)) {
    return fallback;
  }

  return msg.replace(/^Error:\s*/i, '').trim() || fallback;
}

export function NotificationProvider({ children }: { children: React.ReactNode }) {
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dismiss = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const clearAll = useCallback(() => {
    for (const timer of timersRef.current.values()) {
      clearTimeout(timer);
    }
    timersRef.current.clear();
    setNotifications([]);
  }, []);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const push = useCallback(
    (kind: NotificationKind, input: NotifyInput) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const isPersistent = input.persistent ?? kind === 'error';
      setNotifications((prev) => {
        const next = [
          ...prev.slice(-4),
          {
            id,
            kind,
            title: input.title,
            description: input.description,
            persistent: isPersistent,
          },
        ];
        const liveIds = new Set(next.map((item) => item.id));
        for (const [timerId, timerHandle] of timersRef.current.entries()) {
          if (!liveIds.has(timerId)) {
            clearTimeout(timerHandle);
            timersRef.current.delete(timerId);
          }
        }
        return next;
      });

      if (!isPersistent) {
        const timeout = input.durationMs ?? (kind === 'warning' ? 6500 : 4500);
        const handle = setTimeout(() => {
          timersRef.current.delete(id);
          setNotifications((prev) => prev.filter((n) => n.id !== id));
        }, timeout);
        timersRef.current.set(id, handle);
      }
      return id;
    },
    []
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[role="dialog"]')) {
        setNotifications((prev) => (prev.length > 0 ? prev.slice(0, -1) : prev));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const notify = React.useMemo(
    () => ({
      success: (
        title: string,
        description?: string,
        opts?: Omit<NotifyInput, 'title' | 'description'>
      ) => push('success', { title, description, ...opts }),
      error: (
        title: string,
        description?: string,
        opts?: Omit<NotifyInput, 'title' | 'description'>
      ) => push('error', { title, description, persistent: opts?.persistent ?? true, ...opts }),
      warning: (
        title: string,
        description?: string,
        opts?: Omit<NotifyInput, 'title' | 'description'>
      ) => push('warning', { title, description, ...opts }),
      info: (
        title: string,
        description?: string,
        opts?: Omit<NotifyInput, 'title' | 'description'>
      ) => push('info', { title, description, ...opts }),
    }),
    [push]
  );

  return (
    <NotificationContext.Provider value={{ notifications, notify, ...notify, dismiss, clearAll }}>
      {children}

      {/* Accessible Global Toast Viewport */}
      <div
        aria-live="polite"
        aria-label="Notifications"
        className="no-print pointer-events-none fixed inset-x-4 bottom-4 z-[100] flex flex-col gap-2.5 sm:inset-x-auto sm:bottom-auto sm:right-5 sm:top-5 sm:w-96"
      >
        {notifications.map((n) => {
          const styles: Record<
            NotificationKind,
            { container: string; iconColor: string; Icon: React.ComponentType<{ className?: string }> }
          > = {
            success: {
              container: 'border-[#245C3E]/30 bg-[#F1F6F3] text-[#1B452E]',
              iconColor: 'text-[#245C3E]',
              Icon: CheckCircle2,
            },
            error: {
              container: 'border-[#9B2C2C]/35 bg-[#FBF2F1] text-[#7D2020]',
              iconColor: 'text-[#9B2C2C]',
              Icon: XCircle,
            },
            warning: {
              container: 'border-[#8A5618]/35 bg-[#FAF4E8] text-[#6E4412]',
              iconColor: 'text-[#8A5618]',
              Icon: AlertTriangle,
            },
            info: {
              container: 'border-[#2F5373]/30 bg-[#F1F5F8] text-[#223E56]',
              iconColor: 'text-[#2F5373]',
              Icon: Info,
            },
          };

          const { container, iconColor, Icon } = styles[n.kind];

          return (
            <div
              key={n.id}
              role={n.kind === 'error' ? 'alert' : 'status'}
              className={`pointer-events-auto flex items-start gap-3 rounded-xl border p-3.5 shadow-[0_8px_24px_rgba(40,35,33,0.1)] transition-colors motion-safe:animate-[orivaToastIn_200ms_cubic-bezier(0.16,1,0.3,1)] ${container}`}
            >
              <Icon className={`mt-0.5 h-4.5 w-4.5 shrink-0 ${iconColor}`} />
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-sm font-semibold leading-snug">{n.title}</p>
                {n.description && (
                  <p className="text-xs leading-relaxed opacity-90">{n.description}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismiss(n.id)}
                aria-label="Dismiss notification"
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md opacity-70 transition-opacity hover:bg-black/5 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </NotificationContext.Provider>
  );
}

export function useNotify() {
  const ctx = useContext(NotificationContext);
  if (!ctx) {
    throw new Error('useNotify must be used inside NotificationProvider');
  }
  return ctx;
}
