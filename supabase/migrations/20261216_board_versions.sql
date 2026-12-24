-- ============================================================================
-- Whiteboard Versions History — سجل إصدارات سبورة الدرس
--
-- Purpose:
--   Keeps a history of whiteboard lesson versions per user per day.
--   Each version stores the full lesson JSONB so the student can browse
--   and restore previous states of their whiteboard lesson.
--
-- Security model:
--   - RLS enabled: users can only SELECT/INSERT/DELETE their own rows.
--   - No direct client writes to other users' data.
--   - service_role has full access for server-side operations.
--
-- Application record:
--   2026-12-16 — created for local review. NOT yet applied to production.
--   Run in Supabase SQL Editor (service_role) after review.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- Table: public.whiteboard_versions
-- ---------------------------------------------------------------------------
create table if not exists public.whiteboard_versions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  day_id uuid not null,
  label text,
  lesson jsonb not null,
  created_at timestamptz not null default now()
);

-- Index for fast retrieval of a user's versions for a given day, newest first.
create index if not exists whiteboard_versions_user_day_created_idx
  on public.whiteboard_versions (user_id, day_id, created_at desc);

-- ---------------------------------------------------------------------------
-- RLS: enable row level security
-- ---------------------------------------------------------------------------
alter table public.whiteboard_versions enable row level security;

-- ---------------------------------------------------------------------------
-- Grants: follow the same pattern as other tables in this project.
--   - anon: no access
--   - authenticated: full access (RLS policies restrict to own rows)
--   - service_role: full access (bypasses RLS)
-- ---------------------------------------------------------------------------
revoke all on public.whiteboard_versions from public;
revoke all on public.whiteboard_versions from anon;
revoke all on public.whiteboard_versions from authenticated;

grant select, insert, delete on public.whiteboard_versions to authenticated;
grant all on public.whiteboard_versions to service_role;

-- ---------------------------------------------------------------------------
-- RLS Policies: owner-only access
-- ---------------------------------------------------------------------------

-- SELECT: users can read their own versions
drop policy if exists "whiteboard_versions: users read own versions" on public.whiteboard_versions;
create policy "whiteboard_versions: users read own versions"
  on public.whiteboard_versions for select to authenticated
  using (auth.uid() = user_id);

-- INSERT: users can insert versions for themselves
drop policy if exists "whiteboard_versions: users insert own versions" on public.whiteboard_versions;
create policy "whiteboard_versions: users insert own versions"
  on public.whiteboard_versions for insert to authenticated
  with check (auth.uid() = user_id);

-- DELETE: users can delete their own versions
drop policy if exists "whiteboard_versions: users delete own versions" on public.whiteboard_versions;
create policy "whiteboard_versions: users delete own versions"
  on public.whiteboard_versions for delete to authenticated
  using (auth.uid() = user_id);

-- UPDATE is intentionally NOT granted — versions are immutable once saved.
-- If an update is ever needed, it should go through a server-side function
-- with service_role.

commit;

-- ---------------------------------------------------------------------------
-- Rollback reference (not executed automatically):
--   drop policy if exists "whiteboard_versions: users read own versions" on public.whiteboard_versions;
--   drop policy if exists "whiteboard_versions: users insert own versions" on public.whiteboard_versions;
--   drop policy if exists "whiteboard_versions: users delete own versions" on public.whiteboard_versions;
--   drop table if exists public.whiteboard_versions cascade;
-- ---------------------------------------------------------------------------
