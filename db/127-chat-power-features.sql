-- ============================================================================
-- MAGICLY — db/127: تجربة شات متكاملة (C20)
-- ============================================================================
--  1) messages: reply_to_id (الرد على رسالة) + reactions jsonb (تفاعلات)
--  2) RPC toggle_message_reaction — تبديل تفاعل عضو في المحادثة
--  3) report_content: دعم الإبلاغ عن رسالة (target_type = 'message')
--  4) بوابة الجروبات: can_create_groups على social_profiles
--     + جدول group_creation_requests (طلب موافقة من المشرفين)
--     + RPCs my_group_creation_status / review_group_creation
--  (الكتم والأرشفة والحظر أعمدة موجودة من db/91 — UI بس)
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1) messages — الردود والتفاعلات
-- ---------------------------------------------------------------------------
alter table public.messages
  add column if not exists reply_to_id uuid references public.messages (id) on delete set null;
create index if not exists idx_messages_reply_to on public.messages (reply_to_id);

alter table public.messages
  add column if not exists reactions jsonb not null default '{}'::jsonb;

comment on column public.messages.reactions is
  'C20 — reactions map: {emoji: [user_id, ...]} — بتتحدّث عبر toggle_message_reaction فقط.';

-- ---------------------------------------------------------------------------
-- 2) RPC toggle_message_reaction
-- ---------------------------------------------------------------------------
create or replace function public.toggle_message_reaction(p_message_id uuid, p_emoji text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_current jsonb;
  v_uids jsonb;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'code', 'auth_required');
  end if;
  if p_emoji is null or char_length(btrim(p_emoji)) = 0 or char_length(p_emoji) > 8 then
    return jsonb_build_object('ok', false, 'code', 'invalid_emoji');
  end if;

  -- لازم تكون عضو في محادثة الرسالة
  if not exists (
    select 1
    from public.messages m
    join public.conversation_participants p
      on p.conversation_id = m.conversation_id and p.participant_id = v_me
    where m.id = p_message_id
  ) then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;

  select reactions into v_current from public.messages where id = p_message_id for update;
  v_current := coalesce(v_current, '{}'::jsonb);
  v_uids := coalesce(v_current -> p_emoji, '[]'::jsonb);

  if v_uids @> to_jsonb(v_me::text) then
    -- إزالة تفاعلي
    v_uids := (select jsonb_agg(x) from jsonb_array_elements(v_uids) x where x <> to_jsonb(v_me::text));
    if v_uids is null or jsonb_array_length(v_uids) = 0 then
      v_current := v_current - p_emoji;
    else
      v_current := jsonb_set(v_current, array[p_emoji], v_uids);
    end if;
  else
    -- إضافة تفاعلي (تفاعل واحد لكل عضو لكل إيموجي)
    v_current := jsonb_set(v_current, array[p_emoji], v_uids || to_jsonb(v_me::text));
  end if;

  update public.messages set reactions = v_current where id = p_message_id;
  return jsonb_build_object('ok', true, 'reactions', v_current);
end;
$$;
revoke all on function public.toggle_message_reaction(uuid, text) from public;
grant execute on function public.toggle_message_reaction(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3) report_content — دعم 'message' (المُبلِّغ لازم يكون عضو المحادثة)
-- ---------------------------------------------------------------------------
create or replace function public.report_content(p_target_type text, p_target_id uuid, p_reason text, p_details text DEFAULT NULL::text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_me uuid := auth.uid();
  v_exists boolean;
  v_author uuid;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'code', 'auth_required');
  end if;
  if p_target_type not in ('post','comment','user','message') then
    return jsonb_build_object('ok', false, 'code', 'invalid_target_type');
  end if;
  if p_reason not in ('harassment','hate','bullying','spam','doxxing',
                      'impersonation','threat','illegal','other') then
    return jsonb_build_object('ok', false, 'code', 'invalid_reason');
  end if;
  if p_details is not null and length(btrim(p_details)) > 500 then
    return jsonb_build_object('ok', false, 'code', 'invalid_details');
  end if;
  if p_target_id is null then
    return jsonb_build_object('ok', false, 'code', 'invalid_target');
  end if;

  -- التحقق من وجود الهدف + منع الإبلاغ عن نفسك
  if p_target_type = 'post' then
    select author_id into v_author from public.community_posts
    where id = p_target_id and deleted_at is null;
  elsif p_target_type = 'comment' then
    select author_id into v_author from public.community_comments
    where id = p_target_id and deleted_at is null;
  elsif p_target_type = 'message' then
    -- المُبلِّغ لازم يكون عضو في محادثة الرسالة
    select m.sender_id into v_author
    from public.messages m
    where m.id = p_target_id
      and exists (
        select 1 from public.conversation_participants p
        where p.conversation_id = m.conversation_id and p.participant_id = v_me
      );
  else
    select id into v_author from public.profiles where id = p_target_id;
  end if;
  if v_author is null then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if v_author = v_me then
    return jsonb_build_object('ok', false, 'code', 'cannot_report_self');
  end if;

  -- سقف: 10 إبلاغات في الساعة
  if (select count(*) from public.content_reports
      where reporter_id = v_me and created_at > now() - interval '1 hour') >= 10 then
    return jsonb_build_object('ok', false, 'code', 'rate_limited');
  end if;

  -- منع تكرار الإبلاغ المفتوح عن نفس الهدف
  if exists (
    select 1 from public.content_reports
    where reporter_id = v_me and target_type = p_target_type
      and target_id = p_target_id and status = 'pending'
  ) then
    return jsonb_build_object('ok', false, 'code', 'already_reported');
  end if;

  insert into public.content_reports
    (reporter_id, target_type, target_id, reason, details)
  values (v_me, p_target_type, p_target_id, p_reason, btrim(coalesce(p_details, '')));

  insert into public.moderation_audit_log (actor_id, action, target_type, target_id, details)
  values (v_me, 'content_reported', p_target_type, p_target_id::text,
          jsonb_build_object('reason', p_reason));

  return jsonb_build_object('ok', true);
