-- ============================================================================
-- ORIVA — Migration 0010: Master Polish, Department Sync, Scoped Categories,
-- Super Admin Membership Fee Waiver & Realtime Synchronization
-- Safe, idempotent, additive migration preserving all existing records & data.
-- Uses ONLY public.firebase_uid() and public.has_any_role(...) (no oriva_is_admin).
-- ============================================================================

-- 1. Departments: public visibility & display ordering for live public sync
ALTER TABLE public.departments
  ADD COLUMN IF NOT EXISTS is_publicly_visible BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS display_order INTEGER NOT NULL DEFAULT 100;

UPDATE public.departments
SET display_order = CASE slug
  WHEN 'research-and-development' THEN 1
  WHEN 'hr-and-administration' THEN 2
  WHEN 'sponsors-and-partnerships' THEN 3
  WHEN 'marketing-and-promotion' THEN 4
  ELSE display_order
END
WHERE display_order = 100;

CREATE INDEX IF NOT EXISTS idx_departments_public_order
  ON public.departments (status, is_publicly_visible, display_order, name);

-- 2. Single-record operation-scoped custom categories (isolated per record)
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS custom_category TEXT NOT NULL DEFAULT '';

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS custom_category TEXT NOT NULL DEFAULT '';

ALTER TABLE public.application_circulars
  ADD COLUMN IF NOT EXISTS custom_category TEXT NOT NULL DEFAULT '';

ALTER TABLE public.documents
  ADD COLUMN IF NOT EXISTS custom_category TEXT NOT NULL DEFAULT '';

-- 3. Super Admin Membership Fee Waiver columns & strict constraints
ALTER TABLE public.membership_payments
  ADD COLUMN IF NOT EXISTS original_amount NUMERIC(10, 2),
  ADD COLUMN IF NOT EXISTS waived_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS waiver_reason TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS waived_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS waived_by_email TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS waived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_administratively_waived BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
BEGIN
  ALTER TABLE public.membership_payments DROP CONSTRAINT IF EXISTS membership_payments_status_check;
  ALTER TABLE public.membership_payments
    ADD CONSTRAINT membership_payments_status_check
    CHECK (status IN ('pending', 'verified', 'rejected', 'cancelled', 'administratively_waived'));
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE public.membership_payments DROP CONSTRAINT IF EXISTS membership_payments_waived_amount_check;
  ALTER TABLE public.membership_payments
    ADD CONSTRAINT membership_payments_waived_amount_check
    CHECK (waived_amount >= 0);
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_membership_payments_waived
  ON public.membership_payments (is_administratively_waived, status, submitted_at DESC);

-- RLS Hardening: ONLY super_admin can ever create or update a fee waiver record
DROP POLICY IF EXISTS membership_payments_super_admin_waiver_guard ON public.membership_payments;
CREATE POLICY membership_payments_super_admin_waiver_guard
  ON public.membership_payments
  AS RESTRICTIVE
  FOR ALL
  USING (TRUE)
  WITH CHECK (
    (
      status <> 'administratively_waived'
      AND COALESCE(is_administratively_waived, FALSE) = FALSE
    )
    OR public.has_any_role(ARRAY['super_admin'])
  );

DROP POLICY IF EXISTS membership_payments_super_admin_manage ON public.membership_payments;
CREATE POLICY membership_payments_super_admin_manage
  ON public.membership_payments
  FOR UPDATE
  USING (public.has_any_role(ARRAY['super_admin']))
  WITH CHECK (public.has_any_role(ARRAY['super_admin']));

-- 4. Ensure Supabase Realtime covers all synchronized domain tables idempotently
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'departments',
    'department_members',
    'memberships',
    'membership_applications',
    'application_circulars',
    'events',
    'tasks',
    'documents',
    'membership_payments',
    'site_cms_state'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
  END LOOP;
EXCEPTION WHEN undefined_object THEN
  NULL;
END $$;
