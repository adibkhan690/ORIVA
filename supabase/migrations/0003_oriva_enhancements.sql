-- ============================================================================
-- ORIVA — Migration 0003: Enhancements
-- - Department lifecycle status, core protection & automatic DB member counting
-- - Custom Organizational Roles & Multi-Role User Assignments
-- - Multi-role Task Assignments (deduplicated) & Task Activity History
-- - Expanded Membership statuses & Super Admin safeguards
-- ============================================================================

-- 1. Expand memberships status check to support inactive & revoked standing
DO $$
BEGIN
  ALTER TABLE public.memberships DROP CONSTRAINT IF EXISTS memberships_status_check;
  ALTER TABLE public.memberships
    ADD CONSTRAINT memberships_status_check
    CHECK (status IN ('active', 'pending_renewal', 'suspended', 'expired', 'inactive', 'revoked'));
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

-- 2. Extend departments with status and core flag
ALTER TABLE public.departments
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active'
  CHECK (status IN ('active', 'inactive', 'archived'));

ALTER TABLE public.departments
  ADD COLUMN IF NOT EXISTS is_core BOOLEAN NOT NULL DEFAULT FALSE;

-- Protect the 4 official founding departments
UPDATE public.departments
SET is_core = TRUE
WHERE slug IN (
  'research-and-development',
  'hr-and-administration',
  'sponsors-and-partnerships',
  'marketing-and-promotion'
);

-- 3. Custom Organizational Roles & Multi-Role Assignments
CREATE TABLE IF NOT EXISTS public.roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  permissions TEXT[] NOT NULL DEFAULT '{}',
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  is_protected BOOLEAN NOT NULL DEFAULT FALSE,
  created_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_roles_status ON public.roles(status);
CREATE INDEX IF NOT EXISTS idx_roles_dept ON public.roles(department_id);

DROP TRIGGER IF EXISTS trg_touch_roles ON public.roles;
CREATE TRIGGER trg_touch_roles
  BEFORE UPDATE ON public.roles
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TABLE IF NOT EXISTS public.user_role_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role_id UUID NOT NULL REFERENCES public.roles(id) ON DELETE CASCADE,
  assigned_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, role_id)
);

CREATE INDEX IF NOT EXISTS idx_user_role_assignments_user ON public.user_role_assignments(user_id);
CREATE INDEX IF NOT EXISTS idx_user_role_assignments_role ON public.user_role_assignments(role_id);

