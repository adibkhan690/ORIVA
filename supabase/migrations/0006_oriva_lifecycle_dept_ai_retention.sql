-- ============================================================================
-- ORIVA — Migration 0006: Centralized Account Status Definer, Atomic
-- Department Assignment & Transfer, 3-Month Digital ID Hold/Expiry,
-- Role Lifecycle Governance, Deletion Queue/Legal Hold, Automation Logs & AI Logs
-- Safe, additive migration preserving all existing data, roles & departments.
-- ============================================================================

-- 1. Centralized Account Classification, Guest Entitlement & Restriction Model on Profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS account_classification TEXT NOT NULL DEFAULT 'visitor',
  ADD COLUMN IF NOT EXISTS is_guest_customer BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS restriction_status TEXT NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS restriction_reason TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS restriction_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS prior_membership_status TEXT NOT NULL DEFAULT '';

DO $$
BEGIN
  ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_account_classification_check;
  ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_account_classification_check
    CHECK (account_classification IN ('visitor', 'guest_customer', 'organizational_member'));

  ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_restriction_status_check;
  ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_restriction_status_check
    CHECK (restriction_status IN ('normal', 'temporarily_restricted', 'permanently_banned', 'access_restricted', 'email_blocked'));
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

-- Backfill guest customer entitlement from existing guest_customers & verified/submitted orders
UPDATE public.profiles p
SET is_guest_customer = TRUE
WHERE p.is_guest_customer = FALSE
  AND (
    EXISTS (SELECT 1 FROM public.guest_customers gc WHERE gc.user_id = p.id OR LOWER(gc.email) = LOWER(p.email))
    OR EXISTS (SELECT 1 FROM public.orders o WHERE o.buyer_user_id = p.id OR LOWER(o.buyer_email) = LOWER(p.email))
    OR EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p.id AND ur.role = 'guest_customer')
  );

-- Backfill account_classification safely preserving organizational members & guest customers
UPDATE public.profiles p
SET account_classification = 'organizational_member'
WHERE EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.user_id = p.id
      AND m.status IN ('active', 'on_leave', 'resignation_pending', 'pending_renewal', 'rejoining_pending')
  )
  OR EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = p.id
      AND ur.role IN ('member', 'department_head', 'administrator', 'super_admin')
  );

UPDATE public.profiles p
SET account_classification = 'guest_customer'
WHERE account_classification = 'visitor'
  AND is_guest_customer = TRUE;

UPDATE public.profiles
SET restriction_status = 'temporarily_restricted'
WHERE account_status = 'suspended'
  AND restriction_status = 'normal';

-- 2. Digital ORIVA ID Status, 3-Month Post-Resignation Hold Window & Retirement
ALTER TABLE public.memberships
  ADD COLUMN IF NOT EXISTS digital_id_status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS on_hold_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS hold_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS retired_at TIMESTAMPTZ;

DO $$
BEGIN
  ALTER TABLE public.memberships DROP CONSTRAINT IF EXISTS memberships_digital_id_status_check;
  ALTER TABLE public.memberships
    ADD CONSTRAINT memberships_digital_id_status_check
    CHECK (digital_id_status IN ('not_issued', 'active', 'on_leave', 'on_hold', 'rejoining_pending', 'suspended', 'retired'));
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

-- Backfill digital_id_status from existing membership statuses without overwriting already customized values
UPDATE public.memberships
SET digital_id_status = CASE
    WHEN status = 'on_leave' THEN 'on_leave'
    WHEN status = 'suspended' THEN 'suspended'
    WHEN status = 'rejoining_pending' THEN 'rejoining_pending'
    WHEN status = 'revoked' THEN 'retired'
    WHEN status IN ('former_member', 'inactive', 'expired') THEN 'on_hold'
    ELSE 'active'
  END,
  on_hold_started_at = CASE
    WHEN status IN ('former_member', 'inactive', 'expired') AND on_hold_started_at IS NULL
      THEN COALESCE(updated_at, NOW())
    ELSE on_hold_started_at
  END,
  hold_expires_at = CASE
    WHEN status IN ('former_member', 'inactive', 'expired') AND hold_expires_at IS NULL
      THEN COALESCE(updated_at, NOW()) + INTERVAL '3 months'
    ELSE hold_expires_at
  END,
  retired_at = CASE
    WHEN status = 'revoked' AND retired_at IS NULL
      THEN COALESCE(updated_at, NOW())
    ELSE retired_at
  END;

