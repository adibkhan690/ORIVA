-- ============================================================================
-- ORIVA — Migration 0008: Department-Level Attendance & Task Authority,
-- Hierarchical Department Role Permission Matrix, Permanent Account Deletion,
-- Financial/Audit Anonymization Preservation, and Interactive Website CMS
-- Safe, additive migration preserving all existing data, roles & departments.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. ATTENDANCE SESSION OWNERSHIP METADATA & DEPARTMENT HEAD HELPER FUNCTIONS
-- ----------------------------------------------------------------------------
ALTER TABLE public.attendance_sessions
  ADD COLUMN IF NOT EXISTS created_by_role TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS editing_scope TEXT NOT NULL DEFAULT 'organization',
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
  ALTER TABLE public.attendance_sessions DROP CONSTRAINT IF EXISTS attendance_sessions_editing_scope_check;
  ALTER TABLE public.attendance_sessions
    ADD CONSTRAINT attendance_sessions_editing_scope_check
    CHECK (editing_scope IN ('organization', 'department'));
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

DROP TRIGGER IF EXISTS trg_touch_attendance_sessions ON public.attendance_sessions;
CREATE TRIGGER trg_touch_attendance_sessions
  BEFORE UPDATE ON public.attendance_sessions
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Helper: returns TRUE if current Firebase user is active & unrestricted
CREATE OR REPLACE FUNCTION public.is_active_unrestricted_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = public.firebase_uid()
      AND p.account_status = 'active'
      AND COALESCE(p.restriction_status, 'normal') = 'normal'
  );
$$;

-- Helper: returns TRUE if current user holds Super Admin, Administrator, or HR Head authority
CREATE OR REPLACE FUNCTION public.is_hr_administrator()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_active_unrestricted_user()
    AND (
      public.has_any_role(ARRAY['super_admin', 'administrator'])
      OR EXISTS (
        SELECT 1
        FROM public.departments d
        WHERE d.slug = 'hr-and-administration'
          AND COALESCE(d.status, 'active') = 'active'
          AND d.head_user_id = public.firebase_uid()
      )
    );
$$;

-- Helper: returns TRUE if current user is assigned Department Head of target department
CREATE OR REPLACE FUNCTION public.is_department_head_of(target_dept_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT target_dept_id IS NOT NULL
    AND public.is_active_unrestricted_user()
    AND EXISTS (
      SELECT 1
      FROM public.departments d
      WHERE d.id = target_dept_id
        AND COALESCE(d.status, 'active') = 'active'
        AND d.head_user_id = public.firebase_uid()
    );
$$;

-- ----------------------------------------------------------------------------
-- 2. HIERARCHICAL DEPARTMENT ROLE PERMISSIONS MATRIX
-- Evaluates:
--   1) Active unrestricted profile check
--   2) Super Admin -> full access
--   3) Protected Super Admin-only permissions -> Super Admin only
--   4) Individual user explicit DENY exceptions -> FALSE (takes top precedence)
--   5) Individual user explicit ALLOW exceptions -> TRUE
--   6) Active temporary permission grants -> TRUE
--   7) Direct user_roles.granted_permissions -> TRUE
--   8) Assigned active custom/system roles (user_role_assignments) -> TRUE
--   9) Department-Role matrix (department_role_permissions for user's role in dept)
--      where an explicit role 'deny' blocks base department defaults
--  10) Department base defaults (department_permissions)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.department_role_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id UUID NOT NULL REFERENCES public.departments(id) ON DELETE CASCADE,
  role_slug TEXT NOT NULL CHECK (
    role_slug IN ('member', 'department_head', 'hr_member', 'hr_head')
  ),
  permission_code TEXT NOT NULL,
  effect TEXT NOT NULL DEFAULT 'allow' CHECK (effect IN ('allow', 'deny')),
  updated_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (department_id, role_slug, permission_code)
);

CREATE INDEX IF NOT EXISTS idx_dept_role_perms_lookup
  ON public.department_role_permissions(department_id, role_slug);

DROP TRIGGER IF EXISTS trg_touch_department_role_permissions ON public.department_role_permissions;
CREATE TRIGGER trg_touch_department_role_permissions
  BEFORE UPDATE ON public.department_role_permissions
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DO $$
BEGIN
  ALTER TABLE public.permission_change_history DROP CONSTRAINT IF EXISTS permission_change_history_target_type_check;
  ALTER TABLE public.permission_change_history
    ADD CONSTRAINT permission_change_history_target_type_check
    CHECK (
      target_type IN (
        'department',
        'department_role',
        'role',
        'user_exception',
        'temporary_grant',
        'user_role',
        'defaults_reset',
        'website'
      )
    );
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

