-- ============================================================================
-- ORIVA — Role Grants, Row Level Security Policies, Storage Buckets, Realtime & Official Seed
-- ============================================================================

-- Grant schema, table, sequence, and routine privileges to Supabase API roles
-- (RLS policies below still enforce row-level security for anon & authenticated)
GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO postgres, service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO postgres, service_role;
GRANT ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public TO postgres, service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO postgres, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres, service_role;

-- Enable RLS across all tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.department_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.membership_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ticket_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_checkins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- RLS POLICIES (Firebase JWT sub validated via public.firebase_uid())
-- ----------------------------------------------------------------------------

-- PROFILES
DROP POLICY IF EXISTS "Users read own profile or admins read all" ON public.profiles;
CREATE POLICY "Users read own profile or admins read all"
  ON public.profiles FOR SELECT
  USING (
    id = public.firebase_uid()
    OR public.has_any_role(ARRAY['member', 'department_head', 'administrator', 'super_admin'])
  );

DROP POLICY IF EXISTS "Users update own profile" ON public.profiles;
CREATE POLICY "Users update own profile"
  ON public.profiles FOR UPDATE
  USING (id = public.firebase_uid())
  WITH CHECK (id = public.firebase_uid());

-- PERMISSIONS & USER ROLES
DROP POLICY IF EXISTS "Authenticated read permissions" ON public.permissions;
CREATE POLICY "Authenticated read permissions"
  ON public.permissions FOR SELECT
  USING (public.firebase_uid() IS NOT NULL);

DROP POLICY IF EXISTS "Users read own role or super_admin reads all" ON public.user_roles;
CREATE POLICY "Users read own role or super_admin reads all"
  ON public.user_roles FOR SELECT
  USING (
    user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['administrator', 'super_admin'])
  );

DROP POLICY IF EXISTS "Only super_admin manages user roles" ON public.user_roles;
CREATE POLICY "Only super_admin manages user roles"
  ON public.user_roles FOR ALL
  USING (public.has_any_role(ARRAY['super_admin']))
  WITH CHECK (public.has_any_role(ARRAY['super_admin']));

-- DEPARTMENTS & MEMBERS
DROP POLICY IF EXISTS "Public read departments" ON public.departments;
CREATE POLICY "Public read departments"
  ON public.departments FOR SELECT
  USING (TRUE);

DROP POLICY IF EXISTS "Super admin manages departments" ON public.departments;
CREATE POLICY "Super admin manages departments"
  ON public.departments FOR ALL
  USING (public.has_any_role(ARRAY['super_admin']))
  WITH CHECK (public.has_any_role(ARRAY['super_admin']));

DROP POLICY IF EXISTS "Members read department rosters" ON public.department_members;
CREATE POLICY "Members read department rosters"
  ON public.department_members FOR SELECT
  USING (
    user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['member', 'department_head', 'administrator', 'super_admin'])
  );

DROP POLICY IF EXISTS "Super admin or department head manages department members" ON public.department_members;
CREATE POLICY "Super admin or department head manages department members"
  ON public.department_members FOR ALL
  USING (
    public.has_any_role(ARRAY['super_admin'])
    OR EXISTS (
      SELECT 1 FROM public.departments d
      WHERE d.id = department_members.department_id
        AND d.head_user_id = public.firebase_uid()
    )
  )
  WITH CHECK (
    public.has_any_role(ARRAY['super_admin'])
    OR EXISTS (
      SELECT 1 FROM public.departments d
      WHERE d.id = department_members.department_id
        AND d.head_user_id = public.firebase_uid()
    )
  );

-- MEMBERSHIP APPLICATIONS
DROP POLICY IF EXISTS "Applicants read own applications; admins read all" ON public.membership_applications;
CREATE POLICY "Applicants read own applications; admins read all"
  ON public.membership_applications FOR SELECT
  USING (
    applicant_user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR public.has_permission('review_applications')
  );

DROP POLICY IF EXISTS "Applicants insert own application" ON public.membership_applications;
CREATE POLICY "Applicants insert own application"
  ON public.membership_applications FOR INSERT
  WITH CHECK (applicant_user_id = public.firebase_uid());

DROP POLICY IF EXISTS "Applicants update own draft/submitted or admins review" ON public.membership_applications;
CREATE POLICY "Applicants update own draft/submitted or admins review"
  ON public.membership_applications FOR UPDATE
  USING (
    (applicant_user_id = public.firebase_uid() AND status IN ('draft', 'submitted'))
    OR public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR public.has_permission('review_applications')
  );