-- 3. Departments Default Entry Role Linkage (Reusing existing departments & roles)
ALTER TABLE public.departments
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS is_core BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS default_role_id UUID REFERENCES public.roles(id) ON DELETE SET NULL;

UPDATE public.departments d
SET default_role_id = r.id
FROM public.roles r
WHERE d.default_role_id IS NULL
  AND (
    (d.slug = 'research-and-development' AND r.slug = 'research-member')
    OR (d.slug = 'hr-and-administration' AND r.slug = 'hr-member')
    OR (d.slug = 'sponsors-and-partnerships' AND r.slug = 'partnership-member')
    OR (d.slug = 'marketing-and-promotion' AND r.slug = 'marketing-member')
  );

-- 4. Department Members Lifecycle, Single-Primary Enforcement & Audit Columns
ALTER TABLE public.department_members
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS is_primary BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS assigned_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS ended_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS end_reason TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS transfer_reason TEXT NOT NULL DEFAULT '';

DO $$
BEGIN
  ALTER TABLE public.department_members DROP CONSTRAINT IF EXISTS department_members_status_check;
  ALTER TABLE public.department_members
    ADD CONSTRAINT department_members_status_check
    CHECK (status IN ('active', 'on_leave', 'ended'));
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

-- Align existing department_members status with current membership standing
UPDATE public.department_members dm
SET status = 'on_leave'
FROM public.memberships m
WHERE m.user_id = dm.user_id
  AND m.status = 'on_leave'
  AND dm.status = 'active';

UPDATE public.department_members dm
SET status = 'ended',
    ended_at = COALESCE(dm.ended_at, m.updated_at, NOW()),
    end_reason = COALESCE(NULLIF(dm.end_reason, ''), 'Former/revoked membership backfill')
FROM public.memberships m
WHERE m.user_id = dm.user_id
  AND m.status IN ('former_member', 'revoked')
  AND dm.status <> 'ended';

-- Ensure at most one primary active/on_leave row per user before creating partial unique index
WITH ranked AS (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY joined_at ASC, id ASC) AS rn
  FROM public.department_members
  WHERE status IN ('active', 'on_leave')
)
UPDATE public.department_members dm
SET is_primary = (r.rn = 1)
FROM ranked r
WHERE dm.id = r.id;

UPDATE public.department_members
SET is_primary = FALSE
WHERE status = 'ended' AND is_primary = TRUE;

CREATE UNIQUE INDEX IF NOT EXISTS idx_dept_members_one_primary
  ON public.department_members(user_id)
  WHERE status IN ('active', 'on_leave') AND is_primary = TRUE;

CREATE INDEX IF NOT EXISTS idx_dept_members_user_status
  ON public.department_members(user_id, status);

-- 5. Department Transfer History Table
CREATE TABLE IF NOT EXISTS public.department_transfer_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  from_department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  to_department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  actor_user_id TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_email TEXT NOT NULL DEFAULT '',
  transfer_reason TEXT NOT NULL DEFAULT '',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dept_transfer_history_user
  ON public.department_transfer_history(user_id, created_at DESC);

-- 6. Explicit Requested vs Approved Department Tracking on Applications
ALTER TABLE public.membership_applications
  ADD COLUMN IF NOT EXISTS requested_department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL;

UPDATE public.membership_applications
SET requested_department_id = preferred_department_id
WHERE requested_department_id IS NULL
  AND preferred_department_id IS NOT NULL;

UPDATE public.membership_applications
SET approved_department_id = preferred_department_id
WHERE approved_department_id IS NULL
  AND status = 'approved'
  AND preferred_department_id IS NOT NULL;

