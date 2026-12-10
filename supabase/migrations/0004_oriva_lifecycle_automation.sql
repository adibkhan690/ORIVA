-- ============================================================================
-- ORIVA — Migration 0004: Complete Membership Lifecycle, Automation & Governance
-- Safe, additive migration preserving all existing data, accounts, and tables.
-- ============================================================================

-- 1. Extend Membership Applications with mandatory WhatsApp, Instagram, and full profile fields
ALTER TABLE public.membership_applications
  ADD COLUMN IF NOT EXISTS whatsapp_country_code TEXT NOT NULL DEFAULT '+880',
  ADD COLUMN IF NOT EXISTS whatsapp_number TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS whatsapp_normalized TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS instagram_input TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS instagram_handle TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS date_of_birth DATE,
  ADD COLUMN IF NOT EXISTS city_country TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS education_background TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS current_occupation TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS skills TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS availability_hours TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS cv_optional_path TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS accuracy_confirmed BOOLEAN NOT NULL DEFAULT FALSE;

-- Enforce at most one active/pending membership application per user at DB level
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_pending_app_per_user
  ON public.membership_applications(applicant_user_id)
  WHERE status IN ('submitted', 'under_review');

-- 2. Centralized Membership Status Model & Lifecycle History / Requests
DO $$
BEGIN
  ALTER TABLE public.memberships DROP CONSTRAINT IF EXISTS memberships_status_check;
  ALTER TABLE public.memberships
    ADD CONSTRAINT memberships_status_check
    CHECK (
      status IN (
        'applicant',
        'pending_verification',
        'active',
        'on_leave',
        'resignation_pending',
        'former_member',
        'rejoining_pending',
        'suspended',
        'rejected',
        'pending_renewal',
        'expired',
        'inactive',
        'revoked'
      )
    );
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

