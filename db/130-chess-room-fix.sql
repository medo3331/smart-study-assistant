-- ============================================================
-- db/130 — FIX: chess_room_create — column reference "code" is ambiguous
-- ============================================================
-- السبب: الدالة plpgsql بت_DECLARE متغيرات output من RETURNS TABLE
-- (room_id, code) — ولما الاستعلام الداخلي بيقول `where code = new_code`
-- فـ plpgsql مش عارف المقصود: العمود في chess_rooms ولا المتغير output
-- (plpgsql.variable_conflict = error افتراضيًا → error 42702).
--
-- ده كان بيبوّظ إنشاء الغرف الخاصة (وكود الدعوة) من db/126.
-- الحل: تأهيل العمود باسم الجدول (chess_rooms.code) عشان مفيش غموض.
-- ============================================================

BEGIN;

create or replace function public.chess_room_create(
  p_category text, p_initial_seconds int, p_increment_seconds int, p_rated boolean, p_opponent uuid default null
)
returns table (room_id uuid, code text)
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  new_code text;
  rid uuid;
begin
  if uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_category not in ('bullet','blitz','rapid','classical') then raise exception 'BAD_CATEGORY'; end if;
  if p_initial_seconds is null or p_initial_seconds < 30 or p_initial_seconds > 5400
     or p_increment_seconds is null or p_increment_seconds < 0 or p_increment_seconds > 60 then
    raise exception 'BAD_TIME';
  end if;
  if p_opponent is not null and p_opponent = uid then raise exception 'BAD_OPPONENT'; end if;

  -- كود قصير فريد (٦ حروف) — ⚠️ العمود متأهل باسم الجدول (غموض code)
  loop
    new_code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    exit when not exists (select 1 from public.chess_rooms cr where cr.code = new_code);
  end loop;

  insert into public.chess_rooms (code, host, guest, category, initial_seconds, increment_seconds, rated)
  values (new_code, uid, p_opponent, p_category, p_initial_seconds, p_increment_seconds, p_rated)
  returning id into rid;

  return query select rid, new_code;
end;
$$;

revoke all on function public.chess_room_create(text, int, int, boolean, uuid) from public, anon;
grant execute on function public.chess_room_create(text, int, int, boolean, uuid) to authenticated;

COMMIT;