-- Seed sensible baseline department role permissions (preserving existing entries via ON CONFLICT DO NOTHING)
DO $$
DECLARE
  v_rd UUID;
  v_hr UUID;
  v_sp UUID;
  v_mk UUID;
  p TEXT;
  v_standard_member_perms TEXT[] := ARRAY[
    'command_centre.view', 'departments.view', 'attendance.view', 'contributions.view',
    'calendar.view', 'tasks.view', 'tasks.update', 'events.view', 'knowledge.view',
    'analytics.view', 'support.view', 'support.create'
  ];
  v_dept_head_perms TEXT[] := ARRAY[
    'command_centre.view', 'departments.view', 'members.view',
    'attendance.view', 'attendance.create', 'attendance.edit',
    'contributions.view', 'contributions.create',
    'calendar.view', 'calendar.create', 'calendar.edit',
    'tasks.view', 'tasks.create', 'tasks.edit', 'tasks.update', 'tasks.assign',
    'events.view', 'knowledge.view', 'knowledge.create',
    'analytics.view', 'support.view', 'support.create', 'leaderboard.view'
  ];
  v_hr_member_perms TEXT[] := ARRAY[
    'command_centre.view', 'members.view', 'members.edit', 'members.update', 'members.details',
    'approvals.view', 'circulars.view', 'departments.view',
    'attendance.view', 'attendance.create', 'attendance.edit', 'attendance.update',
    'contributions.view', 'contributions.create', 'contributions.edit',
    'calendar.view', 'calendar.create',
    'tasks.view', 'tasks.create', 'tasks.edit', 'tasks.update', 'tasks.assign',
    'events.view', 'guests.view', 'knowledge.view', 'knowledge.create', 'knowledge.edit',
    'analytics.view', 'support.view', 'support.create', 'support.edit', 'leaderboard.view'
  ];
  v_hr_head_perms TEXT[] := ARRAY[
    'command_centre.view',
    'members.view', 'members.create', 'members.edit', 'members.update', 'members.approve', 'members.reject', 'members.export', 'members.details',
    'approvals.view', 'approvals.approve', 'approvals.reject',
    'circulars.view', 'circulars.create', 'circulars.edit', 'circulars.close', 'circulars.cancel',
    'departments.view', 'departments.assign_roles', 'departments.transfer',
    'attendance.view', 'attendance.create', 'attendance.edit', 'attendance.update', 'attendance.delete', 'attendance.export',
    'contributions.view', 'contributions.create', 'contributions.edit', 'contributions.verify',
    'calendar.view', 'calendar.create', 'calendar.edit',
    'tasks.view', 'tasks.create', 'tasks.edit', 'tasks.update', 'tasks.assign', 'tasks.verify', 'tasks.extend', 'tasks.excuse', 'tasks.export',
    'leaderboard.view', 'leaderboard.export',
    'events.view', 'guests.view', 'guests.create', 'guests.edit',
    'knowledge.view', 'knowledge.create', 'knowledge.edit', 'knowledge.publish',
    'analytics.view', 'analytics.export',
    'support.view', 'support.create', 'support.edit'
  ];
BEGIN
  SELECT id INTO v_rd FROM public.departments WHERE slug = 'research-and-development' LIMIT 1;
  SELECT id INTO v_hr FROM public.departments WHERE slug = 'hr-and-administration' LIMIT 1;
  SELECT id INTO v_sp FROM public.departments WHERE slug = 'sponsors-and-partnerships' LIMIT 1;
  SELECT id INTO v_mk FROM public.departments WHERE slug = 'marketing-and-promotion' LIMIT 1;

  IF v_rd IS NOT NULL THEN
    FOREACH p IN ARRAY v_standard_member_perms LOOP
      INSERT INTO public.department_role_permissions (department_id, role_slug, permission_code, effect)
      VALUES (v_rd, 'member', p, 'allow')
      ON CONFLICT (department_id, role_slug, permission_code) DO NOTHING;
    END LOOP;
    FOREACH p IN ARRAY v_dept_head_perms LOOP
      INSERT INTO public.department_role_permissions (department_id, role_slug, permission_code, effect)
      VALUES (v_rd, 'department_head', p, 'allow')
      ON CONFLICT (department_id, role_slug, permission_code) DO NOTHING;
    END LOOP;
  END IF;

  IF v_sp IS NOT NULL THEN
    FOREACH p IN ARRAY v_standard_member_perms LOOP
      INSERT INTO public.department_role_permissions (department_id, role_slug, permission_code, effect)
      VALUES (v_sp, 'member', p, 'allow')
      ON CONFLICT (department_id, role_slug, permission_code) DO NOTHING;
    END LOOP;
    FOREACH p IN ARRAY v_dept_head_perms LOOP
      INSERT INTO public.department_role_permissions (department_id, role_slug, permission_code, effect)
      VALUES (v_sp, 'department_head', p, 'allow')
      ON CONFLICT (department_id, role_slug, permission_code) DO NOTHING;
    END LOOP;
  END IF;

  IF v_mk IS NOT NULL THEN
    FOREACH p IN ARRAY (v_standard_member_perms || ARRAY['knowledge.create']) LOOP
      INSERT INTO public.department_role_permissions (department_id, role_slug, permission_code, effect)
      VALUES (v_mk, 'member', p, 'allow')
      ON CONFLICT (department_id, role_slug, permission_code) DO NOTHING;
    END LOOP;
    FOREACH p IN ARRAY v_dept_head_perms LOOP
      INSERT INTO public.department_role_permissions (department_id, role_slug, permission_code, effect)
      VALUES (v_mk, 'department_head', p, 'allow')
      ON CONFLICT (department_id, role_slug, permission_code) DO NOTHING;
    END LOOP;
  END IF;

  IF v_hr IS NOT NULL THEN
    FOREACH p IN ARRAY v_hr_member_perms LOOP
      INSERT INTO public.department_role_permissions (department_id, role_slug, permission_code, effect)
      VALUES (v_hr, 'hr_member', p, 'allow')
      ON CONFLICT (department_id, role_slug, permission_code) DO NOTHING;
    END LOOP;
    FOREACH p IN ARRAY v_hr_head_perms LOOP
      INSERT INTO public.department_role_permissions (department_id, role_slug, permission_code, effect)
      VALUES (v_hr, 'hr_head', p, 'allow')
      ON CONFLICT (department_id, role_slug, permission_code) DO NOTHING;
    END LOOP;
  END IF;