CREATE TABLE IF NOT EXISTS public.membership_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  membership_id UUID REFERENCES public.memberships(id) ON DELETE SET NULL,
  previous_status TEXT NOT NULL DEFAULT '',
  new_status TEXT NOT NULL,
  actor_user_id TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_email TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  admin_note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_membership_history_user ON public.membership_history(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.membership_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  membership_id UUID REFERENCES public.memberships(id) ON DELETE SET NULL,
  request_type TEXT NOT NULL CHECK (
    request_type IN ('temporary_leave', 'leave_extension', 'resignation', 'rejoining')
  ),
  status TEXT NOT NULL DEFAULT 'pending_review' CHECK (
    status IN ('pending_review', 'approved', 'rejected', 'cancelled')
  ),
  reason TEXT NOT NULL,
  additional_explanation TEXT NOT NULL DEFAULT '',
  start_date DATE,
  expected_return_date DATE,
  effective_date DATE,
  requested_department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  supporting_doc_path TEXT NOT NULL DEFAULT '',
  parent_request_id UUID REFERENCES public.membership_requests(id) ON DELETE SET NULL,
  return_confirmed_at TIMESTAMPTZ,
  return_confirmed_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  decision_note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_membership_requests_user ON public.membership_requests(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_membership_requests_status ON public.membership_requests(status, request_type);

DROP TRIGGER IF EXISTS trg_touch_membership_requests ON public.membership_requests;
CREATE TRIGGER trg_touch_membership_requests
  BEFORE UPDATE ON public.membership_requests
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Atomic status transition helper function ensuring previous/new status & audit consistency
CREATE OR REPLACE FUNCTION public.transition_membership_status(
  p_user_id TEXT,
  p_new_status TEXT,
  p_actor_user_id TEXT,
  p_actor_email TEXT,
  p_reason TEXT DEFAULT '',
  p_admin_note TEXT DEFAULT ''
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mem_id UUID;
  v_prev_status TEXT;
BEGIN
  SELECT id, status INTO v_mem_id, v_prev_status
  FROM public.memberships
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF v_mem_id IS NOT NULL THEN
    UPDATE public.memberships
    SET status = p_new_status,
        updated_at = NOW()
    WHERE id = v_mem_id;
  END IF;

  INSERT INTO public.membership_history (
    user_id, membership_id, previous_status, new_status,
    actor_user_id, actor_email, reason, admin_note
  )
  VALUES (
    p_user_id, v_mem_id, COALESCE(v_prev_status, 'none'), p_new_status,
    p_actor_user_id, COALESCE(p_actor_email, ''), COALESCE(p_reason, ''), COALESCE(p_admin_note, '')
  );

  INSERT INTO public.audit_logs (
    actor_user_id, actor_email, action, entity_type, entity_id, metadata
  )
  VALUES (
    p_actor_user_id,
    COALESCE(p_actor_email, ''),
    'membership_status_transition',
    'memberships',
    COALESCE(v_mem_id::TEXT, p_user_id),
    jsonb_build_object(
      'user_id', p_user_id,
      'previous_status', COALESCE(v_prev_status, 'none'),
      'new_status', p_new_status,
      'reason', COALESCE(p_reason, ''),
      'admin_note', COALESCE(p_admin_note, '')
    )
  );
END;
$$;

-- Ensure prerequisite department columns exist if migration 0003 was not previously applied
ALTER TABLE public.departments
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active'
  CHECK (status IN ('active', 'inactive', 'archived'));

ALTER TABLE public.departments
  ADD COLUMN IF NOT EXISTS is_core BOOLEAN NOT NULL DEFAULT FALSE;

-- Re-affirm department_member_stats view: ONLY verified, active profiles with active (or resignation_pending before approval) standing count as active department members.
-- Members on_leave, former_member, rejoining_pending, suspended, rejected, inactive, revoked are strictly excluded.
CREATE OR REPLACE VIEW public.department_member_stats AS
SELECT
  d.id AS department_id,
  d.slug,
  d.name,
  d.status,
  d.is_core,
  d.head_user_id,
  d.created_at,
  COALESCE(COUNT(DISTINCT dm.user_id) FILTER (
    WHERE p.email_verified = TRUE
      AND p.account_status = 'active'
      AND m.status IN ('active', 'resignation_pending')
  ), 0)::INTEGER AS active_member_count,
  COALESCE((
    SELECT COUNT(DISTINCT ma.id)
    FROM public.membership_applications ma
    WHERE ma.preferred_department_id = d.id
      AND ma.status IN ('submitted', 'under_review')
  ), 0)::INTEGER AS pending_assignments_count,
  COALESCE((
    SELECT COUNT(DISTINCT t.id)
    FROM public.tasks t
    WHERE t.department_id = d.id
  ), 0)::INTEGER AS total_tasks_count,
  COALESCE((
    SELECT COUNT(DISTINCT t.id)
    FROM public.tasks t
    WHERE t.department_id = d.id AND t.status = 'completed'
  ), 0)::INTEGER AS completed_tasks_count,
  COALESCE((
    SELECT COUNT(DISTINCT t.id)
    FROM public.tasks t
    WHERE t.department_id = d.id
      AND t.status <> 'completed'
      AND t.due_date IS NOT NULL
      AND t.due_date < NOW()
  ), 0)::INTEGER AS overdue_tasks_count
FROM public.departments d
LEFT JOIN public.department_members dm ON dm.department_id = d.id
LEFT JOIN public.profiles p ON p.id = dm.user_id
LEFT JOIN public.memberships m ON m.user_id = dm.user_id
GROUP BY d.id;

-- 3. Attendance & Participation Tracking
CREATE TABLE IF NOT EXISTS public.attendance_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  activity_type TEXT NOT NULL DEFAULT 'org_meeting' CHECK (
    activity_type IN ('org_meeting', 'dept_meeting', 'event', 'workshop', 'training', 'other')
  ),
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  event_id UUID REFERENCES public.events(id) ON DELETE SET NULL,
  session_date TIMESTAMPTZ NOT NULL,
  end_date TIMESTAMPTZ,
  location TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_attendance_sessions_date ON public.attendance_sessions(session_date DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_sessions_dept ON public.attendance_sessions(department_id);

DROP TRIGGER IF EXISTS trg_touch_attendance_sessions ON public.attendance_sessions;
CREATE TRIGGER trg_touch_attendance_sessions
  BEFORE UPDATE ON public.attendance_sessions
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TABLE IF NOT EXISTS public.attendance_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.attendance_sessions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'not_recorded' CHECK (
    status IN ('present', 'absent', 'late', 'excused', 'not_recorded')
  ),
  is_on_approved_leave BOOLEAN NOT NULL DEFAULT FALSE,
  note TEXT NOT NULL DEFAULT '',
  recorded_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(session_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_attendance_records_session ON public.attendance_records(session_id);
CREATE INDEX IF NOT EXISTS idx_attendance_records_user ON public.attendance_records(user_id);

DROP TRIGGER IF EXISTS trg_touch_attendance_records ON public.attendance_records;
CREATE TRIGGER trg_touch_attendance_records
  BEFORE UPDATE ON public.attendance_records
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- 4. Member Contribution Records
CREATE TABLE IF NOT EXISTS public.member_contributions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  contribution_type TEXT NOT NULL DEFAULT 'verified_contribution' CHECK (
    contribution_type IN (
      'task_completion',
      'event_participation',
      'meeting_attendance',
      'responsibility',
      'project',
      'verified_contribution'
    )
  ),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  reference_id TEXT NOT NULL DEFAULT '',
  activity_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  verified BOOLEAN NOT NULL DEFAULT TRUE,
  recorded_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contributions_user ON public.member_contributions(user_id, activity_date DESC);

DROP TRIGGER IF EXISTS trg_touch_member_contributions ON public.member_contributions;
CREATE TRIGGER trg_touch_member_contributions
  BEFORE UPDATE ON public.member_contributions
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- 5. Knowledge Base Versioning & Policy Acknowledgements
DO $$
BEGIN
  ALTER TABLE public.documents DROP CONSTRAINT IF EXISTS documents_category_check;
  ALTER TABLE public.documents
    ADD CONSTRAINT documents_category_check
    CHECK (category IN ('policy', 'guideline', 'sop', 'training', 'event_doc', 'resource', 'template', 'report', 'announcement'));
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

ALTER TABLE public.documents
  ADD COLUMN IF NOT EXISTS version_number INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS requires_acknowledgement BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS acknowledgement_deadline TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.document_acknowledgements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  document_version INTEGER NOT NULL DEFAULT 1,
  user_id TEXT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  acknowledged_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(document_id, document_version, user_id)
);

CREATE INDEX IF NOT EXISTS idx_doc_acks_doc ON public.document_acknowledgements(document_id, document_version);
CREATE INDEX IF NOT EXISTS idx_doc_acks_user ON public.document_acknowledgements(user_id);

-- 6. Unified Organizational Calendar Records
CREATE TABLE IF NOT EXISTS public.calendar_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'org_meeting' CHECK (
    category IN ('org_meeting', 'dept_meeting', 'training', 'milestone', 'deadline', 'other')
  ),
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  visibility TEXT NOT NULL DEFAULT 'members' CHECK (visibility IN ('public', 'members', 'department', 'admin')),
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  location TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_calendar_events_range ON public.calendar_events(start_at, end_at);

DROP TRIGGER IF EXISTS trg_touch_calendar_events ON public.calendar_events;
CREATE TRIGGER trg_touch_calendar_events
  BEFORE UPDATE ON public.calendar_events
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- 7. Central Notification Centre & Deduplicated Automated Reminder Logs
CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT 'system' CHECK (
    category IN ('membership', 'approval', 'leave', 'task', 'event', 'attendance', 'policy', 'system')
  ),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  action_href TEXT NOT NULL DEFAULT '/dashboard',
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user ON public.notifications(user_id, is_read, created_at DESC);

CREATE TABLE IF NOT EXISTS public.reminder_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reminder_key TEXT NOT NULL UNIQUE,
  reminder_type TEXT NOT NULL,
  target_user_id TEXT REFERENCES public.profiles(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL DEFAULT '',
  entity_id TEXT NOT NULL DEFAULT '',
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.platform_settings (key, value)
VALUES (
  'reminder_policy',
  '{
    "pendingApprovalHours": 48,
    "leaveReturnDaysBefore": 3,
    "taskDeadlineHoursBefore": 24,
    "upcomingEventHoursBefore": 24,
    "policyAckDaysBefore": 2
  }'::jsonb
)
ON CONFLICT (key) DO NOTHING;

-- 8. Grants & Row Level Security
GRANT SELECT ON public.department_member_stats TO anon, authenticated, service_role, postgres;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.membership_history TO authenticated, service_role, postgres;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.membership_requests TO authenticated, service_role, postgres;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.attendance_sessions TO authenticated, service_role, postgres;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.attendance_records TO authenticated, service_role, postgres;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.member_contributions TO authenticated, service_role, postgres;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.document_acknowledgements TO authenticated, service_role, postgres;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.calendar_events TO authenticated, service_role, postgres;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.notifications TO authenticated, service_role, postgres;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.reminder_logs TO authenticated, service_role, postgres;

ALTER TABLE public.membership_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.membership_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_contributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_acknowledgements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reminder_logs ENABLE ROW LEVEL SECURITY;

-- Membership History RLS
DROP POLICY IF EXISTS "Users read own membership history; admins read all" ON public.membership_history;
CREATE POLICY "Users read own membership history; admins read all"
  ON public.membership_history FOR SELECT
  USING (
    user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR public.has_permission('members.view')
  );

-- Membership Requests RLS
DROP POLICY IF EXISTS "Users read own requests; admins read all" ON public.membership_requests;
CREATE POLICY "Users read own requests; admins read all"
  ON public.membership_requests FOR SELECT
  USING (
    user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR public.has_permission('approvals.view')
  );

DROP POLICY IF EXISTS "Users create own membership requests" ON public.membership_requests;
CREATE POLICY "Users create own membership requests"
  ON public.membership_requests FOR INSERT
  WITH CHECK (user_id = public.firebase_uid());

DROP POLICY IF EXISTS "Super admin and reviewers manage membership requests" ON public.membership_requests;
CREATE POLICY "Super admin and reviewers manage membership requests"
  ON public.membership_requests FOR UPDATE
  USING (
    public.has_any_role(ARRAY['super_admin'])
    OR public.has_permission('approvals.edit')
  );

-- Attendance Sessions & Records RLS
DROP POLICY IF EXISTS "Members read authorized attendance sessions" ON public.attendance_sessions;
CREATE POLICY "Members read authorized attendance sessions"
  ON public.attendance_sessions FOR SELECT
  USING (
    public.has_any_role(ARRAY['member', 'department_head', 'administrator', 'super_admin'])
    OR public.has_permission('attendance.view')
  );

DROP POLICY IF EXISTS "Authorized staff manage attendance sessions" ON public.attendance_sessions;
CREATE POLICY "Authorized staff manage attendance sessions"
  ON public.attendance_sessions FOR ALL
  USING (
    public.has_any_role(ARRAY['department_head', 'administrator', 'super_admin'])
    OR public.has_permission('attendance.create')
    OR public.has_permission('attendance.edit')
  )
  WITH CHECK (
    public.has_any_role(ARRAY['department_head', 'administrator', 'super_admin'])
    OR public.has_permission('attendance.create')
    OR public.has_permission('attendance.edit')
  );

DROP POLICY IF EXISTS "Users read own attendance; authorized staff read dept or all" ON public.attendance_records;
CREATE POLICY "Users read own attendance; authorized staff read dept or all"
  ON public.attendance_records FOR SELECT
  USING (
    user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['department_head', 'administrator', 'super_admin'])
    OR public.has_permission('attendance.view')
  );

DROP POLICY IF EXISTS "Authorized staff manage attendance records" ON public.attendance_records;
CREATE POLICY "Authorized staff manage attendance records"
  ON public.attendance_records FOR ALL
  USING (
    public.has_any_role(ARRAY['department_head', 'administrator', 'super_admin'])
    OR public.has_permission('attendance.edit')
  )
  WITH CHECK (
    public.has_any_role(ARRAY['department_head', 'administrator', 'super_admin'])
    OR public.has_permission('attendance.edit')
  );

-- Member Contributions RLS
DROP POLICY IF EXISTS "Members read own contributions; heads and admins read all" ON public.member_contributions;
CREATE POLICY "Members read own contributions; heads and admins read all"
  ON public.member_contributions FOR SELECT
  USING (
    user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['department_head', 'administrator', 'super_admin'])
    OR public.has_permission('contributions.view')
  );

DROP POLICY IF EXISTS "Authorized heads and admins manage contributions" ON public.member_contributions;
CREATE POLICY "Authorized heads and admins manage contributions"
  ON public.member_contributions FOR ALL
  USING (
    public.has_any_role(ARRAY['department_head', 'administrator', 'super_admin'])
    OR public.has_permission('contributions.create')
    OR public.has_permission('contributions.edit')
  )
  WITH CHECK (
    public.has_any_role(ARRAY['department_head', 'administrator', 'super_admin'])
    OR public.has_permission('contributions.create')
    OR public.has_permission('contributions.edit')
  );

-- Document Acknowledgements RLS
DROP POLICY IF EXISTS "Users read own acks; admins read all" ON public.document_acknowledgements;
CREATE POLICY "Users read own acks; admins read all"
  ON public.document_acknowledgements FOR SELECT
  USING (
    user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR public.has_permission('knowledge.edit')
  );

DROP POLICY IF EXISTS "Users insert own policy acknowledgements" ON public.document_acknowledgements;
CREATE POLICY "Users insert own policy acknowledgements"
  ON public.document_acknowledgements FOR INSERT
  WITH CHECK (user_id = public.firebase_uid());

-- Calendar Events RLS
DROP POLICY IF EXISTS "Visibility-scoped calendar read" ON public.calendar_events;
CREATE POLICY "Visibility-scoped calendar read"
  ON public.calendar_events FOR SELECT
  USING (
    visibility = 'public'
    OR (visibility = 'members' AND public.has_any_role(ARRAY['member', 'department_head', 'administrator', 'super_admin']))
    OR (
      visibility = 'department'
      AND (
        public.has_any_role(ARRAY['administrator', 'super_admin'])
        OR EXISTS (
          SELECT 1 FROM public.department_members dm
          WHERE dm.department_id = calendar_events.department_id AND dm.user_id = public.firebase_uid()
        )
      )
    )
    OR (visibility = 'admin' AND public.has_any_role(ARRAY['administrator', 'super_admin']))
  );

DROP POLICY IF EXISTS "Authorized staff manage calendar events" ON public.calendar_events;
CREATE POLICY "Authorized staff manage calendar events"
  ON public.calendar_events FOR ALL
  USING (
    public.has_any_role(ARRAY['department_head', 'administrator', 'super_admin'])
    OR public.has_permission('calendar.create')
    OR public.has_permission('calendar.edit')
  )
  WITH CHECK (
    public.has_any_role(ARRAY['department_head', 'administrator', 'super_admin'])
    OR public.has_permission('calendar.create')
    OR public.has_permission('calendar.edit')
  );

-- Notifications RLS (Strictly per-user; no cross-user leakage)
DROP POLICY IF EXISTS "Users read own notifications" ON public.notifications;
CREATE POLICY "Users read own notifications"
  ON public.notifications FOR SELECT
  USING (user_id = public.firebase_uid());

DROP POLICY IF EXISTS "Users update own notification read status" ON public.notifications;
CREATE POLICY "Users update own notification read status"
  ON public.notifications FOR UPDATE
  USING (user_id = public.firebase_uid())
  WITH CHECK (user_id = public.firebase_uid());

-- Reminder logs readable only by super_admin
DROP POLICY IF EXISTS "Super admin reads reminder logs" ON public.reminder_logs;
CREATE POLICY "Super admin reads reminder logs"
  ON public.reminder_logs FOR SELECT
  USING (public.has_any_role(ARRAY['super_admin']));

-- 9. Enable Realtime for new operational tables
DO $$
DECLARE
  rt_table TEXT;
BEGIN
  FOREACH rt_table IN ARRAY ARRAY[
    'membership_requests',
    'membership_history',
    'attendance_sessions',
    'attendance_records',
    'member_contributions',
    'document_acknowledgements',
    'calendar_events',
    'notifications'
  ]
  LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', rt_table);
    EXCEPTION
      WHEN duplicate_object THEN NULL;
      WHEN undefined_object THEN NULL;
    END;
  END LOOP;
END $$;
