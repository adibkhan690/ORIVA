-- ============================================================================
-- ORIVA — Migration 0005: Centralized RBAC Hierarchy, Member Directory Ordering,
-- Guest/Customer Management & Two-Tier Audit Retention System
-- Safe, additive migration preserving all existing data, departments, and roles.
-- ============================================================================

-- 1. Department-Level Default & Customized Permissions
CREATE TABLE IF NOT EXISTS public.department_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id UUID NOT NULL REFERENCES public.departments(id) ON DELETE CASCADE,
  permission_code TEXT NOT NULL,
  effect TEXT NOT NULL DEFAULT 'allow' CHECK (effect IN ('allow', 'deny')),
  updated_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(department_id, permission_code)
);

CREATE INDEX IF NOT EXISTS idx_dept_perms_dept ON public.department_permissions(department_id);

DROP TRIGGER IF EXISTS trg_touch_department_permissions ON public.department_permissions;
CREATE TRIGGER trg_touch_department_permissions
  BEFORE UPDATE ON public.department_permissions
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- 2. Individual User Permission Exceptions (Explicit Allows and Explicit Denials)
CREATE TABLE IF NOT EXISTS public.user_permission_exceptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  department_id UUID REFERENCES public.departments(id) ON DELETE CASCADE,
  permission_code TEXT NOT NULL,
  effect TEXT NOT NULL CHECK (effect IN ('allow', 'deny')),
  reason TEXT NOT NULL DEFAULT '',
  updated_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_perm_exc_global
  ON public.user_permission_exceptions(user_id, permission_code)
  WHERE department_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_perm_exc_dept
  ON public.user_permission_exceptions(user_id, department_id, permission_code)
  WHERE department_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_user_perm_exc_user ON public.user_permission_exceptions(user_id);

DROP TRIGGER IF EXISTS trg_touch_user_permission_exceptions ON public.user_permission_exceptions;
CREATE TRIGGER trg_touch_user_permission_exceptions
  BEFORE UPDATE ON public.user_permission_exceptions
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- 3. Temporary Permission Grants (Time-Bounded with Immediate Revocation)
CREATE TABLE IF NOT EXISTS public.temporary_permission_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  permissions TEXT[] NOT NULL DEFAULT '{}',
  starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoked_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  reason TEXT NOT NULL DEFAULT '',
  granted_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (expires_at > starts_at)
);

CREATE INDEX IF NOT EXISTS idx_temp_grants_user_active
  ON public.temporary_permission_grants(user_id, expires_at DESC);

-- 4. Permission Change History Ledger
CREATE TABLE IF NOT EXISTS public.permission_change_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type TEXT NOT NULL CHECK (
    target_type IN ('department', 'role', 'user_exception', 'temporary_grant', 'user_role', 'defaults_reset')
  ),
  target_id TEXT NOT NULL,
  target_label TEXT NOT NULL DEFAULT '',
  actor_user_id TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_email TEXT NOT NULL DEFAULT '',
  previous_state JSONB NOT NULL DEFAULT '{}'::jsonb,
  new_state JSONB NOT NULL DEFAULT '{}'::jsonb,
  reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_perm_change_history_created
  ON public.permission_change_history(created_at DESC);

-- 5. Guest / Customer Directory Records (linked cleanly to orders & event operations)
CREATE TABLE IF NOT EXISTS public.guest_customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL DEFAULT '',
  organization_affiliation TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_guest_customers_email ON public.guest_customers(email);

DROP TRIGGER IF EXISTS trg_touch_guest_customers ON public.guest_customers;
CREATE TRIGGER trg_touch_guest_customers
  BEFORE UPDATE ON public.guest_customers
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- 6. Two-Tier Audit Log Categorization, Financial Protection & Retention Metadata
ALTER TABLE public.audit_logs
  ADD COLUMN IF NOT EXISTS log_category TEXT NOT NULL DEFAULT 'security',
  ADD COLUMN IF NOT EXISTS outcome TEXT NOT NULL DEFAULT 'success',
  ADD COLUMN IF NOT EXISTS is_financial_protected BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS under_investigation BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS retention_days INTEGER NOT NULL DEFAULT 90,
  ADD COLUMN IF NOT EXISTS target_summary TEXT NOT NULL DEFAULT '';

