-- ============================================================================
-- Phase 2 — Per-student learning memory foundation
--
-- Additive and repeatable. Reuses profiles, ai_memories and user_weaknesses;
-- it does not create a duplicate student profile table.
--
-- This file is a canonical migration for review/application by an authorized
-- operator. It is not executed automatically by the application.
-- ============================================================================

begin;

set search_path = public, pg_temp;

-- Keep the legacy table compatible while adding provenance/lifecycle data.
create table if not exists public.ai_memories (
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null,
  value text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, kind, value)
);

alter table public.ai_memories
  add column if not exists layer text,
  add column if not exists source text,
  add column if not exists confidence numeric(4,3),
  add column if not exists language text,
  add column if not exists topic_key text,
  add column if not exists created_at timestamptz,
  add column if not exists last_used_at timestamptz,
  add column if not exists expires_at timestamptz,
  add column if not exists status text;

-- The application and the database must accept the same existing kinds.
-- In particular, goal/schedule/strength/fact are already written by the AI
-- extraction path and must not be rejected by this constraint.
--
-- ⚠️ NOT VALID: the constraint is enforced for all new INSERT/UPDATE rows but
-- is NOT validated against existing rows. This keeps the migration safe on
-- databases that already contain legacy rows with unknown `kind` values —
-- those rows are preserved as-is instead of aborting the whole migration.
-- A follow-up validated pass can be run manually after legacy kinds are
-- reviewed; do not delete or rewrite legacy data here.
alter table public.ai_memories drop constraint if exists ai_memories_kind_check;
alter table public.ai_memories
  add constraint ai_memories_kind_check check (kind in (
    'weak_topic', 'preferred_style', 'recent_subject', 'recent_lesson',
    'completed_topic', 'common_mistake', 'goal', 'schedule', 'strength', 'fact'
  )) not valid;

alter table public.ai_memories drop constraint if exists ai_memories_value_check;
alter table public.ai_memories
  add constraint ai_memories_value_check check (char_length(value) between 1 and 300);

alter table public.ai_memories drop constraint if exists ai_memories_layer_check;
alter table public.ai_memories
  add constraint ai_memories_layer_check check (layer is null or layer in (
    'profile', 'behavior', 'progress_hint', 'conversation'
  ));

alter table public.ai_memories drop constraint if exists ai_memories_source_check;
alter table public.ai_memories
  add constraint ai_memories_source_check check (source is null or source in (
    'explicit_student', 'confirmed_by_student', 'system_observed',
    'diagnostic_evidence', 'inferred_ai', 'legacy_unknown'
  ));

alter table public.ai_memories drop constraint if exists ai_memories_confidence_check;
alter table public.ai_memories
  add constraint ai_memories_confidence_check check (confidence is null or (confidence >= 0 and confidence <= 1));

alter table public.ai_memories drop constraint if exists ai_memories_language_check;
alter table public.ai_memories
  add constraint ai_memories_language_check check (language is null or language in ('ar', 'en', 'mixed'));

alter table public.ai_memories drop constraint if exists ai_memories_status_check;
alter table public.ai_memories
  add constraint ai_memories_status_check check (status is null or status in ('active', 'superseded', 'expired'));

-- Deterministic, non-destructive backfill. Unknown legacy provenance remains
-- legacy_unknown instead of being presented as student-confirmed fact.
update public.ai_memories
   set layer = case kind
                 when 'recent_subject' then 'conversation'
                 when 'recent_lesson' then 'conversation'
                 when 'preferred_style' then 'behavior'
                 when 'weak_topic' then 'progress_hint'
                 when 'common_mistake' then 'progress_hint'
                 when 'completed_topic' then 'progress_hint'
                 else 'profile'
               end,
       source = case
                  when kind in ('recent_subject', 'recent_lesson') then 'system_observed'
                  else 'legacy_unknown'
                end,
       confidence = case kind
                      when 'recent_subject' then 1.0
                      when 'recent_lesson' then 1.0
                      when 'preferred_style' then 0.5
                      else 0.3
                    end
 where layer is null or source is null or confidence is null;

update public.ai_memories
   set topic_key = lower(btrim(value))
 where topic_key is null;

update public.ai_memories
   set created_at = updated_at
 where created_at is null;

update public.ai_memories
   set status = 'active'
 where status is null;

