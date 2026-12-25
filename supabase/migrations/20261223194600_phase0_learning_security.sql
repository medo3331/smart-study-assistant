-- ============================================================================
-- Phase 0 — Learning security lockdown (APPLIED TO PROJECT1 PRODUCTION)
--
-- Purpose:
--   Close direct/anonymous write paths to derived learning evidence and align
--   function privileges with the server-only writers in the application.
--
-- Application record:
--   2026-12-23 — applied to confirmed Project1 production after backup confirmation.
--   Post-apply read-only verification passed: authenticated SELECT-only on tables,
--   no anon function execution, and the unsafe weaknesses policy was removed.
--
-- This file is retained for audit/replay and does not run automatically.
-- ============================================================================

begin;

-- RLS remains enabled on both derived-learning tables.
alter table public.skill_evidence enable row level security;
alter table public.user_weaknesses enable row level security;

-- Table privileges: PUBLIC/anon get no access; authenticated gets SELECT only.
-- TRUNCATE is not covered by RLS, so revoking it explicitly is essential.
revoke all on public.skill_evidence from public;
revoke all on public.skill_evidence from anon, authenticated;
grant select on public.skill_evidence to authenticated;
grant all on public.skill_evidence to service_role;

revoke all on public.user_weaknesses from public;
revoke all on public.user_weaknesses from anon, authenticated;
grant select on public.user_weaknesses to authenticated;
grant all on public.user_weaknesses to service_role;

-- Remove the known unsafe ALL policy. Owner SELECT policies are preserved.
drop policy if exists "Users can manage their own weaknesses"
  on public.user_weaknesses;

-- Server-only evidence writers: no PUBLIC/anon/authenticated execution.
revoke all on function public.record_skill_evidence(
  uuid, text, uuid, text, integer, integer, uuid, text, integer
) from public;
revoke all on function public.record_skill_evidence(
  uuid, text, uuid, text, integer, integer, uuid, text, integer
) from anon, authenticated;
grant execute on function public.record_skill_evidence(
  uuid, text, uuid, text, integer, integer, uuid, text, integer
) to service_role;

revoke all on function public.refresh_user_skill_mastery(uuid) from public;
revoke all on function public.refresh_user_skill_mastery(uuid)
  from anon, authenticated;
grant execute on function public.refresh_user_skill_mastery(uuid)
  to service_role;

-- Diagnostic submission remains available to authenticated owners, but PUBLIC
-- and anon must not be able to invoke these SECURITY DEFINER functions.
revoke all on function public.refresh_topic_mastery(uuid) from public;
revoke all on function public.refresh_topic_mastery(uuid) from anon;
grant execute on function public.refresh_topic_mastery(uuid) to authenticated;

revoke all on function public.submit_diagnostic_answers(uuid, jsonb) from public;
revoke all on function public.submit_diagnostic_answers(uuid, jsonb) from anon;
grant execute on function public.submit_diagnostic_answers(uuid, jsonb) to authenticated;

commit;

-- Post-apply verification (read-only):
--   select grantee, privilege_type
--   from information_schema.table_privileges
--   where table_schema = 'public'
--     and table_name in ('skill_evidence', 'user_weaknesses')
--     and grantee in ('anon', 'authenticated')
--   order by table_name, grantee, privilege_type;
-- Expected: authenticated has SELECT only; anon has no rows.
--   select routine_name, grantee, privilege_type
--   from information_schema.routine_privileges
--   where routine_schema = 'public'
--     and routine_name in (
--       'record_skill_evidence', 'refresh_user_skill_mastery',
--       'refresh_topic_mastery', 'submit_diagnostic_answers'
--     )
--   order by routine_name, grantee, privilege_type;
-- Expected: no anon EXECUTE on these functions.