END $$;

-- Upgrade authoritative PostgreSQL has_permission() to evaluate Department Role Matrix
CREATE OR REPLACE FUNCTION public.has_permission(perm_code TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := public.firebase_uid();
  v_account_status TEXT;
  v_restriction_status TEXT;
  v_sys_role TEXT;
  v_granted TEXT[];
  v_super_admin_only BOOLEAN := perm_code = ANY(ARRAY[
    'roles.create', 'roles.edit', 'roles.update', 'roles.delete', 'roles.manage', 'roles.configure',
    'departments.create', 'departments.edit', 'departments.update', 'departments.delete', 'departments.manage', 'departments.archive', 'departments.restore',
    'settings.edit', 'settings.update', 'settings.manage', 'settings.configure',
    'website.edit', 'website.publish', 'website.media',
    'audit.delete', 'audit.configure',
    'users.delete'
  ]);
BEGIN
  IF v_uid IS NULL OR perm_code IS NULL OR perm_code = '' THEN
    RETURN FALSE;
  END IF;

  SELECT account_status, restriction_status
  INTO v_account_status, v_restriction_status
  FROM public.profiles
  WHERE id = v_uid;

  IF NOT FOUND OR v_account_status = 'suspended' OR (v_restriction_status IS NOT NULL AND v_restriction_status <> 'normal') THEN
    RETURN FALSE;
  END IF;

  SELECT role, granted_permissions INTO v_sys_role, v_granted FROM public.user_roles WHERE user_id = v_uid;
  IF v_sys_role = 'super_admin' THEN
    RETURN TRUE;
  END IF;

  IF v_super_admin_only THEN
    RETURN FALSE;
  END IF;

  -- Explicit User Denial overrides everything below Super Admin
  IF EXISTS (
    SELECT 1 FROM public.user_permission_exceptions upe
    WHERE upe.user_id = v_uid
      AND upe.permission_code = perm_code
      AND upe.effect = 'deny'
  ) THEN
    RETURN FALSE;
  END IF;

  -- Explicit User Allow
  IF EXISTS (
    SELECT 1 FROM public.user_permission_exceptions upe
    WHERE upe.user_id = v_uid
      AND upe.permission_code = perm_code
      AND upe.effect = 'allow'
  ) THEN
    RETURN TRUE;
  END IF;

  -- Active Temporary Grant
  IF EXISTS (
    SELECT 1 FROM public.temporary_permission_grants tpg
    WHERE tpg.user_id = v_uid
      AND tpg.revoked_at IS NULL
      AND NOW() BETWEEN tpg.starts_at AND tpg.expires_at
      AND perm_code = ANY(tpg.permissions)
  ) THEN
    RETURN TRUE;
  END IF;

  -- Direct Granted Permissions
  IF v_granted IS NOT NULL AND perm_code = ANY(v_granted) THEN
    RETURN TRUE;
  END IF;

  -- Active Custom / Assigned Roles
  IF EXISTS (
    SELECT 1
    FROM public.user_role_assignments ura
    JOIN public.roles r ON r.id = ura.role_id
    WHERE ura.user_id = v_uid
      AND ura.status = 'active'
      AND (ura.expires_at IS NULL OR ura.expires_at > NOW())
      AND r.status = 'active'
      AND perm_code = ANY(r.permissions)
  ) THEN
    RETURN TRUE;
  END IF;

  -- Department-Role Specific Matrix (evaluated via headship & HR vs standard department membership)
  IF EXISTS (
    SELECT 1
    FROM public.departments d
    JOIN public.department_role_permissions drp ON drp.department_id = d.id
    LEFT JOIN public.department_members dm
      ON dm.department_id = d.id AND dm.user_id = v_uid AND dm.status = 'active'
    LEFT JOIN public.memberships m
      ON m.user_id = v_uid AND m.status IN ('active', 'resignation_pending')
    WHERE COALESCE(d.status, 'active') = 'active'
      AND (d.head_user_id = v_uid OR (dm.id IS NOT NULL AND m.id IS NOT NULL))
      AND drp.permission_code = perm_code
      AND drp.effect = 'allow'
      AND drp.role_slug = (
        CASE
          WHEN d.slug = 'hr-and-administration' AND d.head_user_id = v_uid THEN 'hr_head'
          WHEN d.slug = 'hr-and-administration' THEN 'hr_member'
          WHEN d.head_user_id = v_uid THEN 'department_head'
          ELSE 'member'
        END
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.department_role_permissions drp_deny
        WHERE drp_deny.department_id = d.id
          AND drp_deny.permission_code = perm_code
          AND drp_deny.effect = 'deny'
          AND drp_deny.role_slug = drp.role_slug
      )
  ) THEN
    RETURN TRUE;
  END IF;

  -- Department Base Defaults (unless explicitly denied at department-role or department level)
  IF EXISTS (
    SELECT 1
    FROM public.department_members dm
    JOIN public.departments d ON d.id = dm.department_id
    JOIN public.department_permissions dp ON dp.department_id = dm.department_id
    JOIN public.memberships m ON m.user_id = dm.user_id AND m.status IN ('active', 'resignation_pending')
    WHERE dm.user_id = v_uid
      AND dm.status = 'active'
      AND COALESCE(d.status, 'active') = 'active'
      AND dp.permission_code = perm_code
      AND dp.effect = 'allow'
      AND NOT EXISTS (
        SELECT 1
        FROM public.department_role_permissions drp_deny
        WHERE drp_deny.department_id = d.id
          AND drp_deny.permission_code = perm_code
          AND drp_deny.effect = 'deny'
          AND drp_deny.role_slug = (
            CASE
              WHEN d.slug = 'hr-and-administration' AND d.head_user_id = v_uid THEN 'hr_head'
              WHEN d.slug = 'hr-and-administration' THEN 'hr_member'
              WHEN d.head_user_id = v_uid THEN 'department_head'
              ELSE 'member'
            END
          )
      )
  ) THEN
    RETURN TRUE;
  END IF;

  RETURN FALSE;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. DEPARTMENT-SCOPED RLS ON ATTENDANCE & TASKS
-- Blocks cross-department access/writes for non-HR department heads even at SQL/RLS level
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Members read authorized attendance sessions" ON public.attendance_sessions;
CREATE POLICY "Members read authorized attendance sessions"
  ON public.attendance_sessions FOR SELECT
  USING (
    public.is_hr_administrator()
    OR public.is_department_head_of(department_id)
    OR (
      public.is_active_unrestricted_user()
      AND (
        department_id IS NULL
        OR EXISTS (
          SELECT 1 FROM public.department_members dm
          WHERE dm.department_id = attendance_sessions.department_id
            AND dm.user_id = public.firebase_uid()
            AND dm.status = 'active'
        )
      )
      AND (
        public.has_any_role(ARRAY['member', 'department_head', 'administrator', 'super_admin'])
        OR public.has_permission('attendance.view')
      )
    )
  );

DROP POLICY IF EXISTS "Authorized staff manage attendance sessions" ON public.attendance_sessions;
CREATE POLICY "Authorized staff manage attendance sessions"
  ON public.attendance_sessions FOR ALL
  USING (
    public.is_hr_administrator()
    OR public.is_department_head_of(department_id)
  )
  WITH CHECK (
    public.is_hr_administrator()
    OR public.is_department_head_of(department_id)
  );

DROP POLICY IF EXISTS "Users read own attendance; authorized staff read dept or all" ON public.attendance_records;
CREATE POLICY "Users read own attendance; authorized staff read dept or all"
  ON public.attendance_records FOR SELECT
  USING (
    user_id = public.firebase_uid()
    OR public.is_hr_administrator()
    OR EXISTS (
      SELECT 1 FROM public.attendance_sessions s
      WHERE s.id = attendance_records.session_id
        AND public.is_department_head_of(s.department_id)
    )
  );

DROP POLICY IF EXISTS "Authorized staff manage attendance records" ON public.attendance_records;
CREATE POLICY "Authorized staff manage attendance records"
  ON public.attendance_records FOR ALL
  USING (
    public.is_hr_administrator()
    OR EXISTS (
      SELECT 1 FROM public.attendance_sessions s
      WHERE s.id = attendance_records.session_id
        AND public.is_department_head_of(s.department_id)
    )
  )
  WITH CHECK (
    public.is_hr_administrator()
    OR EXISTS (
      SELECT 1 FROM public.attendance_sessions s
      WHERE s.id = attendance_records.session_id
        AND public.is_department_head_of(s.department_id)
    )
  );

DROP POLICY IF EXISTS "Assignees update task status; heads/admins manage tasks" ON public.tasks;
CREATE POLICY "Assignees update task status; heads/admins manage tasks"
  ON public.tasks FOR ALL
  USING (
    public.is_hr_administrator()
    OR public.is_department_head_of(department_id)
    OR assigned_to = public.firebase_uid()
    OR EXISTS (
      SELECT 1 FROM public.task_assignments ta
      WHERE ta.task_id = tasks.id AND ta.user_id = public.firebase_uid()
    )
  )
  WITH CHECK (
    public.is_hr_administrator()
    OR public.is_department_head_of(department_id)
  );

DROP POLICY IF EXISTS task_submissions_read_own_or_admin ON public.task_submissions;
CREATE POLICY task_submissions_read_own_or_admin ON public.task_submissions
  FOR SELECT USING (
    user_id = public.firebase_uid()
    OR public.is_hr_administrator()
    OR EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = task_submissions.task_id
        AND public.is_department_head_of(t.department_id)
    )
  );