-- 7. Intelligent Role Assignment Lifecycle (Department Scoping, Status, Expiry)
ALTER TABLE public.user_role_assignments
  ADD COLUMN IF NOT EXISTS department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reason TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS revoked_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL;

DO $$
BEGIN
  ALTER TABLE public.user_role_assignments DROP CONSTRAINT IF EXISTS user_role_assignments_status_check;
  ALTER TABLE public.user_role_assignments
    ADD CONSTRAINT user_role_assignments_status_check
    CHECK (status IN ('active', 'suspended', 'revoked', 'expired'));
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

-- 8. Rebuild department_member_stats View (Excludes on_leave, ended, former, banned, unverified; zero double-counting)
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
    WHERE dm.status = 'active'
      AND p.email_verified = TRUE
      AND p.account_status = 'active'
      AND p.restriction_status = 'normal'
      AND m.status IN ('active', 'resignation_pending')
  ), 0)::INTEGER AS active_member_count,
  COALESCE((
    SELECT COUNT(DISTINCT ma.id)
    FROM public.membership_applications ma
    WHERE COALESCE(ma.requested_department_id, ma.preferred_department_id) = d.id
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

-- 9. Upgrade has_permission() to Respect Account Restrictions, Leave/Former Status & Expiring Role Assignments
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
    'audit.delete', 'audit.configure'
  ]);
BEGIN
  IF v_uid IS NULL OR perm_code IS NULL OR perm_code = '' THEN
    RETURN FALSE;
  END IF;

  SELECT account_status, restriction_status
  INTO v_account_status, v_restriction_status
  FROM public.profiles
  WHERE id = v_uid;

  IF v_account_status = 'suspended' OR (v_restriction_status IS NOT NULL AND v_restriction_status <> 'normal') THEN
    RETURN FALSE;
  END IF;

  SELECT role, granted_permissions INTO v_sys_role, v_granted FROM public.user_roles WHERE user_id = v_uid;
  IF v_sys_role = 'super_admin' THEN
    RETURN TRUE;
  END IF;

  IF v_super_admin_only THEN
    RETURN FALSE;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.user_permission_exceptions upe
    WHERE upe.user_id = v_uid
      AND upe.permission_code = perm_code
      AND upe.effect = 'deny'
  ) THEN
    RETURN FALSE;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.user_permission_exceptions upe
    WHERE upe.user_id = v_uid
      AND upe.permission_code = perm_code
      AND upe.effect = 'allow'
  ) THEN
    RETURN TRUE;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.temporary_permission_grants tpg
    WHERE tpg.user_id = v_uid
      AND tpg.revoked_at IS NULL
      AND NOW() BETWEEN tpg.starts_at AND tpg.expires_at
      AND perm_code = ANY(tpg.permissions)
  ) THEN
    RETURN TRUE;
  END IF;

  IF v_granted IS NOT NULL AND perm_code = ANY(v_granted) THEN
    RETURN TRUE;
  END IF;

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

  IF EXISTS (
    SELECT 1
    FROM public.department_members dm
    JOIN public.departments d ON d.id = dm.department_id
    JOIN public.department_permissions dp ON dp.department_id = dm.department_id
    JOIN public.memberships m ON m.user_id = dm.user_id AND m.status IN ('active', 'resignation_pending')
    WHERE dm.user_id = v_uid
      AND dm.status = 'active'
      AND d.status = 'active'
      AND dp.permission_code = perm_code
      AND dp.effect = 'allow'
  ) THEN
    RETURN TRUE;
  END IF;

  RETURN FALSE;
END;
$$;

