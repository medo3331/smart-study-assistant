-- =====================================================================
-- MAGICLY — Community C33: أفضل إجابة على بوستات الأسئلة
-- عمود is_best_answer على community_comments + RPC set_best_answer
-- (صاحب السؤال فقط هو اللي يعلّم أفضل إجابة، وإجابة واحدة لكل سؤال)
-- =====================================================================

alter table public.community_comments
  add column if not exists is_best_answer boolean not null default false;

create index if not exists community_comments_best_answer_idx
  on public.community_comments(post_id) where is_best_answer;

-- تحديث قارئ التعليقات ليرجّع is_best_answer
drop function if exists public.get_post_comments(uuid, timestamptz, int);
create or replace function public.get_post_comments(
  p_post_id uuid,
  p_before  timestamptz default null,
  p_limit   int default 50
)
returns table (
  comment_id uuid, parent_id uuid, body text, created_at timestamptz,
  author_id uuid, author_name text, author_code text, author_avatar text,
  can_delete boolean, is_best_answer boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with me as (select auth.uid() as uid),
  vp as (
    select p.author_id, p.visibility
    from public.community_posts p
    where p.id = p_post_id and p.deleted_at is null
  )
  select
    c.id, c.parent_id, c.body, c.created_at,
    c.author_id,
    coalesce(sp.display_name, pr.display_name),
    pr.public_user_code,
    sp.avatar_url,
    (c.author_id = me.uid or vp.author_id = me.uid),
    c.is_best_answer
  from public.community_comments c
  join public.profiles pr on pr.id = c.author_id
  left join public.social_profiles sp on sp.user_id = c.author_id
  cross join me, vp
  where c.post_id = p_post_id
    and c.deleted_at is null
    and c.created_at < coalesce(p_before, 'infinity'::timestamptz)
    and public.social_can_view_post(vp.author_id, vp.visibility, me.uid)
  order by c.is_best_answer desc, c.created_at asc
  limit least(coalesce(p_limit, 50), 100);
$$;

revoke all on function public.get_post_comments(uuid, timestamptz, int) from public;
grant execute on function public.get_post_comments(uuid, timestamptz, int) to authenticated;

-- تعليم/إلغاء أفضل إجابة — صاحب السؤال فقط، وإجابة واحدة لكل سؤال
create or replace function public.set_best_answer(p_comment_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_me      uuid := auth.uid();
  v_post_id uuid;
  v_author  uuid;
  v_now     boolean;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'code', 'auth_required');
  end if;

  select c.post_id, p.author_id into v_post_id, v_author
  from public.community_comments c
  join public.community_posts p on p.id = c.post_id and p.deleted_at is null
  where c.id = p_comment_id and c.deleted_at is null;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if v_author <> v_me then
    return jsonb_build_object('ok', false, 'code', 'not_allowed');
  end if;

  select is_best_answer into v_now
  from public.community_comments where id = p_comment_id;

  if v_now then
    update public.community_comments set is_best_answer = false where id = p_comment_id;
    return jsonb_build_object('ok', true, 'is_best_answer', false);
  end if;

  -- إجابة واحدة لكل سؤال
  update public.community_comments set is_best_answer = false
  where post_id = v_post_id and is_best_answer;

  update public.community_comments set is_best_answer = true where id = p_comment_id;
  return jsonb_build_object('ok', true, 'is_best_answer', true);
end;
$$;

revoke all on function public.set_best_answer(uuid) from public;
grant execute on function public.set_best_answer(uuid) to authenticated;