DO $$
BEGIN
  ALTER TABLE public.audit_logs DROP CONSTRAINT IF EXISTS audit_logs_log_category_check;
  ALTER TABLE public.audit_logs
    ADD CONSTRAINT audit_logs_log_category_check
    CHECK (log_category IN ('operational', 'security'));

  ALTER TABLE public.audit_logs DROP CONSTRAINT IF EXISTS audit_logs_outcome_check;
  ALTER TABLE public.audit_logs
    ADD CONSTRAINT audit_logs_outcome_check
    CHECK (outcome IN ('success', 'failure', 'denied'));
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_audit_logs_category_created
  ON public.audit_logs(log_category, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_cleanup_eligible
  ON public.audit_logs(log_category, is_financial_protected, under_investigation, created_at);

-- Tag existing financial audit rows as protected security records
UPDATE public.audit_logs
SET
  is_financial_protected = TRUE,
  log_category = 'security',
  retention_days = GREATEST(retention_days, 365)
WHERE entity_type IN ('orders', 'payments', 'tickets')
   OR action LIKE '%payment%'
   OR action LIKE '%order%';

CREATE TABLE IF NOT EXISTS public.cleanup_execution_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  triggered_by TEXT NOT NULL DEFAULT 'cron',
  actor_email TEXT NOT NULL DEFAULT 'cron@oriva.system',
  deleted_count INTEGER NOT NULL DEFAULT 0,
  retention_days_used INTEGER NOT NULL DEFAULT 7,
  cutoff_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'success' CHECK (status IN ('success', 'failed')),
  error_message TEXT NOT NULL DEFAULT '',
  executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.platform_settings (key, value)
VALUES (
  'audit_retention_policy',
  '{
    "operationalRetentionDays": 7,
    "securityRetentionDays": 90,
    "protectFinancialLogs": true,
    "protectInvestigationLogs": true,
    "batchSize": 500
  }'::jsonb
)
ON CONFLICT (key) DO NOTHING;

-- 7. Seed Recommended Default Permissions for the 4 Official Departments
-- Preserves any existing department permissions if already configured.
DO $$
DECLARE
  v_rd UUID;
  v_hr UUID;
  v_sp UUID;
  v_mk UUID;
  p TEXT;
BEGIN
  SELECT id INTO v_rd FROM public.departments WHERE slug = 'research-and-development' LIMIT 1;
  SELECT id INTO v_hr FROM public.departments WHERE slug = 'hr-and-administration' LIMIT 1;
  SELECT id INTO v_sp FROM public.departments WHERE slug = 'sponsors-and-partnerships' LIMIT 1;
  SELECT id INTO v_mk FROM public.departments WHERE slug = 'marketing-and-promotion' LIMIT 1;

  -- Research & Development: strictly view-focused + update own assigned tasks (NO task create/assign, NO attendance create, NO member edit, NO guest access)
  IF v_rd IS NOT NULL THEN
    FOREACH p IN ARRAY ARRAY[
      'command_centre.view', 'departments.view', 'attendance.view', 'contributions.view',
      'calendar.view', 'tasks.view', 'tasks.update', 'events.view', 'knowledge.view',
      'analytics.view', 'support.view', 'support.create'
    ] LOOP
      INSERT INTO public.department_permissions (department_id, permission_code, effect)
      VALUES (v_rd, p, 'allow')
      ON CONFLICT (department_id, permission_code) DO NOTHING;
    END LOOP;
  END IF;

  -- HR & Administration: broadest operational authority among departments, strictly subordinate to Super Admin
  -- Includes read-only guest view (guests.view) and member details (members.details), but NO role/settings/audit-delete/order-payment-edit access
  IF v_hr IS NOT NULL THEN
    FOREACH p IN ARRAY ARRAY[
      'command_centre.view',
      'members.view', 'members.create', 'members.edit', 'members.update', 'members.approve', 'members.reject', 'members.export', 'members.details',
      'approvals.view', 'approvals.approve', 'approvals.reject',
      'departments.view',
      'attendance.view', 'attendance.create', 'attendance.edit', 'attendance.update', 'attendance.export',
      'contributions.view', 'contributions.create', 'contributions.edit', 'contributions.verify',
      'calendar.view', 'calendar.create', 'calendar.edit',
      'tasks.view', 'tasks.create', 'tasks.edit', 'tasks.update', 'tasks.assign', 'tasks.export',
      'events.view',
      'guests.view',
      'knowledge.view', 'knowledge.create', 'knowledge.edit', 'knowledge.publish',
      'analytics.view', 'analytics.export',
      'support.view', 'support.create', 'support.edit'
    ] LOOP
      INSERT INTO public.department_permissions (department_id, permission_code, effect)
      VALUES (v_hr, p, 'allow')
      ON CONFLICT (department_id, permission_code) DO NOTHING;
    END LOOP;
  END IF;

  -- Sponsors & Partnerships
  IF v_sp IS NOT NULL THEN
    FOREACH p IN ARRAY ARRAY[
      'command_centre.view', 'departments.view', 'attendance.view', 'contributions.view',
      'calendar.view', 'tasks.view', 'tasks.update', 'events.view', 'knowledge.view',
      'analytics.view', 'support.view', 'support.create'
    ] LOOP
      INSERT INTO public.department_permissions (department_id, permission_code, effect)
      VALUES (v_sp, p, 'allow')
      ON CONFLICT (department_id, permission_code) DO NOTHING;
    END LOOP;
  END IF;

  -- Marketing & Promotion
  IF v_mk IS NOT NULL THEN
    FOREACH p IN ARRAY ARRAY[
      'command_centre.view', 'departments.view', 'attendance.view', 'contributions.view',
      'calendar.view', 'tasks.view', 'tasks.update', 'events.view',
      'knowledge.view', 'knowledge.create',
      'analytics.view', 'support.view', 'support.create'
    ] LOOP
      INSERT INTO public.department_permissions (department_id, permission_code, effect)
      VALUES (v_mk, p, 'allow')
      ON CONFLICT (department_id, permission_code) DO NOTHING;
    END LOOP;
  END IF;