-- Session context expires quickly; durable goals/facts do not expire merely
-- because they are old. Progress hints get a conservative review window.
update public.ai_memories
   set expires_at = case kind
                      when 'recent_subject' then updated_at + interval '30 days'
                      when 'recent_lesson' then updated_at + interval '30 days'
                      when 'weak_topic' then updated_at + interval '90 days'
                      when 'common_mistake' then updated_at + interval '90 days'
                      when 'completed_topic' then updated_at + interval '90 days'
                      else null
                    end
 where kind in ('recent_subject', 'recent_lesson', 'weak_topic', 'common_mistake', 'completed_topic')
   and expires_at is null;

alter table public.ai_memories alter column created_at set default now();
alter table public.ai_memories alter column created_at set not null;
alter table public.ai_memories alter column status set default 'active';
alter table public.ai_memories alter column status set not null;

-- New rows receive the same metadata rules as the backfill, without requiring
-- every legacy app write path to know about the new columns.
create or replace function public.set_ai_memories_metadata()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.layer is null then
    new.layer := case new.kind
                   when 'recent_subject' then 'conversation'
                   when 'recent_lesson' then 'conversation'
                   when 'preferred_style' then 'behavior'
                   when 'weak_topic' then 'progress_hint'
                   when 'common_mistake' then 'progress_hint'
                   when 'completed_topic' then 'progress_hint'
                   else 'profile'
                 end;
  end if;
  if new.source is null then
    new.source := case
                    when new.kind in ('recent_subject', 'recent_lesson') then 'system_observed'
                    else 'legacy_unknown'
                  end;
  end if;
  if new.confidence is null then
    new.confidence := case new.kind
                        when 'recent_subject' then 1.0
                        when 'recent_lesson' then 1.0
                        when 'preferred_style' then 0.5
                        else 0.3
                      end;
  end if;
  if new.topic_key is null then
    new.topic_key := lower(btrim(new.value));
  end if;
  if new.created_at is null then
    new.created_at := coalesce(new.updated_at, now());
  end if;
  if new.status is null then
    new.status := 'active';
  end if;
  if new.expires_at is null and new.kind in ('recent_subject', 'recent_lesson', 'weak_topic', 'common_mistake', 'completed_topic') then
    new.expires_at := coalesce(new.updated_at, now()) + case new.kind
      when 'recent_subject' then interval '30 days'
      when 'recent_lesson' then interval '30 days'
      else interval '90 days'
    end;
  end if;
  return new;
end;
$$;

drop trigger if exists ai_memories_set_metadata on public.ai_memories;
create trigger ai_memories_set_metadata
  before insert or update on public.ai_memories
  for each row execute function public.set_ai_memories_metadata();

create index if not exists ai_memories_user_updated_idx
  on public.ai_memories (user_id, updated_at desc);
create index if not exists ai_memories_user_layer_updated_idx
  on public.ai_memories (user_id, layer, updated_at desc);
create index if not exists ai_memories_user_expires_idx
  on public.ai_memories (user_id, expires_at)
  where expires_at is not null;
create index if not exists ai_memories_user_topic_idx
  on public.ai_memories (user_id, topic_key);

-- Append-only learning events for audit/timeline. Students can read their own
-- events; only the server/service role can append them.
create table if not exists public.learning_memory_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  event_type text not null check (event_type in (
    'goal_set', 'subject_set', 'lesson_set', 'memory_saved',
    'memory_updated', 'memory_deleted', 'lesson_completed'
  )),
  subject text,
  topic text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists learning_memory_events_user_created_idx
  on public.learning_memory_events (user_id, created_at desc);

alter table public.ai_memories enable row level security;
alter table public.learning_memory_events enable row level security;

-- Preserve the existing owner-controlled memory API while enforcing ownership
-- on every operation. Server-only event writes are separate from this table.
drop policy if exists "ai memories: owner reads" on public.ai_memories;
create policy "ai memories: owner reads"
  on public.ai_memories for select using (auth.uid() = user_id);
drop policy if exists "ai memories: owner writes" on public.ai_memories;
create policy "ai memories: owner writes"
  on public.ai_memories for insert with check (auth.uid() = user_id);
drop policy if exists "ai memories: owner updates" on public.ai_memories;
create policy "ai memories: owner updates"
  on public.ai_memories for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "ai memories: owner deletes" on public.ai_memories;
create policy "ai memories: owner deletes"
  on public.ai_memories for delete using (auth.uid() = user_id);