-- 4. Extend Tasks for multi-role, multi-department, start date, instructions & attachments
ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS start_date TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS additional_instructions TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS attachment_paths TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS target_department_ids UUID[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS target_role_ids UUID[] NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS public.task_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  assigned_via_type TEXT NOT NULL DEFAULT 'direct' CHECK (assigned_via_type IN ('direct', 'role', 'department')),
  assigned_via_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(task_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_task_assignments_task ON public.task_assignments(task_id);
CREATE INDEX IF NOT EXISTS idx_task_assignments_user ON public.task_assignments(user_id);

CREATE TABLE IF NOT EXISTS public.task_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
  actor_user_id TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_email TEXT NOT NULL DEFAULT '',
  event_type TEXT NOT NULL,
  previous_value TEXT NOT NULL DEFAULT '',
  new_value TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_task_history_task ON public.task_history(task_id, created_at DESC);

-- 5. Database-driven Automatic Department Member Counting View & Function
-- Counts ONLY verified, active profiles with active memberships (zero duplicates).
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
      AND m.status = 'active'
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

-- 6. Upgrade has_permission() to evaluate system roles + granted_permissions + active custom roles
CREATE OR REPLACE FUNCTION public.has_permission(perm_code TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles ur
    WHERE ur.user_id = public.firebase_uid()
      AND (
        ur.role = 'super_admin'
        OR perm_code = ANY(ur.granted_permissions)
      )
  )
  OR EXISTS (
    SELECT 1
    FROM public.user_role_assignments ura
    JOIN public.roles r ON r.id = ura.role_id
    WHERE ura.user_id = public.firebase_uid()
      AND r.status = 'active'
      AND perm_code = ANY(r.permissions)
  );
$$;

-- 7. Grants & RLS for new tables and view
GRANT SELECT, INSERT, UPDATE, DELETE ON public.roles TO authenticated, service_role, postgres;
GRANT SELECT ON public.roles TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_role_assignments TO authenticated, service_role, postgres;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.task_assignments TO authenticated, service_role, postgres;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.task_history TO authenticated, service_role, postgres;
GRANT SELECT ON public.department_member_stats TO anon, authenticated, service_role, postgres;

ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_role_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_history ENABLE ROW LEVEL SECURITY;

-- ROLES RLS
DROP POLICY IF EXISTS "Authenticated users read roles" ON public.roles;
CREATE POLICY "Authenticated users read roles"
  ON public.roles FOR SELECT
  USING (public.firebase_uid() IS NOT NULL);

DROP POLICY IF EXISTS "Only super_admin manages roles" ON public.roles;
CREATE POLICY "Only super_admin manages roles"
  ON public.roles FOR ALL
  USING (public.has_any_role(ARRAY['super_admin']))
  WITH CHECK (public.has_any_role(ARRAY['super_admin']) AND is_protected = FALSE);

-- USER ROLE ASSIGNMENTS RLS
DROP POLICY IF EXISTS "Users read own role assignments or admins read all" ON public.user_role_assignments;
CREATE POLICY "Users read own role assignments or admins read all"
  ON public.user_role_assignments FOR SELECT
  USING (
    user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR public.has_permission('roles.view')
  );

DROP POLICY IF EXISTS "Only super_admin manages role assignments" ON public.user_role_assignments;
CREATE POLICY "Only super_admin manages role assignments"
  ON public.user_role_assignments FOR ALL
  USING (public.has_any_role(ARRAY['super_admin']))
  WITH CHECK (public.has_any_role(ARRAY['super_admin']));

-- TASK ASSIGNMENTS RLS
DROP POLICY IF EXISTS "Members read task assignments in dept or self" ON public.task_assignments;
CREATE POLICY "Members read task assignments in dept or self"
  ON public.task_assignments FOR SELECT
  USING (
    user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR public.has_permission('tasks.view')
    OR EXISTS (
      SELECT 1 FROM public.tasks t
      JOIN public.department_members dm ON dm.department_id = t.department_id
      WHERE t.id = task_assignments.task_id AND dm.user_id = public.firebase_uid()
    )
  );

DROP POLICY IF EXISTS "Admins and heads manage task assignments" ON public.task_assignments;
CREATE POLICY "Admins and heads manage task assignments"
  ON public.task_assignments FOR ALL
  USING (
    public.has_any_role(ARRAY['administrator', 'super_admin', 'department_head'])
    OR public.has_permission('tasks.create')
    OR public.has_permission('tasks.edit')
  )
  WITH CHECK (
    public.has_any_role(ARRAY['administrator', 'super_admin', 'department_head'])
    OR public.has_permission('tasks.create')
    OR public.has_permission('tasks.edit')
  );

-- TASK HISTORY RLS
DROP POLICY IF EXISTS "Members read task history for accessible tasks" ON public.task_history;
CREATE POLICY "Members read task history for accessible tasks"
  ON public.task_history FOR SELECT
  USING (
    public.has_any_role(ARRAY['administrator', 'super_admin', 'department_head'])
    OR EXISTS (
      SELECT 1 FROM public.task_assignments ta
      WHERE ta.task_id = task_history.task_id AND ta.user_id = public.firebase_uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = task_history.task_id AND t.assigned_to = public.firebase_uid()
    )
  );

DROP POLICY IF EXISTS "Authorized actors insert task history" ON public.task_history;
CREATE POLICY "Authorized actors insert task history"
  ON public.task_history FOR INSERT
  WITH CHECK (public.firebase_uid() IS NOT NULL);

-- Expand tasks RLS to honor multi-recipient task_assignments and granular task permissions
DROP POLICY IF EXISTS "Members read tasks in own department or assigned" ON public.tasks;
CREATE POLICY "Members read tasks in own department or assigned"
  ON public.tasks FOR SELECT
  USING (
    assigned_to = public.firebase_uid()
    OR public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR public.has_permission('tasks.view')
    OR EXISTS (
      SELECT 1 FROM public.task_assignments ta
      WHERE ta.task_id = tasks.id AND ta.user_id = public.firebase_uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.department_members dm
      WHERE dm.department_id = tasks.department_id AND dm.user_id = public.firebase_uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.departments d
      WHERE d.id = tasks.department_id AND d.head_user_id = public.firebase_uid()
    )
  );

DROP POLICY IF EXISTS "Assignees update task status; heads/admins manage tasks" ON public.tasks;
CREATE POLICY "Assignees update task status; heads/admins manage tasks"
  ON public.tasks FOR ALL
  USING (
    assigned_to = public.firebase_uid()
    OR public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR public.has_permission('tasks.edit')
    OR EXISTS (
      SELECT 1 FROM public.task_assignments ta
      WHERE ta.task_id = tasks.id AND ta.user_id = public.firebase_uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.departments d
      WHERE d.id = tasks.department_id AND d.head_user_id = public.firebase_uid()
    )
  )
  WITH CHECK (
    assigned_to = public.firebase_uid()
    OR public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR public.has_permission('tasks.create')
    OR public.has_permission('tasks.edit')
    OR EXISTS (
      SELECT 1 FROM public.departments d
      WHERE d.id = tasks.department_id AND d.head_user_id = public.firebase_uid()
    )
  );

-- 8. Realtime Publication for new tables
DO $$
DECLARE
  rt_table TEXT;
BEGIN
  FOREACH rt_table IN ARRAY ARRAY[
    'departments',
    'department_members',
    'roles',
    'user_role_assignments',
    'task_assignments',
    'task_history'
  ]
  LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', rt_table);
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END LOOP;
END $$;

-- 9. Seed Official Organizational Roles (dynamically linked to departments)
INSERT INTO public.roles (slug, name, description, department_id, status, permissions, is_system, is_protected)
VALUES
  (
    'super-admin',
    'Super Admin',
    'Protected platform steward with unrestricted governance, role matrix, and audit authority.',
    NULL,
    'active',
    ARRAY[
      'command_centre.view', 'members.view', 'members.create', 'members.edit', 'members.delete',
      'departments.view', 'departments.create', 'departments.edit', 'departments.delete',
      'tasks.view', 'tasks.create', 'tasks.edit', 'tasks.delete',
      'events.view', 'events.create', 'events.edit', 'events.delete',
      'finance.view', 'finance.create', 'finance.edit', 'finance.delete',
      'knowledge.view', 'knowledge.create', 'knowledge.edit', 'knowledge.delete',
      'analytics.view', 'support.view', 'support.create', 'support.edit', 'support.delete',
      'roles.view', 'roles.create', 'roles.edit', 'roles.delete',
      'audit.view', 'settings.view', 'settings.edit',
      'review_applications', 'manage_memberships', 'manage_departments', 'manage_events',
      'verify_payments', 'manage_documents', 'manage_support', 'view_analytics'
    ],
    TRUE,
    TRUE
  ),
  (
    'department-head',
    'Department Head',
    'Leads departmental operations, task coordination, roster oversight, and departmental knowledge.',
    NULL,
    'active',
    ARRAY[
      'command_centre.view', 'departments.view', 'tasks.view', 'tasks.create', 'tasks.edit',
      'events.view', 'knowledge.view', 'knowledge.create', 'knowledge.edit',
      'analytics.view', 'support.view', 'support.create',
      'manage_documents', 'view_analytics'
    ],
    TRUE,
    FALSE
  ),
  (
    'research-member',
    'Research Member',
    'Assigned member contributing to Research and Development publications and working groups.',
    (SELECT id FROM public.departments WHERE slug = 'research-and-development' LIMIT 1),
    'active',
    ARRAY['command_centre.view', 'departments.view', 'tasks.view', 'tasks.edit', 'events.view', 'knowledge.view', 'analytics.view', 'support.view', 'support.create'],
    FALSE,
    FALSE
  ),
  (
    'hr-member',
    'HR Member',
    'Supports membership intake, applicant reviews, and organizational compliance in HR & Administration.',
    (SELECT id FROM public.departments WHERE slug = 'hr-and-administration' LIMIT 1),
    'active',
    ARRAY['command_centre.view', 'members.view', 'members.edit', 'departments.view', 'tasks.view', 'tasks.edit', 'knowledge.view', 'support.view', 'support.edit', 'review_applications'],
    FALSE,
    FALSE
  ),
  (
    'marketing-member',
    'Marketing Member',
    'Coordinates outreach campaigns, assemblies promotion, and Knowledge Base editorial assets.',
    (SELECT id FROM public.departments WHERE slug = 'marketing-and-promotion' LIMIT 1),
    'active',
    ARRAY['command_centre.view', 'departments.view', 'tasks.view', 'tasks.edit', 'events.view', 'events.edit', 'knowledge.view', 'knowledge.create', 'support.view'],
    FALSE,
    FALSE
  ),
  (
    'partnership-member',
    'Partnership Member',
    'Manages sponsor relations, partner forums, and institutional collaboration records.',
    (SELECT id FROM public.departments WHERE slug = 'sponsors-and-partnerships' LIMIT 1),
    'active',
    ARRAY['command_centre.view', 'departments.view', 'tasks.view', 'tasks.edit', 'events.view', 'knowledge.view', 'support.view'],
    FALSE,
    FALSE
  ),
  (
    'event-manager',
    'Event Manager',
    'Operates event schedules, ticket categories, attendee rosters, and live QR ticket check-in.',
    NULL,
    'active',
    ARRAY['command_centre.view', 'events.view', 'events.create', 'events.edit', 'tasks.view', 'knowledge.view', 'analytics.view', 'manage_events', 'view_analytics'],
    FALSE,
    FALSE
  ),
  (
    'finance-officer',
    'Finance Officer',
    'Verifies manual payment receipts, audits ticket orders, and monitors revenue accuracy.',
    NULL,
    'active',
    ARRAY['command_centre.view', 'finance.view', 'finance.edit', 'events.view', 'analytics.view', 'verify_payments', 'view_analytics'],
    FALSE,
    FALSE
  )
ON CONFLICT (slug) DO NOTHING;
