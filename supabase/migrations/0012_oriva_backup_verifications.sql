-- ============================================================================
-- ORIVA Migration 0012: Immutable System Backup & Restore Verification Records
-- ============================================================================
-- Backward-compatible and idempotent.
-- Replaces LAST_VERIFIED_BACKUP_AT / LAST_RESTORE_TEST_AT env vars with an
-- auditable, immutable, Super Admin-only verification history table.
-- Prerequisites: migration 0001_oriva_schema.sql (profiles, firebase_uid, has_any_role).
-- Does not drop, alter, or delete any existing tables or records.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.system_backup_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  verification_type TEXT NOT NULL
    CHECK (verification_type IN ('db_backup', 'storage_backup', 'restore_drill')),
  verified_at TIMESTAMPTZ NOT NULL,
  verified_by TEXT REFERENCES public.profiles(id) ON DELETE SET NULL,
  verified_by_email TEXT NOT NULL DEFAULT '',
  backup_reference TEXT NOT NULL
    CHECK (char_length(btrim(backup_reference)) >= 3 AND char_length(backup_reference) <= 240),
  scope TEXT NOT NULL
    CHECK (char_length(btrim(scope)) >= 2 AND char_length(scope) <= 240),
  result TEXT NOT NULL
    CHECK (result IN ('succeeded', 'failed')),
  notes TEXT NOT NULL
    CHECK (char_length(btrim(notes)) >= 5 AND char_length(notes) <= 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_backup_verifications_type_time
  ON public.system_backup_verifications (verification_type, verified_at DESC);

CREATE INDEX IF NOT EXISTS idx_backup_verifications_type_result_time
  ON public.system_backup_verifications (verification_type, result, verified_at DESC);

-- Enforce immutable history (prevent UPDATE and DELETE)
CREATE OR REPLACE FUNCTION public.prevent_backup_verification_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'system_backup_verifications is immutable; insert a new verification record instead.';
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_backup_verification_update ON public.system_backup_verifications;
CREATE TRIGGER trg_prevent_backup_verification_update
  BEFORE UPDATE ON public.system_backup_verifications
  FOR EACH ROW EXECUTE FUNCTION public.prevent_backup_verification_mutation();

DROP TRIGGER IF EXISTS trg_prevent_backup_verification_delete ON public.system_backup_verifications;
CREATE TRIGGER trg_prevent_backup_verification_delete
  BEFORE DELETE ON public.system_backup_verifications
  FOR EACH ROW EXECUTE FUNCTION public.prevent_backup_verification_mutation();

ALTER TABLE public.system_backup_verifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "backup_verifications_super_admin_select" ON public.system_backup_verifications;
CREATE POLICY "backup_verifications_super_admin_select"
  ON public.system_backup_verifications FOR SELECT
  USING (public.has_any_role(ARRAY['super_admin']::text[]));

DROP POLICY IF EXISTS "backup_verifications_super_admin_insert" ON public.system_backup_verifications;
CREATE POLICY "backup_verifications_super_admin_insert"
  ON public.system_backup_verifications FOR INSERT
  WITH CHECK (
    public.has_any_role(ARRAY['super_admin']::text[])
    AND (verified_by IS NULL OR verified_by = public.firebase_uid())
  );

GRANT SELECT, INSERT ON public.system_backup_verifications TO authenticated;
GRANT ALL ON public.system_backup_verifications TO service_role;