end;
$function$;

-- ---------------------------------------------------------------------------
-- 4) بوابة الجروبات — إنشاء الجروب بموافقة المشرفين/Admin
-- ---------------------------------------------------------------------------
alter table public.social_profiles
  add column if not exists can_create_groups boolean not null default false;

create table if not exists public.group_creation_requests (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  status      text not null default 'pending' check (status in ('pending','approved','rejected')),
  note        text check (char_length(note) <= 300),
  created_at  timestamptz not null default now(),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz
);

create index if not exists idx_group_requests_status
  on public.group_creation_requests (status, created_at desc);
create index if not exists idx_group_requests_user
  on public.group_creation_requests (user_id, created_at desc);

alter table public.group_creation_requests enable row level security;

drop policy if exists "group_requests: select own" on public.group_creation_requests;
create policy "group_requests: select own"
  on public.group_creation_requests for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "group_requests: insert own" on public.group_creation_requests;
create policy "group_requests: insert own"
  on public.group_creation_requests for insert to authenticated
  with check (auth.uid() = user_id);

-- حالة طلبي لإنشاء جروبات (latest + صلاحيتي الحالية)
create or replace function public.my_group_creation_status()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'can_create_groups',
    coalesce((select sp.can_create_groups from public.social_profiles sp where sp.user_id = auth.uid()), false),
    'request',
    (select to_jsonb(r)
     from public.group_creation_requests r
     where r.user_id = auth.uid()
     order by r.created_at desc
     limit 1)
  );
$$;
revoke all on function public.my_group_creation_status() from public;
grant execute on function public.my_group_creation_status() to authenticated;

-- مراجعة طلب جروب (approve → صلاحية إنشاء + إشعار)
create or replace function public.review_group_creation(p_request_id uuid, p_approve boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.group_creation_requests;
begin
  if not public.is_site_admin() and coalesce(auth.role(), '') <> 'service_role' then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;

  select * into v_req from public.group_creation_requests where id = p_request_id;
  if v_req.id is null then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if v_req.status <> 'pending' then
    return jsonb_build_object('ok', false, 'code', 'already_reviewed');
  end if;

  update public.group_creation_requests
     set status = case when p_approve then 'approved' else 'rejected' end,
         reviewed_by = auth.uid(),
         reviewed_at = now()
   where id = p_request_id;

  if p_approve then
    update public.social_profiles
       set can_create_groups = true, updated_at = now()
     where user_id = v_req.user_id;
    if not exists (select 1 from public.social_profiles where user_id = v_req.user_id) then
      insert into public.social_profiles (user_id, can_create_groups)
      values (v_req.user_id, true);
    end if;
  end if;

  insert into public.notifications (recipient_id, type, title, body, link_url)
  values (v_req.user_id, 'social',
          case when p_approve then '✅ اتفقّل إنشاء الجروبات' else '❌ طلب الجروبات اترفض' end,
          case when p_approve
            then 'المشرفين وافقوا على طلبك — تقدر دلوقتي تعمل جروبات مذاكرة من صفحة الرسايل.'
            else 'طلب إنشاء الجروبات اترفض. تواصل مع الإدارة لو عندك استفسار.' end,
          '/inbox');

  return jsonb_build_object('ok', true);
end;
$$;
