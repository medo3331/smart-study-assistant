-- =====================================================================
-- MAGICLY — Community C33: تفاعلات الإيموجي على المنشورات
-- جدول community_post_reactions: تفاعل إيموجي واحد أو أكثر لكل مستخدم/منشور
-- (الإعجاب ❤️ القديم فاصل في community_post_likes ويتحول له في الواجهة)
-- =====================================================================

create table if not exists public.community_post_reactions (
  post_id    uuid        not null references public.community_posts(id) on delete cascade,
  user_id    uuid        not null references auth.users(id) on delete cascade,
  reaction   text        not null check (reaction in ('👍','🔥','💡','😂','🎯')),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id, reaction)
);

alter table public.community_post_reactions enable row level security;

drop policy if exists "reactions_select_authed" on public.community_post_reactions;
create policy "reactions_select_authed" on public.community_post_reactions
  for select to authenticated using (true);

drop policy if exists "reactions_insert_own" on public.community_post_reactions;
create policy "reactions_insert_own" on public.community_post_reactions
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists "reactions_delete_own" on public.community_post_reactions;
create policy "reactions_delete_own" on public.community_post_reactions
  for delete to authenticated using (user_id = auth.uid());

create index if not exists community_post_reactions_user_idx
  on public.community_post_reactions(user_id);

revoke all on public.community_post_reactions from anon, public;
grant select, insert, delete on public.community_post_reactions to authenticated;
