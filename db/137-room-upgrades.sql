-- =====================================================================
-- MAGICLY — Community C35: تطوير غرف المذاكرة
-- تصنيفات + رقم تسلسلي + كود دعوة + وسائط شات الغرفة (صور/صوت/ملفات)
-- =====================================================================

-- ── رقم تسلسلي وكود دعوة وتصنيف ─────────────────────────────────────
create sequence if not exists study_room_number_seq start 1;

alter table public.study_rooms add column if not exists category text not null default 'عام';
alter table public.study_rooms add column if not exists room_number bigint;
alter table public.study_rooms add column if not exists invite_code text;

-- ترقيم الغرف الموجودة
update public.study_rooms set room_number = nextval('study_room_number_seq') where room_number is null;
update public.study_rooms
set invite_code = upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6))
where invite_code is null;

-- الغرف الجديدة بياخدوا رقم وكود تلقائي
alter table public.study_rooms
  alter column room_number set default nextval('study_room_number_seq');
alter table public.study_rooms
  alter column invite_code set default upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));

create unique index if not exists study_rooms_invite_code_idx
  on public.study_rooms(invite_code) where invite_code is not null;
create index if not exists study_rooms_category_idx on public.study_rooms(category);

-- ── وسائط شات الغرفة ────────────────────────────────────────────────
alter table public.study_room_messages add column if not exists media_kind text
  check (media_kind is null or media_kind in ('image','audio','file'));
alter table public.study_room_messages add column if not exists media_url text;
alter table public.study_room_messages add column if not exists media_name text;
alter table public.study_room_messages add column if not exists media_size bigint;
alter table public.study_room_messages add column if not exists media_duration int;

-- نص أو وسائط — واحد منهم على الأقل
alter table public.study_room_messages drop constraint if exists study_room_messages_body_check;
alter table public.study_room_messages drop constraint if exists study_room_messages_content_check;
alter table public.study_room_messages add constraint study_room_messages_content_check check (
  (char_length(btrim(body)) between 1 and 500)
  or (media_url is not null and media_kind is not null)
);

-- انضمام بالكود
create or replace function public.join_study_room_by_code(p_code text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_me     uuid := auth.uid();
  v_room   public.study_rooms;
  v_count  int;
begin
  if v_me is null then
    return jsonb_build_object('ok', false, 'code', 'auth_required');
  end if;
  select * into v_room from public.study_rooms
  where invite_code = upper(btrim(p_code)) and status = 'open';
  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;
  if exists (select 1 from public.study_room_members where room_id = v_room.id and user_id = v_me) then
    update public.study_room_members set last_seen_at = now()
    where room_id = v_room.id and user_id = v_me;
    return jsonb_build_object('ok', true, 'room_id', v_room.id, 'already', true);
  end if;
  select count(*) into v_count from public.study_room_members where room_id = v_room.id;
  if v_count >= v_room.max_members then
    return jsonb_build_object('ok', false, 'code', 'room_full');
  end if;
  insert into public.study_room_members (room_id, user_id) values (v_room.id, v_me);
  return jsonb_build_object('ok', true, 'room_id', v_room.id, 'already', false);
end;
$$;

revoke all on function public.join_study_room_by_code(text) from public;
grant execute on function public.join_study_room_by_code(text) to authenticated;
