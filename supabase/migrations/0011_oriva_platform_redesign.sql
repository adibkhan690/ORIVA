-- ============================================================================
-- ORIVA Migration 0011: Platform Redesign, Financial Ledger, Payment Methods,
-- Upload Security Scanning, Background Jobs, Email Delivery Logs,
-- Notification Preferences & Reconciliation Runs
-- ============================================================================
-- Backward-compatible and idempotent.
-- Uses ONLY public.firebase_uid() and public.has_any_role(...).
-- Never deletes or modifies historical records.
-- ============================================================================

-- 1. Configurable Manual Payment Methods (Bank Transfer, bKash, Nagad, Rocket, custom)
CREATE TABLE IF NOT EXISTS public.payment_methods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name TEXT NOT NULL,
  provider TEXT NOT NULL,
  payment_type TEXT NOT NULL DEFAULT 'mobile_banking'
    CHECK (payment_type IN ('bank_transfer', 'mobile_banking', 'card_manual', 'cash_office', 'other')),
  account_holder TEXT NOT NULL DEFAULT '',
  account_number TEXT NOT NULL DEFAULT '',
  bank_name TEXT NOT NULL DEFAULT '',
  branch_name TEXT NOT NULL DEFAULT '',
  routing_or_swift TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  requires_transaction_ref BOOLEAN NOT NULL DEFAULT true,
  requires_sender_number BOOLEAN NOT NULL DEFAULT false,
  requires_proof_upload BOOLEAN NOT NULL DEFAULT true,
  is_active BOOLEAN NOT NULL DEFAULT true,
  display_order INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payment_methods_active_order
  ON public.payment_methods (is_active, display_order ASC);

ALTER TABLE public.payment_methods ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "payment_methods_read_active" ON public.payment_methods;
CREATE POLICY "payment_methods_read_active"
  ON public.payment_methods FOR SELECT
  USING (
    is_active = true
    OR public.has_any_role(ARRAY['super_admin']::text[])
  );

DROP POLICY IF EXISTS "payment_methods_super_admin_write" ON public.payment_methods;
CREATE POLICY "payment_methods_super_admin_write"
  ON public.payment_methods FOR ALL
  USING (public.has_any_role(ARRAY['super_admin']::text[]))
  WITH CHECK (public.has_any_role(ARRAY['super_admin']::text[]));

-- 2. Append-Only Financial Ledger Entries
CREATE TABLE IF NOT EXISTS public.financial_ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_type TEXT NOT NULL
    CHECK (entry_type IN (
      'submission',
      'verification',
      'collected',
      'rejection',
      'refund',
      'fee_waiver',
      'reversal',
      'adjustment'
    )),
  source_type TEXT NOT NULL
    CHECK (source_type IN ('ticket_order', 'membership_payment', 'other')),
  source_id TEXT NOT NULL,
  amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  original_amount NUMERIC(12, 2),
  currency TEXT NOT NULL DEFAULT 'BDT',
  status TEXT NOT NULL DEFAULT 'recorded',
  transaction_reference TEXT,
  payment_method_id UUID REFERENCES public.payment_methods(id) ON DELETE SET NULL,
  actor_user_id TEXT,
  actor_email TEXT,
  reason TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT UNIQUE,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ledger_source
  ON public.financial_ledger_entries (source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_ledger_txn_ref
  ON public.financial_ledger_entries (lower(transaction_reference))
  WHERE transaction_reference IS NOT NULL AND transaction_reference <> '';
CREATE INDEX IF NOT EXISTS idx_ledger_entry_type_created
  ON public.financial_ledger_entries (entry_type, created_at DESC);

-- Prevent UPDATE or DELETE on financial ledger rows (append-only immutability)
CREATE OR REPLACE FUNCTION public.prevent_ledger_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'financial_ledger_entries is append-only; create a reversal or adjustment entry instead.';
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_ledger_update ON public.financial_ledger_entries;
CREATE TRIGGER trg_prevent_ledger_update
  BEFORE UPDATE ON public.financial_ledger_entries
  FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_mutation();

DROP TRIGGER IF EXISTS trg_prevent_ledger_delete ON public.financial_ledger_entries;
CREATE TRIGGER trg_prevent_ledger_delete
  BEFORE DELETE ON public.financial_ledger_entries
  FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_mutation();

ALTER TABLE public.financial_ledger_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "ledger_select_finance_admins" ON public.financial_ledger_entries;
CREATE POLICY "ledger_select_finance_admins"
  ON public.financial_ledger_entries FOR SELECT
  USING (public.has_any_role(ARRAY['super_admin', 'administrator']::text[]));

DROP POLICY IF EXISTS "ledger_insert_finance_admins" ON public.financial_ledger_entries;
CREATE POLICY "ledger_insert_finance_admins"
  ON public.financial_ledger_entries FOR INSERT
  WITH CHECK (public.has_any_role(ARRAY['super_admin', 'administrator']::text[]));

-- 3. Persistent Background Job Queue / Transactional Outbox
CREATE TABLE IF NOT EXISTS public.background_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_type TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'dead_letter')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  next_run_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_background_jobs_runnable
  ON public.background_jobs (status, next_run_at ASC)
  WHERE status IN ('pending', 'failed');

ALTER TABLE public.background_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "background_jobs_super_admin_only" ON public.background_jobs;
CREATE POLICY "background_jobs_super_admin_only"
  ON public.background_jobs FOR ALL
  USING (public.has_any_role(ARRAY['super_admin']::text[]))
  WITH CHECK (public.has_any_role(ARRAY['super_admin']::text[]));

