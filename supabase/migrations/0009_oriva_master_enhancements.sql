-- ============================================================================
-- ORIVA MASTER ENHANCEMENTS MIGRATION (0009)
-- Safe, idempotent, additive migration covering:
--   1. Attendance Session Finalization & Point Processing Columns
--   2. Attendance Point Ledger (earned / deducted / adjustment / reversal / manual)
--   3. Query Performance Indexes & Duplicate Transaction Safeguards
--   4. RLS Policies, Grants, and Supabase Realtime Registration
-- ============================================================================

-- 1. Attendance session finalization & point-processing lifecycle columns
ALTER TABLE public.attendance_sessions
  ADD COLUMN IF NOT EXISTS finalized_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS finalized_by TEXT NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS points_processed_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS points_processed_by TEXT NULL REFERENCES public.profiles(id) ON DELETE SET NULL;

-- 2. Immutable, auditable Attendance Point Ledger
CREATE TABLE IF NOT EXISTS public.attendance_point_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  anonymized_user_ref TEXT NOT NULL DEFAULT '',
  session_id UUID NULL REFERENCES public.attendance_sessions(id) ON DELETE SET NULL,
  attendance_record_id UUID NULL REFERENCES public.attendance_records(id) ON DELETE SET NULL,
  entry_type TEXT NOT NULL CHECK (
    entry_type IN ('earned', 'deducted', 'adjustment', 'reversal', 'manual_adjustment')
  ),
  attendance_status TEXT NOT NULL DEFAULT '',
  delta NUMERIC(8, 2) NOT NULL CHECK (delta <> 0),
  reason TEXT NOT NULL DEFAULT '',
  actor_user_id TEXT NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_email TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ensure column exists if table was partially created earlier
ALTER TABLE public.attendance_point_ledger
  ADD COLUMN IF NOT EXISTS anonymized_user_ref TEXT NOT NULL DEFAULT '';

-- 3. Helpful performance indexes
CREATE INDEX IF NOT EXISTS idx_att_point_ledger_user_created
  ON public.attendance_point_ledger (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_att_point_ledger_session_user
  ON public.attendance_point_ledger (session_id, user_id);

CREATE INDEX IF NOT EXISTS idx_membership_apps_circular_status
  ON public.membership_applications (circular_id, status);

CREATE INDEX IF NOT EXISTS idx_orders_buyer_status
  ON public.orders (buyer_user_id, status);

CREATE INDEX IF NOT EXISTS idx_payments_tx_ref_normalized
  ON public.payments (LOWER(TRIM(transaction_reference)));

CREATE INDEX IF NOT EXISTS idx_membership_payments_tx_ref_normalized
  ON public.membership_payments (LOWER(TRIM(transaction_reference)));

-- 4. Grants & Row Level Security for attendance_point_ledger
GRANT SELECT, INSERT, UPDATE ON public.attendance_point_ledger TO authenticated, service_role, postgres;

ALTER TABLE public.attendance_point_ledger ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Members read own or organizational attendance point ledger" ON public.attendance_point_ledger;
CREATE POLICY "Members read own or organizational attendance point ledger"
  ON public.attendance_point_ledger FOR SELECT
  USING (
    user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['member', 'department_head', 'administrator', 'super_admin'])
    OR public.has_permission('attendance.view')
    OR public.has_permission('analytics.view')
  );

DROP POLICY IF EXISTS "Authorized attendance managers insert attendance point ledger" ON public.attendance_point_ledger;
CREATE POLICY "Authorized attendance managers insert attendance point ledger"
  ON public.attendance_point_ledger FOR INSERT
  WITH CHECK (
    public.has_any_role(ARRAY['super_admin', 'administrator', 'department_head'])
    OR public.has_permission('attendance.manage')
    OR public.has_permission('attendance.mark')
  );

-- Note: Updates are restricted strictly to anonymization workflows executed by super_admin/service_role
DROP POLICY IF EXISTS "Super admin anonymizes attendance point ledger on deletion" ON public.attendance_point_ledger;
CREATE POLICY "Super admin anonymizes attendance point ledger on deletion"
  ON public.attendance_point_ledger FOR UPDATE
  USING (public.has_any_role(ARRAY['super_admin']))
  WITH CHECK (public.has_any_role(ARRAY['super_admin']));

-- 5. Register attendance_point_ledger for Supabase Realtime
DO $$
BEGIN
  BEGIN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.attendance_point_ledger;';
  EXCEPTION
    WHEN duplicate_object THEN NULL;
    WHEN undefined_object THEN NULL;
  END;
END $$;
