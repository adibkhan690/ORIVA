-- ============================================================================
-- ORIVA — Migration 0007: Application Circulars, Task Proofs & Credit Ledger,
-- Membership Fee Payments, Event Controls, Contribution Evidence & Policies
-- Safe, additive migration preserving all existing records, roles & data.
-- ============================================================================

-- 1. Application Circulars (Recruitment Intake Windows)
CREATE TABLE IF NOT EXISTS public.application_circulars (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  recruitment_cycle TEXT NOT NULL DEFAULT '',
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (
    status IN ('scheduled', 'open', 'closed', 'cancelled')
  ),
  opens_at TIMESTAMPTZ NOT NULL,
  closes_at TIMESTAMPTZ NOT NULL,
  max_applicants INT CHECK (max_applicants IS NULL OR max_applicants > 0),
  created_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_by_email TEXT NOT NULL DEFAULT '',
  updated_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_application_circulars_status_window
  ON public.application_circulars(status, opens_at, closes_at);

DROP TRIGGER IF EXISTS trg_touch_application_circulars ON public.application_circulars;
CREATE TRIGGER trg_touch_application_circulars
  BEFORE UPDATE ON public.application_circulars
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

ALTER TABLE public.membership_applications
  ADD COLUMN IF NOT EXISTS circular_id UUID REFERENCES public.application_circulars(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_membership_apps_circular
  ON public.membership_applications(circular_id, applicant_user_id);

-- 2. Tasks Cancellation & Grace Period + Proof Submissions + Idempotent Credit Ledger
ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS grace_period_hours INT NOT NULL DEFAULT 24;

DO $$
BEGIN
  ALTER TABLE public.tasks DROP CONSTRAINT IF EXISTS tasks_status_check;
  ALTER TABLE public.tasks
    ADD CONSTRAINT tasks_status_check
    CHECK (status IN ('todo', 'in_progress', 'in_review', 'completed', 'cancelled'));
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

CREATE TABLE IF NOT EXISTS public.task_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  submission_state TEXT NOT NULL DEFAULT 'pending' CHECK (
    submission_state IN ('pending', 'submitted', 'under_review', 'approved', 'rejected', 'overdue', 'excused')
  ),
  proof_paths TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  submission_note TEXT NOT NULL DEFAULT '',
  submitted_at TIMESTAMPTZ,
  extended_until TIMESTAMPTZ,
  is_excused BOOLEAN NOT NULL DEFAULT FALSE,
  excuse_reason TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_by_email TEXT NOT NULL DEFAULT '',
  reviewed_at TIMESTAMPTZ,
  review_note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (task_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_task_submissions_task_state
  ON public.task_submissions(task_id, submission_state);

CREATE INDEX IF NOT EXISTS idx_task_submissions_user_state
  ON public.task_submissions(user_id, submission_state);

DROP TRIGGER IF EXISTS trg_touch_task_submissions ON public.task_submissions;
CREATE TRIGGER trg_touch_task_submissions
  BEFORE UPDATE ON public.task_submissions
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TABLE IF NOT EXISTS public.task_credit_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  task_id UUID REFERENCES public.tasks(id) ON DELETE SET NULL,
  submission_id UUID REFERENCES public.task_submissions(id) ON DELETE SET NULL,
  entry_type TEXT NOT NULL CHECK (
    entry_type IN ('earned', 'deducted', 'reversed', 'manual_adjustment')
  ),
  delta INT NOT NULL CHECK (delta <> 0),
  reason TEXT NOT NULL DEFAULT '',
  actor_user_id TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_email TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_task_credit_ledger_user_created
  ON public.task_credit_ledger(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_task_credit_ledger_task_user
  ON public.task_credit_ledger(task_id, user_id);

-- 3. Member Contributions Verification Evidence
ALTER TABLE public.member_contributions
  ADD COLUMN IF NOT EXISTS evidence_paths TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  ADD COLUMN IF NOT EXISTS verification_note TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS verified_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;

-- 4. Events Timezone, Optional Maps, Ticketing Mode, Cancellation & Ticket Windows
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Asia/Dhaka',
  ADD COLUMN IF NOT EXISTS show_google_maps BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS ticketing_mode TEXT NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS external_ticket_url TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS is_cancelled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS cancelled_reason TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;

DO $$
BEGIN
  ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_ticketing_mode_check;
  ALTER TABLE public.events
    ADD CONSTRAINT events_ticketing_mode_check
    CHECK (ticketing_mode IN ('manual', 'external'));
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

ALTER TABLE public.ticket_types
  ADD COLUMN IF NOT EXISTS available_from TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS available_until TIMESTAMPTZ;

-- 5. Membership Activation & Renewal Fee Payments
CREATE TABLE IF NOT EXISTS public.membership_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  membership_id UUID REFERENCES public.memberships(id) ON DELETE SET NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('activation', 'renewal')),
  tier_name TEXT NOT NULL DEFAULT 'General Member',
  amount NUMERIC(10, 2) NOT NULL CHECK (amount >= 0),
  currency TEXT NOT NULL DEFAULT 'BDT',
  method TEXT NOT NULL CHECK (method IN ('bank_transfer', 'mobile_financial_service', 'cash')),
  transaction_reference TEXT NOT NULL,
  payer_account_note TEXT NOT NULL DEFAULT '',
  receipt_path TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'rejected')),
  verification_notes TEXT NOT NULL DEFAULT '',
  verified_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_membership_payments_user_status
  ON public.membership_payments(user_id, status, submitted_at DESC);

DROP TRIGGER IF EXISTS trg_touch_membership_payments ON public.membership_payments;
CREATE TRIGGER trg_touch_membership_payments
  BEFORE UPDATE ON public.membership_payments
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- 6. Governance Settings Seeds (Reapplication & Membership Fee Policy)
INSERT INTO public.platform_settings (key, value)
VALUES
  (
    'reapplication_policy',
    '{"mode":"next_circular","cooldownDays":30}'::jsonb
  ),
  (
    'membership_fee_policy',
    '{"enabled":false,"amount":500,"currency":"BDT","purposeLabel":"Annual ORIVA Membership Fee","instructions":"Submit payment via official ORIVA Bank / MFS accounts and upload your receipt for verification."}'::jsonb
  )
ON CONFLICT (key) DO NOTHING;

-- 7. Private Storage Bucket for Task Proof Images
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('task-proofs', 'task-proofs', FALSE, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

-- 8. Grants, Row Level Security & Realtime
GRANT SELECT ON public.application_circulars TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.application_circulars TO authenticated, service_role, postgres;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.task_submissions TO authenticated, service_role, postgres;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.task_credit_ledger TO authenticated, service_role, postgres;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.membership_payments TO authenticated, service_role, postgres;

ALTER TABLE public.application_circulars ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_credit_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.membership_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS circulars_read ON public.application_circulars;
CREATE POLICY circulars_read ON public.application_circulars
  FOR SELECT USING (
    status IN ('open', 'closed')
    OR public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR public.has_permission('approvals.view')
    OR public.has_permission('members.view')
  );

DROP POLICY IF EXISTS circulars_manage_super_admin ON public.application_circulars;
CREATE POLICY circulars_manage_super_admin ON public.application_circulars
  FOR ALL
  USING (public.has_any_role(ARRAY['super_admin']))
  WITH CHECK (public.has_any_role(ARRAY['super_admin']));

DROP POLICY IF EXISTS task_submissions_read_own_or_admin ON public.task_submissions;
CREATE POLICY task_submissions_read_own_or_admin ON public.task_submissions
  FOR SELECT USING (
    user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['department_head', 'administrator', 'super_admin'])
    OR public.has_permission('tasks.assign')
    OR public.has_permission('tasks.edit')
  );

DROP POLICY IF EXISTS task_submissions_write_own_or_admin ON public.task_submissions;
CREATE POLICY task_submissions_write_own_or_admin ON public.task_submissions
  FOR ALL
  USING (
    user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['super_admin'])
    OR public.has_permission('tasks.assign')
  )
  WITH CHECK (
    user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['super_admin'])
    OR public.has_permission('tasks.assign')
  );

DROP POLICY IF EXISTS task_credit_ledger_read_members ON public.task_credit_ledger;
CREATE POLICY task_credit_ledger_read_members ON public.task_credit_ledger
  FOR SELECT USING (
    user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['member', 'department_head', 'administrator', 'super_admin'])
  );

DROP POLICY IF EXISTS membership_payments_read_own_or_admin ON public.membership_payments;
CREATE POLICY membership_payments_read_own_or_admin ON public.membership_payments
  FOR SELECT USING (
    user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR public.has_permission('finance.view')
    OR public.has_permission('finance.verify')
  );

DROP POLICY IF EXISTS membership_payments_insert_own ON public.membership_payments;
CREATE POLICY membership_payments_insert_own ON public.membership_payments
  FOR INSERT
  WITH CHECK (
    user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['super_admin'])
  );

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'application_circulars',
    'task_submissions',
    'task_credit_ledger',
    'membership_payments'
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
