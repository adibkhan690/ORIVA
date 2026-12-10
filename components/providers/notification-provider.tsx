'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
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

  const dismiss = useCallback((id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const clearAll = useCallback(() => {
    setNotifications([]);
  }, []);

  const push = useCallback(
    (kind: NotificationKind, input: NotifyInput) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const isPersistent = input.persistent ?? kind === 'error';
      setNotifications((prev) => [
        ...prev.slice(-4),
        {
          id,
          kind,
          title: input.title,
          description: input.description,
          persistent: isPersistent,
        },
      ]);

      if (!isPersistent) {
        const timeout = input.durationMs ?? (kind === 'warning' ? 6500 : 4500);
        setTimeout(() => {
          setNotifications((prev) => prev.filter((n) => n.id !== id));
        }, timeout);
      }
      return id;
    },
    []
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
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
              container: 'border-[#166534]/35 bg-[#ECFDF5] text-[#14532D]',
              iconColor: 'text-[#166534]',
              Icon: CheckCircle2,
            },
            error: {
              container: 'border-[#B91C1C]/40 bg-[#FEF2F2] text-[#7F1D1D]',
              iconColor: 'text-[#B91C1C]',
              Icon: XCircle,
            },
            warning: {
              container: 'border-[#B45309]/40 bg-[#FFFBEB] text-[#78350F]',
              iconColor: 'text-[#B45309]',
              Icon: AlertTriangle,
            },
            info: {
              container: 'border-[#8A112C]/30 bg-[#FFFDF8] text-[#1E1617]',
              iconColor: 'text-[#8A112C]',
              Icon: Info,
            },
          };

          const { container, iconColor, Icon } = styles[n.kind];

          return (
            <div
              key={n.id}
              role={n.kind === 'error' ? 'alert' : 'status'}
              className={`pointer-events-auto flex items-start gap-3 rounded-xl border p-3.5 shadow-lg transition-all ${container}`}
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