drop policy if exists "learning memory events: owner reads" on public.learning_memory_events;
create policy "learning memory events: owner reads"
  on public.learning_memory_events for select using (auth.uid() = user_id);

revoke all on public.ai_memories from public, anon, authenticated;
revoke truncate on public.ai_memories from authenticated;
grant select, insert, update, delete on public.ai_memories to authenticated;
grant all on public.ai_memories to service_role;

revoke all on public.learning_memory_events from public, anon, authenticated;
grant select on public.learning_memory_events to authenticated;
grant all on public.learning_memory_events to service_role;

-- Atomic replacement of the two session kinds. The ownership check uses the
-- JWT, never a client-supplied identity alone; service_role can be used by the
-- authenticated server after it has resolved user.id.
create or replace function public.replace_session_memories(
  p_user_id uuid,
  p_subject text,
  p_lesson text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_user_id is null then
    raise exception 'user_required' using errcode = '22023';
  end if;

  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role'
     and (auth.uid() is null or auth.uid() <> p_user_id) then
    raise exception 'not_your_memory' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_user_id::text));

  delete from public.ai_memories
   where user_id = p_user_id
     and kind in ('recent_subject', 'recent_lesson');

  if p_subject is not null
     and btrim(p_subject) <> ''
     and btrim(p_subject) not in ('المادة غير المحددة', 'مادة غير محددة', 'المادة الحالية')
     and p_subject !~* '\.(pdf|docx?|pptx?|xlsx?|csv|txt|md|json|png|jpe?g|mp3|mp4|m4a|wav|zip)\s*$' then
    insert into public.ai_memories
      (user_id, kind, value, updated_at, layer, source, confidence,
       topic_key, created_at, expires_at, status)
    values
      (p_user_id, 'recent_subject', left(btrim(p_subject), 300), now(),
       'conversation', 'system_observed', 1.0,
       lower(left(btrim(p_subject), 300)), now(), now() + interval '30 days', 'active')
    on conflict (user_id, kind, value) do update
       set updated_at = excluded.updated_at,
           layer = excluded.layer,
           source = excluded.source,
           confidence = excluded.confidence,
           topic_key = excluded.topic_key,
           expires_at = excluded.expires_at,
           status = 'active';
  end if;

  if p_lesson is not null
     and btrim(p_lesson) <> ''
     and btrim(p_lesson) not in ('الدرس غير المحدد', 'درس غير محدد', 'الدرس الحالي')
     and p_lesson !~* '\.(pdf|docx?|pptx?|xlsx?|csv|txt|md|json|png|jpe?g|mp3|mp4|m4a|wav|zip)\s*$' then
    insert into public.ai_memories
      (user_id, kind, value, updated_at, layer, source, confidence,
       topic_key, created_at, expires_at, status)
    values
      (p_user_id, 'recent_lesson', left(btrim(p_lesson), 300), now(),
       'conversation', 'system_observed', 1.0,
       lower(left(btrim(p_lesson), 300)), now(), now() + interval '30 days', 'active')
    on conflict (user_id, kind, value) do update
       set updated_at = excluded.updated_at,
           layer = excluded.layer,
           source = excluded.source,
           confidence = excluded.confidence,
           topic_key = excluded.topic_key,
           expires_at = excluded.expires_at,
           status = 'active';
  end if;
end;
$$;

comment on function public.replace_session_memories(uuid, text, text) is
  'Phase 2: atomically replace one students session subject/lesson with ownership checks and per-user locking.';

revoke all on function public.replace_session_memories(uuid, text, text) from public, anon;
grant execute on function public.replace_session_memories(uuid, text, text) to authenticated, service_role;

-- Maintenance helper for expired session/progress rows. Durable profile facts
-- have expires_at = null and are intentionally not removed by this function.
create or replace function public.expire_stale_memories()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  update public.ai_memories
     set status = 'expired'
   where status = 'active'
     and expires_at is not null
     and expires_at <= now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.expire_stale_memories() from public, anon, authenticated;
grant execute on function public.expire_stale_memories() to service_role;

commit;

-- Rollback reference (only after an authorized restore plan):
-- drop function if exists public.expire_stale_memories();
-- drop function if exists public.replace_session_memories(uuid, text, text);
-- drop table if exists public.learning_memory_events;
-- The additive ai_memories columns/indexes can be removed separately after
-- checking that no application code depends on them.