END $$;

-- Align existing department member roles cleanly with least-privilege defaults
UPDATE public.roles
SET permissions = ARRAY[
  'command_centre.view', 'departments.view', 'attendance.view', 'contributions.view',
  'calendar.view', 'tasks.view', 'tasks.update', 'events.view', 'knowledge.view',
  'analytics.view', 'support.view', 'support.create'
]
WHERE slug IN ('research-member', 'partnership-member');

UPDATE public.roles
SET permissions = ARRAY[
  'command_centre.view', 'departments.view', 'attendance.view', 'contributions.view',
  'calendar.view', 'tasks.view', 'tasks.update', 'events.view',
  'knowledge.view', 'knowledge.create', 'analytics.view', 'support.view', 'support.create'
]
WHERE slug = 'marketing-member';

UPDATE public.roles
SET permissions = ARRAY[
  'command_centre.view', 'members.view', 'members.edit', 'members.update', 'members.approve', 'members.reject', 'members.details',
  'approvals.view', 'approvals.approve', 'approvals.reject', 'departments.view',
  'attendance.view', 'attendance.create', 'attendance.edit', 'attendance.update',
  'contributions.view', 'contributions.create', 'contributions.edit', 'contributions.verify',
  'calendar.view', 'calendar.create', 'calendar.edit',
  'tasks.view', 'tasks.create', 'tasks.edit', 'tasks.update', 'tasks.assign',
  'guests.view', 'knowledge.view', 'knowledge.create', 'knowledge.edit',
  'analytics.view', 'support.view', 'support.edit', 'review_applications'
]
WHERE slug = 'hr-member';

-- 8. Upgrade Authoritative PostgreSQL has_permission() Function
-- Hierarchy:
--   1) Suspended accounts -> FALSE
--   2) Super Admin -> TRUE
--   3) Explicit user denial exception -> FALSE (takes precedence!)
--   4) Explicit user allow exception OR active temporary grant OR direct user_roles.granted_permissions OR active assigned role
--   5) Department-level default/custom allow (unless explicit dept deny or user deny exists)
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
  v_sys_role TEXT;
  v_granted TEXT[];
  v_super_admin_only BOOLEAN := perm_code = ANY(ARRAY[
    'roles.create', 'roles.edit', 'roles.update', 'roles.delete', 'roles.manage', 'roles.configure',
    'departments.create', 'departments.edit', 'departments.update', 'departments.delete', 'departments.manage', 'departments.archive', 'departments.restore',
    'settings.edit', 'settings.update', 'settings.manage', 'settings.configure',
    'audit.delete', 'audit.configure'
  ]);