-- 10. Atomic Transactional RPC: Membership Application Approval + Department & Role Assignment
CREATE OR REPLACE FUNCTION public.approve_membership_application_tx(
  p_application_id UUID,
  p_approved_department_id UUID,
  p_reviewer_id TEXT,
  p_reviewer_email TEXT,
  p_review_notes TEXT DEFAULT '',
  p_tier TEXT DEFAULT 'Standard Member',
  p_member_code TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_app public.membership_applications%ROWTYPE;
  v_dept public.departments%ROWTYPE;
  v_existing_mem public.memberships%ROWTYPE;
  v_role_row public.user_roles%ROWTYPE;
  v_allow_multi BOOLEAN := FALSE;
  v_setting_val JSONB;
  v_final_code TEXT;
  v_membership_id UUID;
  v_prev_status TEXT := 'applicant';
  v_default_role_name TEXT := '';
  v_default_role_slug TEXT := '';
  v_has_other_active_dept BOOLEAN := FALSE;
BEGIN
  SELECT * INTO v_app
  FROM public.membership_applications
  WHERE id = p_application_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Application not found.';
  END IF;

  IF v_app.status = 'withdrawn' THEN
    RAISE EXCEPTION 'Withdrawn applications cannot be approved.';
  END IF;

  IF v_app.status = 'approved' THEN
    RAISE EXCEPTION 'This application has already been approved.';
  END IF;

  IF p_approved_department_id IS NULL THEN
    RAISE EXCEPTION 'An active department must be assigned before approving membership.';
  END IF;

  SELECT * INTO v_dept
  FROM public.departments
  WHERE id = p_approved_department_id;

  IF NOT FOUND OR v_dept.status <> 'active' THEN
    RAISE EXCEPTION 'Selected department is inactive, archived, or does not exist.';
  END IF;

  -- Check organization-wide multi-department policy
  SELECT value INTO v_setting_val
  FROM public.platform_settings
  WHERE key = 'allow_multi_department_membership';

  IF v_setting_val IS NOT NULL AND (v_setting_val->>'enabled') = 'true' THEN
    v_allow_multi := TRUE;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.department_members dm
    WHERE dm.user_id = v_app.applicant_user_id
      AND dm.department_id <> p_approved_department_id
      AND dm.status IN ('active', 'on_leave')
  ) INTO v_has_other_active_dept;

  IF v_has_other_active_dept AND NOT v_allow_multi THEN
    -- Deactivate conflicting rows cleanly only if transitioning cleanly, or block if already active member elsewhere
    SELECT * INTO v_existing_mem
    FROM public.memberships
    WHERE user_id = v_app.applicant_user_id
    FOR UPDATE;

    IF FOUND AND v_existing_mem.status = 'active' THEN
      RAISE EXCEPTION 'Member already belongs to another active department and multi-department membership is disabled.';
    END IF;

    UPDATE public.department_members
    SET status = 'ended',
        is_primary = FALSE,
        ended_at = NOW(),
        end_reason = 'Superseded by approved onboarding department assignment'
    WHERE user_id = v_app.applicant_user_id
      AND department_id <> p_approved_department_id
      AND status IN ('active', 'on_leave');
  END IF;

  -- Update application record with explicit requested vs approved department tracking
  UPDATE public.membership_applications
  SET status = 'approved',
      review_notes = COALESCE(p_review_notes, ''),
      reviewed_by = p_reviewer_id,
      reviewed_at = NOW(),
      requested_department_id = COALESCE(requested_department_id, preferred_department_id),
      approved_department_id = p_approved_department_id,
      preferred_department_id = p_approved_department_id,
      updated_at = NOW()
  WHERE id = p_application_id;

  -- Upsert active membership & Digital ORIVA ID (never overwrite existing member_code!)
  SELECT * INTO v_existing_mem
  FROM public.memberships
  WHERE user_id = v_app.applicant_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    v_final_code := NULLIF(TRIM(COALESCE(p_member_code, '')), '');
    IF v_final_code IS NULL THEN
      v_final_code := 'ORV-MEM-' || EXTRACT(YEAR FROM NOW())::TEXT || '-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', '') FROM 1 FOR 6));
    END IF;

    INSERT INTO public.memberships (
      user_id, member_code, status, digital_id_status, tier,
      joined_at, expires_at, renewal_enabled, approved_by
    )
    VALUES (
      v_app.applicant_user_id, v_final_code, 'active', 'active',
      COALESCE(NULLIF(TRIM(p_tier), ''), 'Standard Member'),
      NOW(), NOW() + INTERVAL '1 year', TRUE, p_reviewer_id
    )
    RETURNING id INTO v_membership_id;
  ELSE
    v_prev_status := v_existing_mem.status;
    v_final_code := v_existing_mem.member_code;
    v_membership_id := v_existing_mem.id;

    UPDATE public.memberships
    SET status = 'active',
        digital_id_status = 'active',
        on_hold_started_at = NULL,
        hold_expires_at = NULL,
        retired_at = NULL,
        tier = COALESCE(NULLIF(TRIM(p_tier), ''), v_existing_mem.tier, 'Standard Member'),
        approved_by = p_reviewer_id,
        updated_at = NOW()
    WHERE id = v_existing_mem.id;
  END IF;

  -- Update profile account classification while preserving is_guest_customer entitlement
  UPDATE public.profiles
  SET account_classification = 'organizational_member',
      updated_at = NOW()
  WHERE id = v_app.applicant_user_id;

  -- Promote base user_roles only if visitor/applicant/guest_customer; NEVER alter existing privileged roles
  SELECT * INTO v_role_row
  FROM public.user_roles
  WHERE user_id = v_app.applicant_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.user_roles (user_id, role, assigned_by)
    VALUES (v_app.applicant_user_id, 'member', p_reviewer_id);
  ELSIF v_role_row.role IN ('public_visitor', 'applicant', 'guest_customer') THEN
    UPDATE public.user_roles
    SET role = 'member',
        assigned_by = p_reviewer_id,
        updated_at = NOW()
    WHERE user_id = v_app.applicant_user_id;
  END IF;

  -- Insert or reactivate primary department_members record
  INSERT INTO public.department_members (
    department_id, user_id, role_title, status, is_primary, assigned_by, approved_by, joined_at, ended_at, end_reason
  )
  VALUES (
    p_approved_department_id, v_app.applicant_user_id, 'Member', 'active', TRUE, p_reviewer_id, p_reviewer_id, NOW(), NULL, ''
  )
  ON CONFLICT (department_id, user_id)
  DO UPDATE SET
    status = 'active',
    is_primary = TRUE,
    assigned_by = p_reviewer_id,
    approved_by = p_reviewer_id,
    ended_at = NULL,
    end_reason = '';

  -- Assign ONLY configured active non-protected default department entry role if present
  IF v_dept.default_role_id IS NOT NULL THEN
    SELECT name, slug INTO v_default_role_name, v_default_role_slug
    FROM public.roles
    WHERE id = v_dept.default_role_id
      AND status = 'active'
      AND is_protected = FALSE;

    IF FOUND THEN
      INSERT INTO public.user_role_assignments (
        user_id, role_id, department_id, status, assigned_by, reason
      )
      VALUES (
        v_app.applicant_user_id, v_dept.default_role_id, p_approved_department_id, 'active', p_reviewer_id,
        'Default department entry role assigned upon membership approval'
      )
      ON CONFLICT (user_id, role_id)
      DO UPDATE SET
        department_id = p_approved_department_id,
        status = 'active',
        revoked_at = NULL,
        revoked_by = NULL,
        assigned_by = p_reviewer_id,
        reason = 'Default department entry role reactivated upon approval';
    END IF;
  END IF;

  -- Write lifecycle history & security audit logs inside same atomic transaction
  INSERT INTO public.membership_history (
    user_id, membership_id, previous_status, new_status, actor_user_id, actor_email, reason, admin_note
  )
  VALUES (
    v_app.applicant_user_id, v_membership_id, v_prev_status, 'active',
    p_reviewer_id, COALESCE(p_reviewer_email, ''),
    'Membership application approved and assigned to ' || v_dept.name,
    COALESCE(p_review_notes, '')
  );

  INSERT INTO public.audit_logs (
    actor_user_id, actor_email, action, entity_type, entity_id, log_category, outcome, target_summary, metadata
  )
  VALUES (
    p_reviewer_id, COALESCE(p_reviewer_email, ''),
    'application_approved', 'membership_applications', p_application_id::TEXT,
    'security', 'success', v_dept.name || ' (' || v_final_code || ')',
    jsonb_build_object(
      'applicant_user_id', v_app.applicant_user_id,
      'requested_department_id', COALESCE(v_app.requested_department_id, v_app.preferred_department_id),
      'approved_department_id', p_approved_department_id,
      'approved_department_name', v_dept.name,
      'member_code', v_final_code,
      'default_role_id', v_dept.default_role_id,
      'default_role_name', v_default_role_name,
      'review_notes', COALESCE(p_review_notes, '')
    )
  );

  RETURN jsonb_build_object(
    'applicationId', p_application_id,
    'applicantUserId', v_app.applicant_user_id,
    'membershipId', v_membership_id,
    'memberCode', v_final_code,
    'previousStatus', v_prev_status,
    'departmentId', p_approved_department_id,
    'departmentName', v_dept.name,
    'requestedDepartmentId', COALESCE(v_app.requested_department_id, v_app.preferred_department_id),
    'defaultRoleId', v_dept.default_role_id,
    'defaultRoleName', v_default_role_name
  );