-- MEMBERSHIPS
DROP POLICY IF EXISTS "Members read own or directory; admins manage" ON public.memberships;
CREATE POLICY "Members read own or directory; admins manage"
  ON public.memberships FOR SELECT
  USING (
    user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['member', 'department_head', 'administrator', 'super_admin'])
  );

DROP POLICY IF EXISTS "Admins manage memberships" ON public.memberships;
CREATE POLICY "Admins manage memberships"
  ON public.memberships FOR ALL
  USING (public.has_any_role(ARRAY['administrator', 'super_admin']))
  WITH CHECK (public.has_any_role(ARRAY['administrator', 'super_admin']));

-- EVENTS & TICKET TYPES
DROP POLICY IF EXISTS "Public read event categories" ON public.event_categories;
CREATE POLICY "Public read event categories"
  ON public.event_categories FOR SELECT
  USING (TRUE);

DROP POLICY IF EXISTS "Public read published events; admins read all" ON public.events;
CREATE POLICY "Public read published events; admins read all"
  ON public.events FOR SELECT
  USING (
    is_published = TRUE
    OR public.has_any_role(ARRAY['administrator', 'super_admin', 'department_head'])
    OR public.has_permission('manage_events')
  );

DROP POLICY IF EXISTS "Admins manage events" ON public.events;
CREATE POLICY "Admins manage events"
  ON public.events FOR ALL
  USING (
    public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR public.has_permission('manage_events')
  )
  WITH CHECK (
    public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR public.has_permission('manage_events')
  );

DROP POLICY IF EXISTS "Public read ticket types for published events" ON public.ticket_types;
CREATE POLICY "Public read ticket types for published events"
  ON public.ticket_types FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.id = ticket_types.event_id
        AND (e.is_published = TRUE OR public.has_any_role(ARRAY['administrator', 'super_admin']))
    )
  );

DROP POLICY IF EXISTS "Admins manage ticket types" ON public.ticket_types;
CREATE POLICY "Admins manage ticket types"
  ON public.ticket_types FOR ALL
  USING (
    public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR public.has_permission('manage_events')
  )
  WITH CHECK (
    public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR public.has_permission('manage_events')
  );

-- ORDERS, PAYMENTS, TICKETS, CHECKINS
DROP POLICY IF EXISTS "Buyers read own orders; admins read all" ON public.orders;
CREATE POLICY "Buyers read own orders; admins read all"
  ON public.orders FOR SELECT
  USING (
    buyer_user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR public.has_permission('verify_payments')
  );

DROP POLICY IF EXISTS "Buyers read own payments; finance admins read all" ON public.payments;
CREATE POLICY "Buyers read own payments; finance admins read all"
  ON public.payments FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = payments.order_id AND o.buyer_user_id = public.firebase_uid()
    )
    OR public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR public.has_permission('verify_payments')
  );

DROP POLICY IF EXISTS "Holders read own tickets; event ops read all" ON public.tickets;
CREATE POLICY "Holders read own tickets; event ops read all"
  ON public.tickets FOR SELECT
  USING (
    holder_user_id = public.firebase_uid()
    OR EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = tickets.order_id AND o.buyer_user_id = public.firebase_uid()
    )
    OR public.has_any_role(ARRAY['administrator', 'super_admin', 'department_head'])
    OR public.has_permission('manage_events')
  );

DROP POLICY IF EXISTS "Admins manage checkins" ON public.event_checkins;
CREATE POLICY "Admins manage checkins"
  ON public.event_checkins FOR ALL
  USING (
    public.has_any_role(ARRAY['administrator', 'super_admin', 'department_head'])
    OR public.has_permission('manage_events')
  )
  WITH CHECK (
    public.has_any_role(ARRAY['administrator', 'super_admin', 'department_head'])
    OR public.has_permission('manage_events')
  );

-- ANNOUNCEMENTS
DROP POLICY IF EXISTS "Members read announcements" ON public.announcements;
CREATE POLICY "Members read announcements"
  ON public.announcements FOR SELECT
  USING (
    public.has_any_role(ARRAY['member', 'department_head', 'administrator', 'super_admin'])
  );

DROP POLICY IF EXISTS "Heads and admins manage announcements" ON public.announcements;
CREATE POLICY "Heads and admins manage announcements"
  ON public.announcements FOR ALL
  USING (public.has_any_role(ARRAY['department_head', 'administrator', 'super_admin']))
  WITH CHECK (public.has_any_role(ARRAY['department_head', 'administrator', 'super_admin']));