DROP POLICY IF EXISTS task_submissions_write_own_or_admin ON public.task_submissions;
CREATE POLICY task_submissions_write_own_or_admin ON public.task_submissions
  FOR ALL
  USING (
    user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['super_admin'])
    OR (
      public.is_hr_administrator()
      AND (public.has_permission('tasks.verify') OR public.has_permission('tasks.assign'))
    )
    OR (
      public.has_permission('tasks.verify')
      AND EXISTS (
        SELECT 1 FROM public.tasks t
        WHERE t.id = task_submissions.task_id
          AND public.is_department_head_of(t.department_id)
      )
    )
  )
  WITH CHECK (
    user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['super_admin'])
    OR (
      public.is_hr_administrator()
      AND (public.has_permission('tasks.verify') OR public.has_permission('tasks.assign'))
    )
    OR (
      public.has_permission('tasks.verify')
      AND EXISTS (
        SELECT 1 FROM public.tasks t
        WHERE t.id = task_submissions.task_id
          AND public.is_department_head_of(t.department_id)
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 4. PERMANENT ACCOUNT DELETION, TOMBSTONES & FINANCIAL/AUDIT PRESERVATION
-- Ensure deleting a user profile NEVER triggers FK errors or cascade-deletes
-- protected financial, payment, order, check-in, or audit records.
-- ----------------------------------------------------------------------------
ALTER TABLE public.event_checkins
  ALTER COLUMN checked_in_by DROP NOT NULL;

DO $$
BEGIN
  ALTER TABLE public.event_checkins DROP CONSTRAINT IF EXISTS event_checkins_checked_in_by_fkey;
  ALTER TABLE public.event_checkins
    ADD CONSTRAINT event_checkins_checked_in_by_fkey
    FOREIGN KEY (checked_in_by) REFERENCES public.profiles(id) ON DELETE SET NULL;
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

ALTER TABLE public.membership_payments
  ALTER COLUMN user_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS anonymized_user_ref TEXT NOT NULL DEFAULT '';

DO $$
BEGIN
  ALTER TABLE public.membership_payments DROP CONSTRAINT IF EXISTS membership_payments_user_id_fkey;
  ALTER TABLE public.membership_payments
    ADD CONSTRAINT membership_payments_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

ALTER TABLE public.task_credit_ledger
  ALTER COLUMN user_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS anonymized_user_ref TEXT NOT NULL DEFAULT '';

DO $$
BEGIN
  ALTER TABLE public.task_credit_ledger DROP CONSTRAINT IF EXISTS task_credit_ledger_user_id_fkey;
  ALTER TABLE public.task_credit_ledger
    ADD CONSTRAINT task_credit_ledger_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS anonymized_user_ref TEXT NOT NULL DEFAULT '';

ALTER TABLE public.tickets
  ADD COLUMN IF NOT EXISTS anonymized_user_ref TEXT NOT NULL DEFAULT '';

ALTER TABLE public.support_requests
  ADD COLUMN IF NOT EXISTS anonymized_user_ref TEXT NOT NULL DEFAULT '';

ALTER TABLE public.audit_logs
  ADD COLUMN IF NOT EXISTS anonymized_user_ref TEXT NOT NULL DEFAULT '';

ALTER TABLE public.deletion_requests
  ADD COLUMN IF NOT EXISTS retention_report JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS storage_objects_deleted INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
  ALTER TABLE public.deletion_requests DROP CONSTRAINT IF EXISTS deletion_requests_lifecycle_status_check;
  ALTER TABLE public.deletion_requests
    ADD CONSTRAINT deletion_requests_lifecycle_status_check
    CHECK (
      lifecycle_status IN (
        'active',
        'archived',
        'soft_deleted',
        'pending_deletion',
        'under_review',
        'on_legal_hold',
        'processing',
        'completed',
        'failed',
        'anonymized',
        'permanently_purged'
      )
    );
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

CREATE TABLE IF NOT EXISTS public.deleted_account_tombstones (
  user_id TEXT PRIMARY KEY,
  email_hash TEXT NOT NULL DEFAULT '',
  deleted_by TEXT NOT NULL DEFAULT '',
  deleted_by_email TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  firebase_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  retention_report JSONB NOT NULL DEFAULT '{}'::jsonb,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_deleted_account_tombstones_deleted_at
  ON public.deleted_account_tombstones(deleted_at DESC);

-- ----------------------------------------------------------------------------
-- 5. INTERACTIVE PUBLIC WEBSITE EDITOR (CMS) TABLES & SEED CONTENT
-- Structured JSON schemas only — zero raw arbitrary script/HTML injection.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.site_cms_state (
  env TEXT PRIMARY KEY CHECK (env IN ('draft', 'published')),
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  version_number INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by_email TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_touch_site_cms_state ON public.site_cms_state;
CREATE TRIGGER trg_touch_site_cms_state
  BEFORE UPDATE ON public.site_cms_state
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TABLE IF NOT EXISTS public.site_cms_pages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  sections JSONB NOT NULL DEFAULT '[]'::jsonb,
  draft_sections JSONB NOT NULL DEFAULT '[]'::jsonb,
  seo JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'archived')),
  show_in_nav BOOLEAN NOT NULL DEFAULT FALSE,
  nav_order INTEGER NOT NULL DEFAULT 100,
  is_system_page BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_touch_site_cms_pages ON public.site_cms_pages;
CREATE TRIGGER trg_touch_site_cms_pages
  BEFORE UPDATE ON public.site_cms_pages
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TABLE IF NOT EXISTS public.site_cms_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version_number INTEGER NOT NULL,
  action_type TEXT NOT NULL DEFAULT 'publish' CHECK (action_type IN ('publish', 'revert', 'backup')),
  summary TEXT NOT NULL DEFAULT '',
  config_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  pages_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
  actor_user_id TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_email TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_site_cms_versions_created
  ON public.site_cms_versions(created_at DESC);

CREATE TABLE IF NOT EXISTS public.site_media_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket TEXT NOT NULL DEFAULT 'public-assets',
  storage_path TEXT NOT NULL UNIQUE,
  public_url TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'image/jpeg',
  file_size_bytes BIGINT NOT NULL DEFAULT 0,
  alt_text TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'general',
  uploaded_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  uploaded_by_email TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_site_media_assets_created
  ON public.site_media_assets(created_at DESC);

-- Seed initial draft & published CMS configuration matching live ORIVA site
DO $$
DECLARE
  v_default_config JSONB := '{
    "announcementBanner": {
      "enabled": false,
      "text": "2026 ORIVA Membership Applications are open across all four core departments.",
      "linkLabel": "Apply Now",
      "linkHref": "/membership",
      "tone": "burgundy"
    },
    "hero": {
      "kicker": "ORIVA Organizational Ecosystem",
      "headline": "Coordinate members, departments, events, and verifiable digital identities.",
      "subheadline": "ORIVA connects public engagement, transparent membership onboarding, multi-department governance, and manual-verified event ticketing in one unified platform.",
      "primaryCtaLabel": "Apply for Membership",
      "primaryCtaHref": "/membership",
      "secondaryCtaLabel": "Browse Upcoming Events",
      "secondaryCtaHref": "/events",
      "heroImageUrl": "/images/hero-oriva.jpg",
      "heroImageAlt": "ORIVA annual assembly hall"
    },
    "stats": [
      { "id": "stat-depts", "label": "Core Departments", "value": "04", "detail": "R&D, HR & Admin, Sponsors, Marketing" },
      { "id": "stat-pillars", "label": "Official Modules", "value": "06", "detail": "Command, ID, Events, Knowledge, Analytics, Support" },
      { "id": "stat-ticketing", "label": "Manual Verification", "value": "100%", "detail": "Receipt-backed financial approval & QR tickets" }
    ],
    "pillars": {
      "kicker": "Architecture",
      "heading": "Six Core Organizational Modules",
      "items": [
        { "id": "p1", "number": "01", "title": "Organizational Command Centre", "description": "Role-aware workspaces, circulars, tasks, attendance sessions, and governance queues.", "visible": true },
        { "id": "p2", "number": "02", "title": "Digital ORIVA ID", "description": "Verifiable member credentials with QR verification, standing lifecycle, and department placement.", "visible": true },
        { "id": "p3", "number": "03", "title": "Event Operations Centre", "description": "Public registration, guest ticketing, manual receipt verification, and live door QR check-ins.", "visible": true },
        { "id": "p4", "number": "04", "title": "ORIVA Knowledge Base", "description": "Department-scoped documents, official policies, templates, and acknowledgement tracking.", "visible": true },
        { "id": "p5", "number": "05", "title": "Organizational Performance Analytics", "description": "Departmental membership counts, completion velocity, contribution impact, and credit standing.", "visible": true },
        { "id": "p6", "number": "06", "title": "Support & Issue Reporting", "description": "Structured member and guest support queues routed to responsible administrative staff.", "visible": true }
      ]
    },
    "ctaSection": {
      "enabled": true,
      "heading": "Ready to join ORIVA or attend our next forum?",
      "body": "Apply through a structured department circular or register directly as an event guest with verifiable manual ticketing.",
      "primaryLabel": "Start Membership Application",
      "primaryHref": "/membership",
      "secondaryLabel": "Contact ORIVA Team",
      "secondaryHref": "/contact"
    },
    "navigation": {
      "brandTitle": "ORIVA",
      "brandImageUrl": "/images/oriva-crest.png",
      "primaryActionLabel": "Join ORIVA",
      "primaryActionHref": "/membership",
      "headerLinks": [
        { "id": "nav-about", "label": "About", "href": "/about", "visible": true, "openInNewTab": false },
        { "id": "nav-departments", "label": "Departments", "href": "/departments", "visible": true, "openInNewTab": false },
        { "id": "nav-events", "label": "Events", "href": "/events", "visible": true, "openInNewTab": false },
        { "id": "nav-contact", "label": "Contact", "href": "/contact", "visible": true, "openInNewTab": false }
      ],
      "footerColumns": [
        {
          "id": "footer-org",
          "title": "Organization",
          "links": [
            { "id": "fl-about", "label": "About ORIVA", "href": "/about", "visible": true },
            { "id": "fl-depts", "label": "Core Departments", "href": "/departments", "visible": true },
            { "id": "fl-events", "label": "Public Events", "href": "/events", "visible": true }
          ]
        },
        {
          "id": "footer-part",
          "title": "Participation",
          "links": [
            { "id": "fl-mem", "label": "Apply for Membership", "href": "/membership", "visible": true },
            { "id": "fl-lookup", "label": "Ticket & Order Lookup", "href": "/tickets/lookup", "visible": true },
            { "id": "fl-contact", "label": "Support & Contact", "href": "/contact", "visible": true }
          ]
        }
      ],
      "footerTagline": "Governance, verifiable member credentials, and civic event operations in one coordinated system.",
      "copyrightText": "ORIVA Organizational Platform. All rights reserved."
    },
    "theme": {
      "preset": "oriva_burgundy",
      "surfaceTone": "cream_warm",
      "accentTone": "burgundy_classic",
      "headerStyle": "sticky_clean",
      "cardBorderStyle": "hairline",
      "density": "editorial",
      "showStatsBand": true,
      "showModulesSection": true,
      "showEventsSection": true,
      "showDepartmentsSection": true
    },
    "pageOverrides": {
      "about": {
        "kicker": "Organizational Charter",
        "title": "About ORIVA",
        "intro": "ORIVA exists to coordinate research, civic outreach, institutional partnerships, and transparent operational execution across dedicated member departments.",
        "highlights": [
          { "id": "ab-1", "title": "Accountable Governance", "body": "Every administrative action, membership decision, and financial receipt verification is recorded with verifiable attribution." },
          { "id": "ab-2", "title": "Structured Departments", "body": "Members collaborate inside Research and Development, HR and Administration, Sponsors and Partnerships, and Marketing and Promotion." },
          { "id": "ab-3", "title": "Verifiable Credentials", "body": "Approved active members hold a Digital ORIVA ID integrated with attendance tracking and event operations." }
        ]
      },
      "departments": {
        "kicker": "Organizational Structure",
        "title": "Core Departments",
        "intro": "ORIVA operates through four official departments, each maintaining a dedicated mandate, leadership structure, and member roster."
      },
      "events": {
        "kicker": "Assemblies, Symposia & Forums",
        "title": "ORIVA Events",
        "intro": "Register for published ORIVA assemblies as a guest or active member. Verified manual payments issue instant scannable QR tickets."
      },
      "membership": {
        "kicker": "Recruitment & Onboarding",
        "title": "ORIVA Membership",
        "intro": "Submit a formal membership application aligned to an official recruitment circular and receive department onboarding upon review."
      },
      "contact": {
        "kicker": "Public & Member Inquiries",
        "title": "Contact ORIVA",
        "intro": "Reach out regarding institutional partnerships, event ticketing support, or membership inquiries.",
        "officialEmail": "contact@oriva.org",
        "officeHours": "Sunday – Thursday, 10:00 AM – 6:00 PM (Asia/Dhaka)",
        "locationNote": "ORIVA Central Secretariat, Dhaka"
      }
    }
  }'::jsonb;
BEGIN
  INSERT INTO public.site_cms_state (env, config, version_number, updated_by_email)
  VALUES
    ('published', v_default_config, 1, 'system@oriva.org'),
    ('draft', v_default_config, 1, 'system@oriva.org')
  ON CONFLICT (env) DO NOTHING;

  INSERT INTO public.site_cms_versions (version_number, action_type, summary, config_snapshot, actor_email)
  SELECT 1, 'publish', 'Initial ORIVA public website baseline', v_default_config, 'system@oriva.org'
  WHERE NOT EXISTS (SELECT 1 FROM public.site_cms_versions);

  INSERT INTO public.site_cms_pages (slug, title, subtitle, status, show_in_nav, nav_order, is_system_page, sections, draft_sections)
  VALUES
    ('about', 'About ORIVA', 'Organizational Charter & Mission', 'published', TRUE, 10, TRUE, '[]'::jsonb, '[]'::jsonb),
    ('departments', 'Departments', 'Four Official ORIVA Departments', 'published', TRUE, 20, TRUE, '[]'::jsonb, '[]'::jsonb),
    ('events', 'Events', 'Assemblies, Symposia & Forums', 'published', TRUE, 30, TRUE, '[]'::jsonb, '[]'::jsonb),
    ('membership', 'Membership', 'Recruitment & Onboarding', 'published', FALSE, 40, TRUE, '[]'::jsonb, '[]'::jsonb),
    ('contact', 'Contact', 'Public & Member Inquiries', 'published', TRUE, 50, TRUE, '[]'::jsonb, '[]'::jsonb)
  ON CONFLICT (slug) DO NOTHING;
END $$;

-- ----------------------------------------------------------------------------
-- 6. GRANTS, RLS POLICIES & REALTIME PUBLICATION
-- ----------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON public.department_role_permissions TO authenticated, service_role, postgres;
GRANT SELECT ON public.department_role_permissions TO anon;

GRANT SELECT, INSERT ON public.deleted_account_tombstones TO authenticated, service_role, postgres;

GRANT SELECT ON public.site_cms_state TO anon, authenticated, service_role, postgres;
GRANT INSERT, UPDATE, DELETE ON public.site_cms_state TO authenticated, service_role, postgres;

GRANT SELECT ON public.site_cms_pages TO anon, authenticated, service_role, postgres;
GRANT INSERT, UPDATE, DELETE ON public.site_cms_pages TO authenticated, service_role, postgres;

GRANT SELECT, INSERT ON public.site_cms_versions TO authenticated, service_role, postgres;

GRANT SELECT ON public.site_media_assets TO anon, authenticated, service_role, postgres;
GRANT INSERT, UPDATE, DELETE ON public.site_media_assets TO authenticated, service_role, postgres;

ALTER TABLE public.department_role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deleted_account_tombstones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_cms_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_cms_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_cms_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_media_assets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users read dept role permissions" ON public.department_role_permissions;
CREATE POLICY "Authenticated users read dept role permissions"
  ON public.department_role_permissions FOR SELECT
  USING (public.firebase_uid() IS NOT NULL);

DROP POLICY IF EXISTS "Only super_admin manages dept role permissions" ON public.department_role_permissions;
CREATE POLICY "Only super_admin manages dept role permissions"
  ON public.department_role_permissions FOR ALL
  USING (public.has_any_role(ARRAY['super_admin']))
  WITH CHECK (public.has_any_role(ARRAY['super_admin']));

DROP POLICY IF EXISTS "Only super_admin reads deleted account tombstones" ON public.deleted_account_tombstones;
CREATE POLICY "Only super_admin reads deleted account tombstones"
  ON public.deleted_account_tombstones FOR ALL
  USING (public.has_any_role(ARRAY['super_admin']))
  WITH CHECK (public.has_any_role(ARRAY['super_admin']));

DROP POLICY IF EXISTS "Public reads published CMS state; authorized editors read draft" ON public.site_cms_state;
CREATE POLICY "Public reads published CMS state; authorized editors read draft"
  ON public.site_cms_state FOR SELECT
  USING (
    env = 'published'
    OR public.has_any_role(ARRAY['super_admin'])
    OR public.has_permission('website.view')
    OR public.has_permission('website.edit')
  );

DROP POLICY IF EXISTS "Super admin and website editors manage CMS state" ON public.site_cms_state;
CREATE POLICY "Super admin and website editors manage CMS state"
  ON public.site_cms_state FOR ALL
  USING (public.has_any_role(ARRAY['super_admin']) OR public.has_permission('website.edit'))
  WITH CHECK (public.has_any_role(ARRAY['super_admin']) OR public.has_permission('website.edit'));

DROP POLICY IF EXISTS "Public reads published CMS pages; editors read all" ON public.site_cms_pages;
CREATE POLICY "Public reads published CMS pages; editors read all"
  ON public.site_cms_pages FOR SELECT
  USING (
    status = 'published'
    OR public.has_any_role(ARRAY['super_admin'])
    OR public.has_permission('website.view')
    OR public.has_permission('website.edit')
  );

DROP POLICY IF EXISTS "Super admin and website editors manage CMS pages" ON public.site_cms_pages;
CREATE POLICY "Super admin and website editors manage CMS pages"
  ON public.site_cms_pages FOR ALL
  USING (public.has_any_role(ARRAY['super_admin']) OR public.has_permission('website.edit'))
  WITH CHECK (public.has_any_role(ARRAY['super_admin']) OR public.has_permission('website.edit'));

DROP POLICY IF EXISTS "Website editors read CMS version snapshots" ON public.site_cms_versions;
CREATE POLICY "Website editors read CMS version snapshots"
  ON public.site_cms_versions FOR SELECT
  USING (public.has_any_role(ARRAY['super_admin']) OR public.has_permission('website.view'));

DROP POLICY IF EXISTS "Super admin and publishers insert CMS version snapshots" ON public.site_cms_versions;
CREATE POLICY "Super admin and publishers insert CMS version snapshots"
  ON public.site_cms_versions FOR INSERT
  WITH CHECK (public.has_any_role(ARRAY['super_admin']) OR public.has_permission('website.publish'));

DROP POLICY IF EXISTS "Public reads media assets; authorized editors manage media" ON public.site_media_assets;
CREATE POLICY "Public reads media assets; authorized editors manage media"
  ON public.site_media_assets FOR SELECT
  USING (TRUE);

DROP POLICY IF EXISTS "Authorized website media managers insert or delete media" ON public.site_media_assets;
CREATE POLICY "Authorized website media managers insert or delete media"
  ON public.site_media_assets FOR ALL
  USING (public.has_any_role(ARRAY['super_admin']) OR public.has_permission('website.media') OR public.has_permission('website.edit'))
  WITH CHECK (public.has_any_role(ARRAY['super_admin']) OR public.has_permission('website.media') OR public.has_permission('website.edit'));

-- Enable Supabase Realtime on new governance & CMS tables
DO $$
DECLARE
  rt_table TEXT;
BEGIN
  FOREACH rt_table IN ARRAY ARRAY[
    'department_role_permissions',
    'deletion_requests',
    'site_cms_state',
    'site_cms_pages',
    'site_media_assets'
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
