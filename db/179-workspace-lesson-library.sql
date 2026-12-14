-- ============================================================================
-- مكتبة مساحة العمل — درس حقيقي لكل ملف/محاضرة (توحيد ستوديو الدرس)
-- التاريخ: ٢٠٢٦-١٢
--
-- شغّله في Supabase → SQL Editor. آمن للتكرار (add column if not exists).
--
-- الفكرة: ستوديو درس الخطة كله مخزّن في lesson_content ومرتبط بمفتاح أجنبي
-- بجدول study_days — فتوحيد «مساحة الدرس» للملفات والمحاضرات معناه إن كل
-- ملف/محاضرة يبقى له «درس ظل» حقيقي في نفس الجداول (داخل مكتبة مخفية:
-- study_configs بـ category = 'مكتبة مساحة العمل (داخلية)' — بتتفلتر من
-- قوائم الكورسات والداشبورد في الكود).
--
-- اللي بيضيفه:
--   materials.workspace_day_id — الدرس الظل المرتبط بالملف (null = لسه).
--   lectures.workspace_day_id  — الدرس الظل المرتبط بالمحاضرة (null = لسه).
--
-- ملاحظات:
--   • on delete set null: لو حذف الدرس، الملف يفضل موجود ويقدر يعمل درس جديد.
--   • فهرس فريد جزئي: ملف/محاضرة واحدة ⇐ درس ظل واحد.
--   • مفيش policies إضافية — RLS الجداول بيغطي الأعمدة الجديدة تلقائيًا.
--   • دروس المكتبة xp_reward = 0 (بدون XP — قرار المستخدم)، وبتتفتح دايمًا
--     عبر صف في study_day_unlocks (cost_paid = 0) عشان القفل التسلسلي.
-- ============================================================================

alter table public.materials
  add column if not exists workspace_day_id uuid
  references public.study_days (id) on delete set null;

alter table public.lectures
  add column if not exists workspace_day_id uuid
  references public.study_days (id) on delete set null;

create unique index if not exists materials_workspace_day_unique
  on public.materials (workspace_day_id)
  where workspace_day_id is not null;

create unique index if not exists lectures_workspace_day_unique
  on public.lectures (workspace_day_id)
  where workspace_day_id is not null;

comment on column public.materials.workspace_day_id is
  'درس الظل في study_days (مكتبة مساحة العمل المخفية) — مفتاح تجربة ستوديو الدرس الموحدة للملفات.';

comment on column public.lectures.workspace_day_id is
  'درس الظل في study_days (مكتبة مساحة العمل المخفية) — مفتاح تجربة ستوديو الدرس الموحدة للمحاضرات الصوتية.';

-- ============================================================================
-- إضافة (بعد الاختبار الفعلي):
--   ١) trigger أرضية الـ XP (trg_normalize_study_day_xp → normalize_study_day_xp)
--      كان بيرفع xp_reward = 0 لـ 150 — دروس المكتبة بدون XP بالتعريف،
--      فبناستثني configs المكتبة من الأرضية.
--   ٢) study_day_unlocks مفيهوش سياسة INSERT (الفتح المبكر عبر unlock_study_day
--      وبيتمنّ ١٥٠ XP) — فمحتاجين RPC security definer مخصوصة تفتح دروس
--      المكتبة ببلاش (cost_paid = 0) بعد التحقق من الملكية والتصنيف.
-- ============================================================================

create or replace function public.normalize_study_day_xp()
returns trigger
language plpgsql
as $function$
begin
  -- دروس مكتبة مساحة العمل بدون XP — استثناء صريح من أرضية ١٥٠ (قرار المستخدم).
  if exists (
    select 1 from public.study_configs c
    where c.id = new.config_id
      and c.category = 'مكتبة مساحة العمل (داخلية)'
  ) then
    new.xp_reward := greatest(coalesce(new.xp_reward, 0), 0);
    return new;
  end if;

  -- أرضية ١٥٠ العادية: المذاكرة لازم تكون أعلى عائد. الرقم الأعلى مقبول،
  -- الأقل بيترفع. السقف في complete_study_day (٥٠٠).
  if new.xp_reward is null or new.xp_reward < 150 then
    new.xp_reward := 150;
  end if;
  return new;
end;
$function$;

create or replace function public.grant_workspace_library_unlock(p_day_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public', 'pg_catalog'
as $function$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'grant_workspace_library_unlock: not authenticated';
  end if;
  if p_day_id is null then
    raise exception 'grant_workspace_library_unlock: day required';
  end if;
  if not exists (
    select 1
    from public.study_days d
    join public.study_configs c on c.id = d.config_id
    where d.id = p_day_id
      and d.user_id = v_uid
      and c.user_id = v_uid
      and c.category = 'مكتبة مساحة العمل (داخلية)'
  ) then
    raise exception 'grant_workspace_library_unlock: day is not a workspace library lesson';
  end if;

  insert into public.study_day_unlocks (user_id, day_id, cost_paid)
  values (v_uid, p_day_id, 0)
  on conflict (user_id, day_id) do nothing;
end;
$function$;

revoke all on function public.grant_workspace_library_unlock(uuid) from public;
grant execute on function public.grant_workspace_library_unlock(uuid) to authenticated;