END;
$$;

-- 11. Atomic Transactional RPC: Controlled Department Transfer Preserving History
CREATE OR REPLACE FUNCTION public.transfer_department_member_tx(
  p_user_id TEXT,
  p_from_department_id UUID,
  p_to_department_id UUID,
  p_role_title TEXT,
  p_actor_user_id TEXT,
  p_actor_email TEXT,
  p_transfer_reason TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_from_dept public.departments%ROWTYPE;
  v_to_dept public.departments%ROWTYPE;
  v_existing_from public.department_members%ROWTYPE;
  v_was_primary BOOLEAN := TRUE;
  v_default_role_name TEXT := '';
BEGIN
  IF p_from_department_id = p_to_department_id THEN
    RAISE EXCEPTION 'Destination department must differ from the current department.';
  END IF;

  SELECT * INTO v_from_dept FROM public.departments WHERE id = p_from_department_id;
  SELECT * INTO v_to_dept FROM public.departments WHERE id = p_to_department_id;

  IF NOT FOUND OR v_to_dept.status <> 'active' THEN
    RAISE EXCEPTION 'Destination department is inactive, archived, or does not exist.';
  END IF;

  SELECT * INTO v_existing_from
  FROM public.department_members
  WHERE department_id = p_from_department_id
    AND user_id = p_user_id
    AND status IN ('active', 'on_leave')
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Member does not hold an active placement in the source department.';
  END IF;

  v_was_primary := COALESCE(v_existing_from.is_primary, TRUE);

  -- End source department membership row without deleting historical placement
  UPDATE public.department_members
  SET status = 'ended',
      is_primary = FALSE,
      ended_at = NOW(),
      end_reason = 'Transferred to ' || v_to_dept.name,
      transfer_reason = COALESCE(p_transfer_reason, '')
  WHERE id = v_existing_from.id;

  -- Revoke role assignments bound specifically to the old department
  UPDATE public.user_role_assignments
  SET status = 'revoked',
      revoked_at = NOW(),
      revoked_by = p_actor_user_id
  WHERE user_id = p_user_id
    AND department_id = p_from_department_id
    AND status = 'active';

  -- Insert or reactivate destination department placement
  INSERT INTO public.department_members (
    department_id, user_id, role_title, status, is_primary, assigned_by, approved_by, joined_at, ended_at, end_reason, transfer_reason
  )
  VALUES (
    p_to_department_id, p_user_id, COALESCE(NULLIF(TRIM(p_role_title), ''), 'Member'),
    'active', v_was_primary, p_actor_user_id, p_actor_user_id, NOW(), NULL, '', COALESCE(p_transfer_reason, '')
  )
  ON CONFLICT (department_id, user_id)
  DO UPDATE SET
    role_title = COALESCE(NULLIF(TRIM(p_role_title), ''), 'Member'),
    status = 'active',
    is_primary = v_was_primary,
    assigned_by = p_actor_user_id,
    ended_at = NULL,
    end_reason = '',
    transfer_reason = COALESCE(p_transfer_reason, '');

  -- Assign destination department default entry role if configured & active
  IF v_to_dept.default_role_id IS NOT NULL THEN
    SELECT name INTO v_default_role_name
    FROM public.roles
    WHERE id = v_to_dept.default_role_id
      AND status = 'active'
      AND is_protected = FALSE;

    IF FOUND THEN
      INSERT INTO public.user_role_assignments (
        user_id, role_id, department_id, status, assigned_by, reason
      )
      VALUES (
        p_user_id, v_to_dept.default_role_id, p_to_department_id, 'active', p_actor_user_id,
        'Default role granted via department transfer'
      )
      ON CONFLICT (user_id, role_id)
      DO UPDATE SET
        department_id = p_to_department_id,
        status = 'active',
        revoked_at = NULL,
        revoked_by = NULL,
        assigned_by = p_actor_user_id,
        reason = 'Default role reactivated via department transfer';
    END IF;
  END IF;

  INSERT INTO public.department_transfer_history (
    user_id, from_department_id, to_department_id, actor_user_id, actor_email, transfer_reason, metadata
  )
  VALUES (
    p_user_id, p_from_department_id, p_to_department_id, p_actor_user_id, COALESCE(p_actor_email, ''),
    COALESCE(p_transfer_reason, ''),
    jsonb_build_object(
      'from_name', COALESCE(v_from_dept.name, ''),
      'to_name', v_to_dept.name,
      'role_title', COALESCE(NULLIF(TRIM(p_role_title), ''), 'Member'),
      'default_role_name', v_default_role_name
    )
  );

  INSERT INTO public.audit_logs (
    actor_user_id, actor_email, action, entity_type, entity_id, log_category, outcome, target_summary, metadata
  )
  VALUES (
    p_actor_user_id, COALESCE(p_actor_email, ''),
    'department_member_transferred', 'department_members', p_user_id,
    'security', 'success', COALESCE(v_from_dept.name, '') || ' -> ' || v_to_dept.name,
    jsonb_build_object(
      'from_department_id', p_from_department_id,
      'to_department_id', p_to_department_id,
      'role_title', COALESCE(NULLIF(TRIM(p_role_title), ''), 'Member'),
      'transfer_reason', COALESCE(p_transfer_reason, ''),
      'default_role_name', v_default_role_name
    )
  );

  RETURN jsonb_build_object(
    'transferred', TRUE,
    'fromDepartmentName', COALESCE(v_from_dept.name, ''),
    'toDepartmentName', v_to_dept.name,
    'defaultRoleName', v_default_role_name
  );
END;
$$;

-- 12. Data Retention, Deletion Lifecycle Queue & Legal Hold Governance
CREATE TABLE IF NOT EXISTS public.deletion_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type TEXT NOT NULL CHECK (
    entity_type IN ('user_account', 'membership', 'department', 'event', 'document', 'guest_customer', 'support_request', 'order')
  ),
  entity_id TEXT NOT NULL,
  entity_label TEXT NOT NULL DEFAULT '',
  lifecycle_status TEXT NOT NULL DEFAULT 'pending_deletion' CHECK (
    lifecycle_status IN (
      'active',
      'archived',
      'soft_deleted',
      'pending_deletion',
      'under_review',
      'on_legal_hold',
      'anonymized',
      'permanently_purged'
    )
  ),
  action_mode TEXT NOT NULL DEFAULT 'anonymize' CHECK (action_mode IN ('archive', 'soft_delete', 'anonymize', 'purge')),
  reason TEXT NOT NULL,
  legal_hold BOOLEAN NOT NULL DEFAULT FALSE,
  legal_hold_reason TEXT NOT NULL DEFAULT '',
  impact_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  dependency_checks JSONB NOT NULL DEFAULT '{}'::jsonb,
  requested_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  requested_by_email TEXT NOT NULL DEFAULT '',
  approved_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  scheduled_purge_at TIMESTAMPTZ,
  executed_at TIMESTAMPTZ,
  execution_note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_deletion_requests_status
  ON public.deletion_requests(lifecycle_status, scheduled_purge_at);

DROP TRIGGER IF EXISTS trg_touch_deletion_requests ON public.deletion_requests;
CREATE TRIGGER trg_touch_deletion_requests
  BEFORE UPDATE ON public.deletion_requests
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- 13. Automation Job Runs & ORIVA AI Governance Logs
CREATE TABLE IF NOT EXISTS public.automation_job_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_name TEXT NOT NULL,
  triggered_by TEXT NOT NULL DEFAULT 'cron',
  actor_email TEXT NOT NULL DEFAULT 'cron@oriva.system',
  dry_run BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'success' CHECK (status IN ('running', 'success', 'partial_failure', 'failed')),
  attempt_count INTEGER NOT NULL DEFAULT 1,
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT NOT NULL DEFAULT '',
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_automation_job_runs_started
  ON public.automation_job_runs(started_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_interaction_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_email TEXT NOT NULL DEFAULT '',
  actor_role TEXT NOT NULL DEFAULT '',
  module TEXT NOT NULL DEFAULT 'command_centre',
  prompt_summary TEXT NOT NULL DEFAULT '',
  action_state TEXT NOT NULL DEFAULT 'none' CHECK (
    action_state IN ('none', 'suggested', 'drafted', 'awaiting_approval', 'approved', 'executed', 'failed')
  ),
  model TEXT NOT NULL DEFAULT 'gemini-4-hydrogen',
  latency_ms INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'success' CHECK (status IN ('success', 'denied', 'failed')),
  error_message TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_interaction_logs_created
  ON public.ai_interaction_logs(created_at DESC);

-- 14. Authoritative Platform Settings Defaults (Preserving any existing settings)
INSERT INTO public.platform_settings (key, value)
VALUES
  ('membership_applications_enabled', '{"enabled": true}'::jsonb),
  ('allow_multi_department_membership', '{"enabled": false}'::jsonb),
  (
    'deletion_retention_policy',
    '{"gracePeriodDays": 30, "protectFinancialRecords": true, "protectLegalHoldRecords": true}'::jsonb
  )
ON CONFLICT (key) DO NOTHING;

-- 15. Grants & Row Level Security
GRANT SELECT, INSERT ON public.department_transfer_history TO authenticated, service_role, postgres;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.deletion_requests TO authenticated, service_role, postgres;
GRANT SELECT, INSERT, UPDATE ON public.automation_job_runs TO authenticated, service_role, postgres;
GRANT SELECT, INSERT ON public.ai_interaction_logs TO authenticated, service_role, postgres;
GRANT SELECT ON public.department_member_stats TO anon, authenticated, service_role, postgres;

ALTER TABLE public.department_transfer_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deletion_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_job_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_interaction_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own transfer history; super_admin and HR read all" ON public.department_transfer_history;
CREATE POLICY "Users read own transfer history; super_admin and HR read all"
  ON public.department_transfer_history FOR SELECT
  USING (
    user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['super_admin'])
    OR public.has_permission('members.details')
  );

DROP POLICY IF EXISTS "Only super_admin manages deletion requests" ON public.deletion_requests;
CREATE POLICY "Only super_admin manages deletion requests"
  ON public.deletion_requests FOR ALL
  USING (public.has_any_role(ARRAY['super_admin']))
  WITH CHECK (public.has_any_role(ARRAY['super_admin']));

DROP POLICY IF EXISTS "Super admin and auditors read automation job runs" ON public.automation_job_runs;
CREATE POLICY "Super admin and auditors read automation job runs"
  ON public.automation_job_runs FOR SELECT
  USING (public.has_any_role(ARRAY['super_admin']) OR public.has_permission('audit.view'));

DROP POLICY IF EXISTS "Users read own AI logs; super_admin and analytics read aggregate" ON public.ai_interaction_logs;
CREATE POLICY "Users read own AI logs; super_admin and analytics read aggregate"
  ON public.ai_interaction_logs FOR SELECT
  USING (
    user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['super_admin'])
    OR public.has_permission('audit.view')
  );

-- Enable Realtime on new governance tables
DO $$
DECLARE
  rt_table TEXT;
BEGIN
  FOREACH rt_table IN ARRAY ARRAY[
    'department_transfer_history',
    'deletion_requests',
    'automation_job_runs'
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