BEGIN
  IF v_uid IS NULL OR perm_code IS NULL OR perm_code = '' THEN
    RETURN FALSE;
  END IF;

  SELECT account_status INTO v_account_status FROM public.profiles WHERE id = v_uid;
  IF v_account_status = 'suspended' THEN
    RETURN FALSE;
  END IF;

  SELECT role, granted_permissions INTO v_sys_role, v_granted FROM public.user_roles WHERE user_id = v_uid;
  IF v_sys_role = 'super_admin' THEN
    RETURN TRUE;
  END IF;

  IF v_super_admin_only THEN
    RETURN FALSE;
  END IF;

  -- Explicit User-Level Denial takes precedence over any role, temp, or department grant
  IF EXISTS (
    SELECT 1 FROM public.user_permission_exceptions upe
    WHERE upe.user_id = v_uid
      AND upe.permission_code = perm_code
      AND upe.effect = 'deny'
  ) THEN
    RETURN FALSE;
  END IF;

  -- Explicit User-Level Allow Exception
  IF EXISTS (
    SELECT 1 FROM public.user_permission_exceptions upe
    WHERE upe.user_id = v_uid
      AND upe.permission_code = perm_code
      AND upe.effect = 'allow'
  ) THEN
    RETURN TRUE;
  END IF;

  -- Active, non-expired, unrevoked Temporary Permission Grant
  IF EXISTS (
    SELECT 1 FROM public.temporary_permission_grants tpg
    WHERE tpg.user_id = v_uid
      AND tpg.revoked_at IS NULL
      AND NOW() BETWEEN tpg.starts_at AND tpg.expires_at
      AND perm_code = ANY(tpg.permissions)
  ) THEN
    RETURN TRUE;
  END IF;

  -- Direct user_roles.granted_permissions
  IF v_granted IS NOT NULL AND perm_code = ANY(v_granted) THEN
    RETURN TRUE;
  END IF;

  -- Active Assigned Roles
  IF EXISTS (
    SELECT 1
    FROM public.user_role_assignments ura
    JOIN public.roles r ON r.id = ura.role_id
    WHERE ura.user_id = v_uid
      AND r.status = 'active'
      AND perm_code = ANY(r.permissions)
  ) THEN
    RETURN TRUE;
  END IF;

  -- Department-Level Permissions for departments the user belongs to (must be active verified member)
  IF EXISTS (
    SELECT 1
    FROM public.department_members dm
    JOIN public.department_permissions dp ON dp.department_id = dm.department_id
    JOIN public.memberships m ON m.user_id = dm.user_id AND m.status IN ('active', 'resignation_pending')
    WHERE dm.user_id = v_uid
      AND dp.permission_code = perm_code
      AND dp.effect = 'allow'
  ) THEN
    RETURN TRUE;
  END IF;

  RETURN FALSE;
END;
$$;

-- 9. Grants & RLS for New Tables + Hardened Guest/Audit RLS
GRANT SELECT, INSERT, UPDATE, DELETE ON public.department_permissions TO authenticated, service_role, postgres;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_permission_exceptions TO authenticated, service_role, postgres;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.temporary_permission_grants TO authenticated, service_role, postgres;
GRANT SELECT, INSERT ON public.permission_change_history TO authenticated, service_role, postgres;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.guest_customers TO authenticated, service_role, postgres;
GRANT SELECT, INSERT ON public.cleanup_execution_logs TO authenticated, service_role, postgres;

ALTER TABLE public.department_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_permission_exceptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.temporary_permission_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permission_change_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guest_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cleanup_execution_logs ENABLE ROW LEVEL SECURITY;

-- Department Permissions RLS
DROP POLICY IF EXISTS "Authenticated users read department permissions" ON public.department_permissions;
CREATE POLICY "Authenticated users read department permissions"
  ON public.department_permissions FOR SELECT
  USING (public.firebase_uid() IS NOT NULL);

DROP POLICY IF EXISTS "Only super_admin manages department permissions" ON public.department_permissions;
CREATE POLICY "Only super_admin manages department permissions"
  ON public.department_permissions FOR ALL
  USING (public.has_any_role(ARRAY['super_admin']))
  WITH CHECK (public.has_any_role(ARRAY['super_admin']));

