-- ============================================================================
-- Phase 1 — Content Cloud Foundation (APPLIED TO PROJECT1 PRODUCTION)
--
-- Builds on the existing knowledge_* design without replacing personal
-- documents in knowledge_base. Curated content is private while drafting and
-- becomes public only through the admin approval flow.
--
-- Application record:
--   2026-12-23 — applied to confirmed Project1 production after backup confirmation.
--   Dry-run passed; vector search_path includes extensions; post-apply verification passed.
-- This file is retained for audit/replay and does not run automatically.
-- ============================================================================

begin;

set search_path = public, extensions, pg_temp;

create extension if not exists vector with schema extensions;

create table if not exists public.knowledge_sources (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('conversation', 'document', 'web', 'admin_provided')),
  ref_type text,
  ref_id text,
  url text,
  title text check (title is null or char_length(title) between 1 and 200),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.knowledge_items (
  id uuid primary key default gen_random_uuid(),
  topic_key text not null check (char_length(topic_key) between 2 and 160),
  subject text,
  domain text,
  content text not null check (char_length(content) between 1 and 4000),
  status text not null default 'draft' check (status in (
    'draft', 'in_review', 'verified', 'approved', 'rejected', 'archived', 'superseded'
  )),
  visibility text not null default 'private' check (visibility in ('public', 'private')),
  version integer not null default 1 check (version >= 1),
  language text check (language in ('ar', 'en', 'mixed')),
  confidence numeric(4,3) check (confidence is null or (confidence >= 0 and confidence <= 1)),
  embedding vector(1536),
  primary_source_id uuid references public.knowledge_sources (id) on delete set null,
  created_by uuid references auth.users (id) on delete set null,
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  published_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Additive upgrades for databases that already ran the legacy draft.
alter table public.knowledge_items
  add column if not exists visibility text not null default 'private';
alter table public.knowledge_items
  add column if not exists embedding vector(1536);
alter table public.knowledge_items
  drop constraint if exists knowledge_items_visibility_check;
alter table public.knowledge_items
  add constraint knowledge_items_visibility_check check (visibility in ('public', 'private'));

-- Existing curated approved rows remain publicly retrievable; all new drafts
-- default to private until the admin approval flow publishes them.
update public.knowledge_items
  set visibility = 'public'
  where status = 'approved';

create table if not exists public.knowledge_item_versions (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.knowledge_items (id) on delete cascade,
  version integer not null,
  content text not null,
  status text not null,
  visibility text,
  changed_by uuid references auth.users (id) on delete set null,
  change_note text,
  created_at timestamptz not null default now(),
  unique (item_id, version)
);

alter table public.knowledge_item_versions
  add column if not exists visibility text;

create table if not exists public.knowledge_verifications (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.knowledge_items (id) on delete cascade,
  method text not null check (method in ('source_cross_check', 'admin_review', 'gold_eval')),
  verdict text not null check (verdict in ('pass', 'fail', 'needs_work')),
  notes text,
  checked_by uuid references auth.users (id) on delete set null,
  checked_at timestamptz not null default now()
);

create table if not exists public.knowledge_use_stats (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.knowledge_items (id) on delete cascade,
  day date not null,
  retrievals integer not null default 0,
  citations integer not null default 0,
  unique (item_id, day)
);

create unique index if not exists knowledge_items_topic_version_uq
  on public.knowledge_items (topic_key, version);
create index if not exists knowledge_items_topic_status_idx
  on public.knowledge_items (topic_key, status);
create index if not exists knowledge_items_domain_status_idx
  on public.knowledge_items (domain, status);
create index if not exists knowledge_items_updated_at_idx
  on public.knowledge_items (updated_at desc);
create index if not exists knowledge_items_published_at_idx
  on public.knowledge_items (published_at desc);
create index if not exists knowledge_items_visibility_status_idx
  on public.knowledge_items (visibility, status);
create index if not exists knowledge_items_embedding_ivfflat
  on public.knowledge_items using ivfflat (embedding vector_cosine_ops);

alter table public.knowledge_items
  drop constraint if exists knowledge_items_approved_requires_reviewer;
alter table public.knowledge_items
  add constraint knowledge_items_approved_requires_reviewer
  check (status <> 'approved' or (reviewed_by is not null and reviewed_at is not null));

-- RLS and privileges: no client writes; administrative reads only through
-- site_admins. Retrieval uses service_role and filters approved + public.
alter table public.knowledge_sources enable row level security;
alter table public.knowledge_items enable row level security;
alter table public.knowledge_item_versions enable row level security;
alter table public.knowledge_verifications enable row level security;
alter table public.knowledge_use_stats enable row level security;

revoke all on public.knowledge_sources from public;
revoke all on public.knowledge_sources from anon;
revoke all on public.knowledge_sources from authenticated;
revoke all on public.knowledge_items from public;
revoke all on public.knowledge_items from anon;
revoke all on public.knowledge_items from authenticated;
revoke all on public.knowledge_item_versions from public;
revoke all on public.knowledge_item_versions from anon;
revoke all on public.knowledge_item_versions from authenticated;
revoke all on public.knowledge_verifications from public;
revoke all on public.knowledge_verifications from anon;
revoke all on public.knowledge_verifications from authenticated;
revoke all on public.knowledge_use_stats from public;
revoke all on public.knowledge_use_stats from anon;
revoke all on public.knowledge_use_stats from authenticated;

grant select on public.knowledge_sources to authenticated;
grant select on public.knowledge_items to authenticated;
grant select on public.knowledge_item_versions to authenticated;
grant select on public.knowledge_verifications to authenticated;
grant select on public.knowledge_use_stats to authenticated;
grant all on public.knowledge_sources to service_role;
grant all on public.knowledge_items to service_role;
grant all on public.knowledge_item_versions to service_role;
grant all on public.knowledge_verifications to service_role;
grant all on public.knowledge_use_stats to service_role;

drop policy if exists "phase5 knowledge: admins read sources" on public.knowledge_sources;
create policy "phase5 knowledge: admins read sources"
  on public.knowledge_sources for select to authenticated
  using (exists (select 1 from public.site_admins where site_admins.user_id = auth.uid()));

drop policy if exists "phase5 knowledge: admins read items" on public.knowledge_items;
create policy "phase5 knowledge: admins read items"
  on public.knowledge_items for select to authenticated
  using (exists (select 1 from public.site_admins where site_admins.user_id = auth.uid()));

drop policy if exists "phase5 knowledge: admins read versions" on public.knowledge_item_versions;
create policy "phase5 knowledge: admins read versions"
  on public.knowledge_item_versions for select to authenticated
  using (exists (select 1 from public.site_admins where site_admins.user_id = auth.uid()));

drop policy if exists "phase5 knowledge: admins read verifications" on public.knowledge_verifications;
create policy "phase5 knowledge: admins read verifications"
  on public.knowledge_verifications for select to authenticated
  using (exists (select 1 from public.site_admins where site_admins.user_id = auth.uid()));

drop policy if exists "phase5 knowledge: admins read use stats" on public.knowledge_use_stats;
create policy "phase5 knowledge: admins read use stats"
  on public.knowledge_use_stats for select to authenticated
  using (exists (select 1 from public.site_admins where site_admins.user_id = auth.uid()));

-- Semantic retrieval for approved public curated content. The function is
-- service-role-only; keyword retrieval remains the fallback.
create or replace function public.match_knowledge_items(
  query_embedding vector(1536),
  match_count integer default 5,
  filter_domain text default null,
  filter_subject text default null
)
returns table (
  id uuid,
  topic_key text,
  subject text,
  domain text,
  content text,
  status text,
  visibility text,
  version integer,
  language text,
  published_at timestamptz,
  primary_source jsonb,
  similarity float
)
language sql stable
set search_path = public, extensions, pg_temp
as $$
  select
    ki.id,
    ki.topic_key,
    ki.subject,
    ki.domain,
    ki.content,
    ki.status,
    ki.visibility,
    ki.version,
    ki.language,
    ki.published_at,
    (
      select jsonb_build_object('kind', ks.kind, 'title', ks.title, 'url', ks.url)
      from public.knowledge_sources ks
      where ks.id = ki.primary_source_id
    ) as primary_source,
    (1 - (ki.embedding <=> query_embedding))::float as similarity
  from public.knowledge_items ki
  where ki.status = 'approved'
    and ki.visibility = 'public'
    and ki.embedding is not null
    and query_embedding is not null
    and (filter_domain is null or ki.domain = filter_domain)
    and (filter_subject is null or ki.subject = filter_subject)
  order by ki.embedding <=> query_embedding
  limit least(greatest(coalesce(match_count, 5), 1), 20);
$$;

revoke all on function public.match_knowledge_items(vector, integer, text, text) from public;
revoke all on function public.match_knowledge_items(vector, integer, text, text) from anon, authenticated;
grant execute on function public.match_knowledge_items(vector, integer, text, text) to service_role;

commit;

-- Rollback reference (not executed automatically):
-- drop function if exists public.match_knowledge_items(vector, integer, text, text);
-- drop table if exists public.knowledge_use_stats, public.knowledge_verifications,
--   public.knowledge_item_versions, public.knowledge_items, public.knowledge_sources cascade;