-- TASKS
DROP POLICY IF EXISTS "Members read tasks in own department or assigned" ON public.tasks;
CREATE POLICY "Members read tasks in own department or assigned"
  ON public.tasks FOR SELECT
  USING (
    assigned_to = public.firebase_uid()
    OR public.has_any_role(ARRAY['administrator', 'super_admin'])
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
    OR EXISTS (
      SELECT 1 FROM public.departments d
      WHERE d.id = tasks.department_id AND d.head_user_id = public.firebase_uid()
    )
  )
  WITH CHECK (
    assigned_to = public.firebase_uid()
    OR public.has_any_role(ARRAY['administrator', 'super_admin'])
    OR EXISTS (
      SELECT 1 FROM public.departments d
      WHERE d.id = tasks.department_id AND d.head_user_id = public.firebase_uid()
    )
  );

-- KNOWLEDGE BASE DOCUMENTS
DROP POLICY IF EXISTS "Visibility-based document access" ON public.documents;
CREATE POLICY "Visibility-based document access"
  ON public.documents FOR SELECT
  USING (
    visibility = 'public'
    OR (visibility = 'members' AND public.has_any_role(ARRAY['member', 'department_head', 'administrator', 'super_admin']))
    OR (
      visibility = 'department'
      AND (
        public.has_any_role(ARRAY['administrator', 'super_admin'])
        OR EXISTS (
          SELECT 1 FROM public.department_members dm
          WHERE dm.department_id = documents.department_id AND dm.user_id = public.firebase_uid()
        )
      )
    )
    OR (visibility = 'admin' AND public.has_any_role(ARRAY['administrator', 'super_admin']))
  );

DROP POLICY IF EXISTS "Heads and admins manage documents" ON public.documents;
CREATE POLICY "Heads and admins manage documents"
  ON public.documents FOR ALL
  USING (public.has_any_role(ARRAY['department_head', 'administrator', 'super_admin']))
  WITH CHECK (public.has_any_role(ARRAY['department_head', 'administrator', 'super_admin']));

-- SUPPORT REQUESTS
DROP POLICY IF EXISTS "Users read own support requests; admins read all" ON public.support_requests;
CREATE POLICY "Users read own support requests; admins read all"
  ON public.support_requests FOR SELECT
  USING (
    requester_user_id = public.firebase_uid()
    OR public.has_any_role(ARRAY['administrator', 'super_admin'])
  );

DROP POLICY IF EXISTS "Authenticated users create support requests" ON public.support_requests;
CREATE POLICY "Authenticated users create support requests"
  ON public.support_requests FOR INSERT
  WITH CHECK (requester_user_id = public.firebase_uid());

DROP POLICY IF EXISTS "Admins update support requests" ON public.support_requests;
CREATE POLICY "Admins update support requests"
  ON public.support_requests FOR UPDATE
  USING (public.has_any_role(ARRAY['administrator', 'super_admin']));

-- AUDIT LOGS & PLATFORM SETTINGS
DROP POLICY IF EXISTS "Only super_admin reads audit logs" ON public.audit_logs;
CREATE POLICY "Only super_admin reads audit logs"
  ON public.audit_logs FOR SELECT
  USING (public.has_any_role(ARRAY['super_admin']));

DROP POLICY IF EXISTS "Public read non-sensitive platform settings" ON public.platform_settings;
CREATE POLICY "Public read non-sensitive platform settings"
  ON public.platform_settings FOR SELECT
  USING (key IN ('payment_instructions', 'organization_info', 'membership_policy'));

DROP POLICY IF EXISTS "Super admin manages platform settings" ON public.platform_settings;
CREATE POLICY "Super admin manages platform settings"
  ON public.platform_settings FOR ALL
  USING (public.has_any_role(ARRAY['super_admin']))
  WITH CHECK (public.has_any_role(ARRAY['super_admin']));