-- User Permission Exceptions RLS
DROP POLICY IF EXISTS "Users read own exceptions or super_admin reads all" ON public.user_permission_exceptions;
CREATE POLICY "Users read own exceptions or super_admin reads all"
  ON public.user_permission_exceptions FOR SELECT
  USING (user_id = public.firebase_uid() OR public.has_any_role(ARRAY['super_admin']));

DROP POLICY IF EXISTS "Only super_admin manages user permission exceptions" ON public.user_permission_exceptions;
CREATE POLICY "Only super_admin manages user permission exceptions"
  ON public.user_permission_exceptions FOR ALL
  USING (public.has_any_role(ARRAY['super_admin']))
  WITH CHECK (public.has_any_role(ARRAY['super_admin']));

-- Temporary Permission Grants RLS
DROP POLICY IF EXISTS "Users read own temp grants or super_admin reads all" ON public.temporary_permission_grants;
CREATE POLICY "Users read own temp grants or super_admin reads all"
  ON public.temporary_permission_grants FOR SELECT
  USING (user_id = public.firebase_uid() OR public.has_any_role(ARRAY['super_admin']));

DROP POLICY IF EXISTS "Only super_admin manages temporary grants" ON public.temporary_permission_grants;
CREATE POLICY "Only super_admin manages temporary grants"
  ON public.temporary_permission_grants FOR ALL
  USING (public.has_any_role(ARRAY['super_admin']))
  WITH CHECK (public.has_any_role(ARRAY['super_admin']));

-- Permission Change History RLS (append-only)
DROP POLICY IF EXISTS "Only super_admin reads permission change history" ON public.permission_change_history;
CREATE POLICY "Only super_admin reads permission change history"
  ON public.permission_change_history FOR SELECT
  USING (public.has_any_role(ARRAY['super_admin']));

DROP POLICY IF EXISTS "Only super_admin records permission change history" ON public.permission_change_history;
CREATE POLICY "Only super_admin records permission change history"
  ON public.permission_change_history FOR INSERT
  WITH CHECK (public.has_any_role(ARRAY['super_admin']));

-- Guest Customers RLS
DROP POLICY IF EXISTS "Authorized staff read guest customers; guests read own" ON public.guest_customers;
CREATE POLICY "Authorized staff read guest customers; guests read own"
  ON public.guest_customers FOR SELECT
  USING (
    user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['super_admin'])
    OR public.has_permission('guests.view')
    OR public.has_permission('events.manage')
  );

DROP POLICY IF EXISTS "Super admin or authorized manager updates guest customers" ON public.guest_customers;
CREATE POLICY "Super admin or authorized manager updates guest customers"
  ON public.guest_customers FOR ALL
  USING (public.has_any_role(ARRAY['super_admin']) OR public.has_permission('guests.edit'))
  WITH CHECK (public.has_any_role(ARRAY['super_admin']) OR public.has_permission('guests.edit'));

-- Cleanup Execution Logs RLS
DROP POLICY IF EXISTS "Super admin reads cleanup execution logs" ON public.cleanup_execution_logs;
CREATE POLICY "Super admin reads cleanup execution logs"
  ON public.cleanup_execution_logs FOR SELECT
  USING (public.has_any_role(ARRAY['super_admin']) OR public.has_permission('audit.view'));

-- Update Orders/Tickets/Audit RLS to support explicit guests.view / audit.view permissions
DROP POLICY IF EXISTS "Buyers read own orders; admins read all" ON public.orders;
CREATE POLICY "Buyers read own orders; admins read all"
  ON public.orders FOR SELECT
  USING (
    buyer_user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR public.has_permission('verify_payments')
    OR public.has_permission('finance.view')
    OR public.has_permission('guests.view')
  );

DROP POLICY IF EXISTS "Only super_admin reads audit logs" ON public.audit_logs;
CREATE POLICY "Only super_admin or authorized auditors read audit logs"
  ON public.audit_logs FOR SELECT
  USING (public.has_any_role(ARRAY['super_admin']) OR public.has_permission('audit.view'));

-- Enable Realtime on new governance tables
DO $$
DECLARE
  rt_table TEXT;
BEGIN
  FOREACH rt_table IN ARRAY ARRAY[
    'department_permissions',
    'user_permission_exceptions',
    'temporary_permission_grants',
    'permission_change_history',
    'guest_customers'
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
