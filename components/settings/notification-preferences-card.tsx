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
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    if (firebaseUser?.emailVerified) {
      void Promise.resolve().then(() => loadPrefs());
    }
  }, [firebaseUser, loadPrefs]);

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
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-4">
      <div className="flex items-center gap-2">
        <Bell className="h-4 w-4 text-[#8A112C]" />
        <h2 className="font-display text-lg font-semibold text-[#1E1617]">
          Email Notification Preferences
        </h2>
      </div>
      <p className="text-xs text-[#5E514F]">
        Choose which optional ORIVA updates you receive by email. Critical security and account status alerts remain active at all times.
      </p>

      {migrationPending && (
        <div className="rounded-lg border border-[#B45309]/30 bg-[#FFFBEB] p-3 text-xs text-[#92400E]">
          Apply migration <span className="font-mono">0011_oriva_platform_redesign.sql</span> to persist custom notification preferences.
        </div>
      )}

      {loading ? (
        <div className="h-24 animate-pulse rounded-lg bg-[#FAF1DF]" />
      ) : (
        <div className="space-y-3 text-sm">
          <div className="flex items-center justify-between rounded-lg border border-[#E3D4B7] bg-[#FAF1DF]/70 px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <Lock className="h-3.5 w-3.5 text-[#8A112C]" />
              <div>
                <p className="text-xs font-semibold text-[#1E1617]">Security &amp; Account Alerts</p>
                <p className="text-[11px] text-[#5E514F]">Mandatory notifications cannot be disabled.</p>
              </div>
            </div>
            <span className="text-xs font-medium text-[#166534]">Always On</span>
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
              className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-3.5 py-2.5"
            >
              <div>
                <p className="text-xs font-medium text-[#1E1617]">{label}</p>
                <p className="text-[11px] text-[#5E514F]">{desc}</p>
              </div>
              <input
                type="checkbox"
                checked={prefs[key]}
                disabled={key !== 'email_enabled' && !prefs.email_enabled}
                onChange={(e) => setPrefs((p) => ({ ...p, [key]: e.target.checked }))}
                className="h-4 w-4 accent-[#8A112C]"
              />
            </label>
          ))}

          <div className="pt-1">
            <button
              type="button"
              disabled={saving || migrationPending}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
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