-- ----------------------------------------------------------------------------
-- SUPABASE REALTIME PUBLICATION
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  rt_table TEXT;
BEGIN
  FOREACH rt_table IN ARRAY ARRAY[
    'membership_applications',
    'memberships',
    'events',
    'ticket_types',
    'orders',
    'payments',
    'tasks',
    'announcements',
    'support_requests',
    'audit_logs'
  ]
  LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', rt_table);
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- STORAGE BUCKETS
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('public-assets', 'public-assets', TRUE, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp']),
  ('profile-avatars', 'profile-avatars', TRUE, 2097152, ARRAY['image/jpeg', 'image/png', 'image/webp']),
  ('application-documents', 'application-documents', FALSE, 10485760, ARRAY['application/pdf', 'image/jpeg', 'image/png']),
  ('payment-receipts', 'payment-receipts', FALSE, 5242880, ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']),
  ('org-documents', 'org-documents', FALSE, 15728640, ARRAY['application/pdf', 'image/jpeg', 'image/png', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain'])
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- OFFICIAL SEED DATA (4 Departments, Granular Permissions, Event Categories, Settings)
-- ----------------------------------------------------------------------------
INSERT INTO public.departments (slug, name, description, mandate, image_url)
VALUES
  (
    'research-and-development',
    'Research and Development',
    'Drives institutional research, technical innovation, policy briefs, and analytical publications across ORIVA initiatives.',
    'Produce quarterly research publications, oversee technical working groups, and validate empirical standards.',
    '/images/event-symposium.jpg'
  ),
  (
    'hr-and-administration',
    'HR and Administration',
    'Stewards membership onboarding, organizational governance, policy compliance, and internal operational continuity.',
    'Coordinate application reviews, maintain member standing records, and enforce governance charters.',
    '/images/hero-oriva.jpg'
  ),
  (
    'sponsors-and-partnerships',
    'Sponsors and Partnerships',
    'Cultivates institutional alliances, sponsorship charters, grant stewardship, and external stakeholder relations.',
    'Manage strategic partner agreements, oversee institutional sponsorships, and align collaborative summits.',
    '/images/dept-atelier.jpg'
  ),
  (
    'marketing-and-promotion',
    'Marketing and Promotion',
    'Shapes ORIVA public communications, event outreach, editorial identity, and community engagement campaigns.',
    'Direct brand standards, publicize flagship assemblies, and publish official announcements.',
    '/images/event-summit.jpg'
  )
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.permissions (code, name, description, category)
VALUES
  ('review_applications', 'Review Membership Applications', 'Inspect submitted applications, documents, and approve or reject candidates.', 'membership'),
  ('manage_memberships', 'Manage Active Memberships', 'Update member standing, renewal eligibility, and membership records.', 'membership'),
  ('manage_departments', 'Manage Departments', 'Assign department leads and manage departmental membership.', 'organization'),
  ('manage_events', 'Manage Events & Check-in', 'Create, edit, publish events, ticket categories, and check in attendees.', 'events'),
  ('verify_payments', 'Verify Manual Payments', 'Inspect manual payment receipts and verify or reject ticket orders.', 'finance'),
  ('manage_documents', 'Manage Knowledge Base', 'Upload, categorize, and control visibility of organizational documents.', 'knowledge'),
  ('manage_support', 'Resolve Support Requests', 'Assign, respond to, and close support and issue reports.', 'support'),
  ('view_analytics', 'View Executive Analytics', 'Access organization-wide operational and financial performance metrics.', 'analytics')
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.event_categories (slug, name, description)
VALUES
  ('annual-assembly', 'Annual Assembly', 'Flagship organization-wide leadership summits and general assemblies.'),
  ('symposium', 'Research Symposium', 'Domain-focused colloquia, research briefings, and technical workshops.'),
  ('partner-forum', 'Partner Forum', 'Roundtables and briefings with institutional sponsors and partner leaders.'),
  ('member-orientation', 'Member Orientation', 'Onboarding briefings and operational training for newly inducted members.')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.platform_settings (key, value)
VALUES
  (
    'organization_info',
    '{
      "name": "ORIVA",
      "tagline": "Organizational Governance, Membership & Event Operations",
      "supportEmail": "operations@oriva.org",
      "headquarters": "Civic Operations Center, Suite 400"
    }'::jsonb
  ),
  (
    'payment_instructions',
    '{
      "bank_transfer": {
        "title": "Bank Transfer",
        "accountName": "ORIVA Institutional Operations",
        "bankName": "Configure in Admin -> Settings",
        "accountNumber": "Configure in Admin -> Settings",
        "referenceNote": "Include your ORIVA Order Number in the transfer memo."
      },
      "mobile_financial_service": {
        "title": "Mobile Financial Service (MFS)",
        "provider": "Configure in Admin -> Settings",
        "merchantNumber": "Configure in Admin -> Settings",
        "referenceNote": "Submit the Transaction ID and upload screenshot receipt."
      },
      "cash": {
        "title": "Cash Settlement Desk",
        "deskLocation": "ORIVA Operations Front Desk (Mon–Fri, 09:00–17:00)",
        "referenceNote": "Present your Order Number to receive a signed desk receipt code."
      }
    }'::jsonb
  ),
  (
    'membership_policy',
    '{
      "renewalEnabled": true,
      "validityDays": 365,
      "requireDocuments": true
    }'::jsonb
  )
ON CONFLICT (key) DO NOTHING;
