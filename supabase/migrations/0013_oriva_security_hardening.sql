-- ============================================================================
-- ORIVA Migration 0013: Backend Security Hardening, Atomic RPCs & Indexes
-- ============================================================================
-- Safe, idempotent, non-destructive migration covering:
--   1. Shared atomic PostgreSQL rate-limiting table & RPC (serverless-safe)
--   2. Atomic advisory-lock RPC for first-verified Super Admin bootstrap
--   3. Tightened RLS on public.profiles & privileged-column guard trigger
--   4. Reinforced WITH CHECK + status-escalation guard trigger on membership_applications
--   5. Composite performance indexes across hot query paths
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Shared Atomic Rate Limiting (service_role only)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rate_limit_buckets (
  bucket_key TEXT PRIMARY KEY,
  hit_count INTEGER NOT NULL DEFAULT 1,
  reset_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_buckets_reset_at
  ON public.rate_limit_buckets (reset_at);

ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.rate_limit_buckets FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.rate_limit_buckets TO service_role;

CREATE OR REPLACE FUNCTION public.check_and_increment_rate_limit(
  p_key TEXT,
  p_limit INTEGER,
  p_window_seconds INTEGER
)
RETURNS TABLE (
  allowed BOOLEAN,
  remaining INTEGER,
  retry_after_seconds INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now TIMESTAMPTZ := NOW();
  v_window INTERVAL := make_interval(secs => GREATEST(1, COALESCE(p_window_seconds, 60)));
  v_limit INTEGER := GREATEST(1, COALESCE(p_limit, 30));
  v_safe_key TEXT := LEFT(COALESCE(p_key, 'global'), 180);
  v_count INTEGER;
  v_reset_at TIMESTAMPTZ;
BEGIN
  -- Opportunistic bounded cleanup of expired entries (keeps table lean)
  IF random() < 0.02 THEN
    DELETE FROM public.rate_limit_buckets
    WHERE bucket_key IN (
      SELECT bucket_key FROM public.rate_limit_buckets
      WHERE reset_at <= v_now
      LIMIT 200
    );
  END IF;

  INSERT INTO public.rate_limit_buckets (bucket_key, hit_count, reset_at, updated_at)
  VALUES (v_safe_key, 1, v_now + v_window, v_now)
  ON CONFLICT (bucket_key) DO UPDATE SET
    hit_count = CASE
      WHEN public.rate_limit_buckets.reset_at <= v_now THEN 1
      ELSE public.rate_limit_buckets.hit_count + 1
    END,
    reset_at = CASE
      WHEN public.rate_limit_buckets.reset_at <= v_now THEN v_now + v_window
      ELSE public.rate_limit_buckets.reset_at
    END,
    updated_at = v_now
  RETURNING hit_count, reset_at INTO v_count, v_reset_at;

  IF v_count > v_limit THEN
    RETURN QUERY SELECT
      FALSE,
      0,
      GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_reset_at - v_now)))::INTEGER);
  ELSE
    RETURN QUERY SELECT
      TRUE,
      GREATEST(0, v_limit - v_count),
      0;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.check_and_increment_rate_limit(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_increment_rate_limit(TEXT, INTEGER, INTEGER) TO service_role;

-- ----------------------------------------------------------------------------
-- 2. Atomic Initial Super Admin Bootstrap RPC (Advisory Lock)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.claim_initial_super_admin_tx(p_user_id TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing_count INTEGER;
BEGIN
  IF p_user_id IS NULL OR length(trim(p_user_id)) = 0 THEN
    RETURN FALSE;
  END IF;

  -- Serialize concurrent bootstrap attempts within the current transaction
  PERFORM pg_advisory_xact_lock(hashtext('oriva_claim_initial_super_admin'));

  SELECT COUNT(*) INTO v_existing_count
  FROM public.user_roles
  WHERE role = 'super_admin';

  IF v_existing_count > 0 THEN
    RETURN FALSE;
  END IF;

  INSERT INTO public.user_roles (user_id, role, granted_permissions)
  VALUES (p_user_id, 'super_admin', ARRAY[]::TEXT[])
  ON CONFLICT (user_id) DO UPDATE SET role = 'super_admin';

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_initial_super_admin_tx(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_initial_super_admin_tx(TEXT) TO service_role;

-- ----------------------------------------------------------------------------
-- 3. Tighten Profiles RLS & Guard Privileged Columns Against Self-Mutation
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users read own profile or admins read all" ON public.profiles;
CREATE POLICY "Users read own profile or admins read all"
  ON public.profiles FOR SELECT
  USING (
    id = public.firebase_uid()
    OR public.has_any_role(ARRAY['administrator', 'super_admin'])
  );

DROP POLICY IF EXISTS "Users update own profile" ON public.profiles;
CREATE POLICY "Users update own profile"
  ON public.profiles FOR UPDATE
  USING (id = public.firebase_uid())
  WITH CHECK (id = public.firebase_uid());

CREATE OR REPLACE FUNCTION public.guard_profile_privileged_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', TRUE), '');
  v_db_role TEXT := COALESCE(current_setting('role', TRUE), '');
  v_old JSONB := to_jsonb(OLD);
  v_new JSONB := to_jsonb(NEW);
BEGIN
  -- Trusted backend/migration roles retain full administrative control
  IF v_jwt_role = 'service_role' OR v_db_role IN ('service_role', 'postgres', 'supabase_admin') THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.email IS DISTINCT FROM OLD.email
     OR NEW.email_verified IS DISTINCT FROM OLD.email_verified
     OR NEW.account_status IS DISTINCT FROM OLD.account_status
     OR (v_new -> 'restriction_status') IS DISTINCT FROM (v_old -> 'restriction_status')
     OR (v_new -> 'restriction_reason') IS DISTINCT FROM (v_old -> 'restriction_reason')
     OR (v_new -> 'restriction_expires_at') IS DISTINCT FROM (v_old -> 'restriction_expires_at')
     OR (v_new -> 'account_classification') IS DISTINCT FROM (v_old -> 'account_classification')
  THEN
    RAISE EXCEPTION 'Unauthorized modification of protected profile fields'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profile_privileged_columns ON public.profiles;
CREATE TRIGGER trg_guard_profile_privileged_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_privileged_columns();

-- ----------------------------------------------------------------------------
-- 4. Reinforce Membership Applications RLS & Prevent Self-Approval
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Applicants update own draft/submitted or admins review" ON public.membership_applications;
CREATE POLICY "Applicants update own draft/submitted or admins review"
  ON public.membership_applications FOR UPDATE
  USING (
    (applicant_user_id = public.firebase_uid() AND status IN ('draft', 'submitted'))
    OR public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR public.has_permission('review_applications')
  )
  WITH CHECK (
    (
      applicant_user_id = public.firebase_uid()
      AND status IN ('draft', 'submitted', 'withdrawn')
    )
    OR public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR public.has_permission('review_applications')
  );

CREATE OR REPLACE FUNCTION public.guard_application_status_escalation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', TRUE), '');
  v_db_role TEXT := COALESCE(current_setting('role', TRUE), '');
  v_is_reviewer BOOLEAN;
BEGIN
  IF v_jwt_role = 'service_role' OR v_db_role IN ('service_role', 'postgres', 'supabase_admin') THEN
    RETURN NEW;
  END IF;

  v_is_reviewer := public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR public.has_permission('review_applications');

  IF NOT v_is_reviewer THEN
    IF NEW.applicant_user_id IS DISTINCT FROM OLD.applicant_user_id THEN
      RAISE EXCEPTION 'Cannot reassign application owner'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status
       AND NEW.status NOT IN ('draft', 'submitted', 'withdrawn')
    THEN
      RAISE EXCEPTION 'Unauthorized application status transition'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_application_status_escalation ON public.membership_applications;
CREATE TRIGGER trg_guard_application_status_escalation
  BEFORE UPDATE ON public.membership_applications
  FOR EACH ROW EXECUTE FUNCTION public.guard_application_status_escalation();

-- ----------------------------------------------------------------------------
-- 5. Composite Performance Indexes (guarded for optional tables)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.orders') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_orders_status_created
      ON public.orders (status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_event_status
      ON public.orders (event_id, status);
  END IF;

  IF to_regclass('public.payments') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_payments_status_submitted
      ON public.payments (status, submitted_at DESC);
    CREATE INDEX IF NOT EXISTS idx_payments_tx_ref_lower
      ON public.payments (LOWER(transaction_reference));
  END IF;

  IF to_regclass('public.membership_payments') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_membership_payments_status_submitted
      ON public.membership_payments (status, submitted_at DESC);
    CREATE INDEX IF NOT EXISTS idx_membership_payments_tx_ref_lower
      ON public.membership_payments (LOWER(transaction_reference));
  END IF;

  IF to_regclass('public.tickets') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_tickets_order_status
      ON public.tickets (order_id, status);
    CREATE INDEX IF NOT EXISTS idx_tickets_event_status
      ON public.tickets (event_id, status);
  END IF;

  IF to_regclass('public.tasks') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_tasks_assignee_status
      ON public.tasks (assigned_to, status, created_at DESC);
  END IF;

  IF to_regclass('public.attendance_records') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_attendance_records_user_status
      ON public.attendance_records (user_id, status);
  END IF;

  IF to_regclass('public.notifications') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_notifications_user_unread_created
      ON public.notifications (user_id, is_read, created_at DESC);
  END IF;

  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_audit_logs_entity_created
      ON public.audit_logs (entity_type, entity_id, created_at DESC);
  END IF;

  IF to_regclass('public.background_jobs') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_background_jobs_status_created
      ON public.background_jobs (status, created_at DESC);
  END IF;

  IF to_regclass('public.email_delivery_logs') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_email_delivery_logs_status_created
      ON public.email_delivery_logs (status, created_at DESC);
  END IF;
END
$$;