-- 4. File Security & Malware Scan Records
CREATE TABLE IF NOT EXISTS public.file_scan_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket TEXT NOT NULL,
  object_path TEXT NOT NULL,
  uploaded_by TEXT,
  original_filename TEXT NOT NULL DEFAULT '',
  declared_mime TEXT NOT NULL DEFAULT '',
  detected_mime TEXT NOT NULL DEFAULT '',
  file_size_bytes BIGINT NOT NULL DEFAULT 0,
  sha256_hash TEXT NOT NULL DEFAULT '',
  scan_status TEXT NOT NULL DEFAULT 'pending_scan'
    CHECK (scan_status IN ('pending_scan', 'clean', 'infected', 'scan_failed')),
  scanner_name TEXT NOT NULL DEFAULT 'magic_bytes_only',
  quarantined_reason TEXT,
  scanned_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (bucket, object_path)
);

CREATE INDEX IF NOT EXISTS idx_file_scan_status
  ON public.file_scan_records (scan_status, created_at DESC);

ALTER TABLE public.file_scan_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "file_scan_records_super_admin_read" ON public.file_scan_records;
CREATE POLICY "file_scan_records_super_admin_read"
  ON public.file_scan_records FOR SELECT
  USING (
    uploaded_by = public.firebase_uid()
    OR public.has_any_role(ARRAY['super_admin', 'administrator']::text[])
  );

DROP POLICY IF EXISTS "file_scan_records_super_admin_manage" ON public.file_scan_records;
CREATE POLICY "file_scan_records_super_admin_manage"
  ON public.file_scan_records FOR ALL
  USING (public.has_any_role(ARRAY['super_admin']::text[]))
  WITH CHECK (public.has_any_role(ARRAY['super_admin']::text[]));

-- 5. User Notification Preferences (security/essential alerts enforced regardless)
CREATE TABLE IF NOT EXISTS public.notification_preferences (
  user_id TEXT PRIMARY KEY,
  email_enabled BOOLEAN NOT NULL DEFAULT true,
  event_reminders BOOLEAN NOT NULL DEFAULT true,
  application_updates BOOLEAN NOT NULL DEFAULT true,
  payment_updates BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "notification_preferences_own" ON public.notification_preferences;
CREATE POLICY "notification_preferences_own"
  ON public.notification_preferences FOR ALL
  USING (user_id = public.firebase_uid() OR public.has_any_role(ARRAY['super_admin']::text[]))
  WITH CHECK (user_id = public.firebase_uid() OR public.has_any_role(ARRAY['super_admin']::text[]));

-- 6. Transactional Email Delivery Logs
CREATE TABLE IF NOT EXISTS public.email_delivery_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key TEXT UNIQUE,
  template_key TEXT NOT NULL,
  recipient_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'sent', 'failed', 'skipped', 'unconfigured')),
  provider TEXT NOT NULL DEFAULT 'none',
  provider_message_id TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_email_delivery_status
  ON public.email_delivery_logs (status, created_at DESC);

ALTER TABLE public.email_delivery_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "email_delivery_logs_super_admin_read" ON public.email_delivery_logs;
CREATE POLICY "email_delivery_logs_super_admin_read"
  ON public.email_delivery_logs FOR SELECT
  USING (public.has_any_role(ARRAY['super_admin']::text[]));

-- 7. Data Consistency & Reconciliation Runs
CREATE TABLE IF NOT EXISTS public.reconciliation_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  triggered_by TEXT NOT NULL DEFAULT 'manual_super_admin',
  actor_email TEXT,
  status TEXT NOT NULL DEFAULT 'completed'
    CHECK (status IN ('running', 'completed', 'failed')),
  discrepancies_count INTEGER NOT NULL DEFAULT 0,
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  findings JSONB NOT NULL DEFAULT '[]'::jsonb,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_reconciliation_runs_started
  ON public.reconciliation_runs (started_at DESC);

ALTER TABLE public.reconciliation_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "reconciliation_runs_super_admin_only" ON public.reconciliation_runs;
CREATE POLICY "reconciliation_runs_super_admin_only"
  ON public.reconciliation_runs FOR ALL
  USING (public.has_any_role(ARRAY['super_admin']::text[]))
  WITH CHECK (public.has_any_role(ARRAY['super_admin']::text[]));

-- 8. Explicit PostgreSQL Grants
GRANT SELECT ON public.payment_methods TO anon, authenticated;
GRANT ALL ON public.payment_methods TO service_role;

GRANT SELECT, INSERT ON public.financial_ledger_entries TO authenticated;
GRANT ALL ON public.financial_ledger_entries TO service_role;

GRANT ALL ON public.background_jobs TO service_role;
GRANT SELECT, UPDATE, INSERT ON public.background_jobs TO authenticated;

GRANT SELECT ON public.file_scan_records TO authenticated;
GRANT ALL ON public.file_scan_records TO service_role;

GRANT SELECT, INSERT, UPDATE ON public.notification_preferences TO authenticated;
GRANT ALL ON public.notification_preferences TO service_role;

GRANT SELECT ON public.email_delivery_logs TO authenticated;
GRANT ALL ON public.email_delivery_logs TO service_role;

GRANT SELECT, INSERT, UPDATE ON public.reconciliation_runs TO authenticated;
GRANT ALL ON public.reconciliation_runs TO service_role;
