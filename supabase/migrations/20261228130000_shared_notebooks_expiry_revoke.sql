-- ============================================================================
-- Shared notebook links — expiry and revocation
--
-- Additive and idempotent. Existing rows keep NULL values:
--   * expires_at IS NULL  -> handled as a legacy (pre-migration) link by the
--     public read route during the transition period;
--   * revoked_at IS NULL  -> link not revoked.
-- New links are created by the API with expires_at = now() + 30 days, and
-- revocation sets revoked_at instead of deleting the row.
--
-- This file is a canonical migration for review/application by an authorized
-- operator. It is not executed automatically by the application.
-- ============================================================================

begin;

set search_path = public, pg_temp;

alter table public.shared_notebooks
  add column if not exists expires_at timestamptz,
  add column if not exists revoked_at timestamptz;

comment on column public.shared_notebooks.expires_at is
  'When this share link expires. NULL only for legacy pre-migration links (transition).';
comment on column public.shared_notebooks.revoked_at is
  'When the owner revoked this share link. NULL while the link is active.';

commit;

-- نبه PostgREST إن الأعمدة الجديدة اتضافت.
notify pgrst, 'reload schema';
