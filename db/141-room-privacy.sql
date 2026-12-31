-- =====================================================================
-- MAGICLY — Community C41: خصوصية غرف المذاكرة
-- رسايل الغرفة: لأعضاء الغرفة فقط (مش أي مسجّل يشوفها)
-- (قايمة الأعضاء والجلسات سيبناها للعدّادات في قائمة الغرف العامة)
-- =====================================================================

-- دالة آمنة (security definer) — من غير recursion في الـRLS
create or replace function public.is_room_member(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.study_room_members
    where room_id = p_room_id and user_id = auth.uid()
  );
$$;

revoke all on function public.is_room_member(uuid) from public;
grant execute on function public.is_room_member(uuid) to authenticated;

-- رسايل الغرفة: أعضاء الغرفة فقط
drop policy if exists "messages_select_authed" on public.study_room_messages;
create policy "messages_select_members" on public.study_room_messages
  for select to authenticated using (public.is_room_member(room_id));
