'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Bell, Lock, Save } from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';

interface NotificationPrefsState {
  email_enabled: boolean;
  event_reminders: boolean;
  application_updates: boolean;
  payment_updates: boolean;
}

export function NotificationPreferencesCard() {
  const { authFetch, firebaseUser } = useAuth();
  const notify = useNotify();
  const [prefs, setPrefs] = useState<NotificationPrefsState>({
    email_enabled: true,
    event_reminders: true,
    application_updates: true,
    payment_updates: true,
  });
  const [migrationPending, setMigrationPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const isVerified = Boolean(firebaseUser?.emailVerified);

  const loadPrefs = useCallback(async () => {
    try {
      const res = await authFetch('/api/notifications/preferences');
      const data = await res.json();
      if (res.ok && data.preferences) {
        setPrefs({
          email_enabled: Boolean(data.preferences.email_enabled),
          event_reminders: Boolean(data.preferences.event_reminders),
          application_updates: Boolean(data.preferences.application_updates),
          payment_updates: Boolean(data.preferences.payment_updates),
        });
        setMigrationPending(Boolean(data.migrationPending));
      }
    } catch {
      notify.error('Connection error', 'Could not load notification preferences.');
    } finally {
      setLoading(false);
    }
  }, [authFetch, notify]);

  useEffect(() => {
    if (isVerified) {
      void Promise.resolve().then(() => loadPrefs());
    }
  }, [isVerified, loadPrefs]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await authFetch('/api/notifications/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(prefs),
      });
      const data = await res.json();
      if (res.ok) {
        notify.success('Preferences saved', 'Your email notification settings have been updated.');
      } else {
        notify.error('Save failed', data.error || 'Unable to save preferences.');
      }
    } catch {
      notify.error('Connection error', 'Could not save notification preferences.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-xl border border-[#DDD4C6] bg-[#FFFCF7] p-6 space-y-4">
      <div className="flex items-center gap-2">
        <Bell className="h-4 w-4 text-[#571C2C]" />
        <h2 className="font-display text-lg font-semibold text-[#282321]">
          Email Notification Preferences
        </h2>
      </div>
      <p className="text-xs text-[#665E59]">
        Choose which optional ORIVA updates you receive by email. Critical security and account status alerts remain active at all times.
      </p>

      {migrationPending && (
        <div className="rounded-lg border border-[#8A5618]/30 bg-[#FAF4E8] p-3 text-xs text-[#6E4412]">
          Apply migration <span className="font-mono">0011_oriva_platform_redesign.sql</span> to persist custom notification preferences.
        </div>
      )}

      {loading ? (
        <div className="h-24 oriva-skeleton rounded-lg bg-[#F8F4ED]" />
      ) : (
        <div className="space-y-3 text-sm">
          <div className="flex items-center justify-between rounded-lg border border-[#DDD4C6] bg-[#F8F4ED]/70 px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <Lock className="h-3.5 w-3.5 text-[#571C2C]" />
              <div>
                <p className="text-xs font-semibold text-[#282321]">Security &amp; Account Alerts</p>
                <p className="text-[11px] text-[#665E59]">Mandatory notifications cannot be disabled.</p>
              </div>
            </div>
            <span className="text-xs font-medium text-[#245C3E]">Always On</span>
          </div>

          {(
            [
              ['email_enabled', 'Enable optional email notifications', 'Master switch for non-security emails.'],
              ['event_reminders', 'Event reminders & schedule changes', 'Receive reminders for events you registered for.'],
              ['application_updates', 'Membership application updates', 'Status changes on drafts and reviews.'],
              ['payment_updates', 'Payment verification updates', 'Receipts verified, rejected, or waived.'],
            ] as const
          ).map(([key, label, desc]) => (
            <label
              key={key}
              className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3.5 py-2.5"
            >
              <div>
                <p className="text-xs font-medium text-[#282321]">{label}</p>
                <p className="text-[11px] text-[#665E59]">{desc}</p>
              </div>
              <input
                type="checkbox"
                checked={prefs[key]}
                disabled={key !== 'email_enabled' && !prefs.email_enabled}
                onChange={(e) => setPrefs((p) => ({ ...p, [key]: e.target.checked }))}
                className="h-4 w-4 accent-[#571C2C]"
              />
            </label>
          ))}

          <div className="pt-1">
            <button
              type="button"
              disabled={saving || migrationPending}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#571C2C] px-4 py-2 text-xs font-medium text-[#F8F4ED] hover:bg-[#38121F] disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? 'Saving...' : 'Save Preferences'}</span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
