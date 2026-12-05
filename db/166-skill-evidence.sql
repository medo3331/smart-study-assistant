-- db/161-skill-evidence.sql — Phase 9 (S1): أدلة المهارة + الكاتب الموحد للإتقان
-- ============================================================================
-- الهدف:
--   `skill_evidence` — سجل أدلة append-only لأداء الطالب الفعلي (نتائج مصححة
--   سيرفر-سايد)، و`refresh_user_skill_mastery` — الكاتب الموحد الوحيد لـ
--   `user_weaknesses` (إعادة بناء evidence-weighted من الأدلة، idempotent).
--
-- العقد الأمني (نفس عقد Phase 2 الموثق في db/phase2-diagnostic-security.sql):
--   1. أي دليل مصدره سيرفر فقط: is_correct/score يُحسب في كود السيرفر من
--      بنك الأسئلة/المحاولة المحفوظة — العميل لا يرسل mastery ولا correct.
--   2. RLS على skill_evidence: SELECT للمالك فقط. **لا أي سياسة كتابة
--      للـ authenticated** — الكتابة عبر service-role أو الـ RPC
--      (security definer) بنمط db/phase4-diagnostic-answers-write-lockdown.sql.
--   3. الإتقان التراكمي = sum(correct) / sum(attempts) على كل الأدلة —
--      نفس صيغة evidence-weighted المثبتة في lib/diagnostic-mastery.ts
--      (updateTopicMastery) وليس "آخر جلسة".
--
-- ⚠️ ملاحظة إصدار (مقصودة — تحتاج مقارنة قبل/بعد على staging):
--   هذا الـ RPC يوحّد دلالة `user_weaknesses.mastery_level` التي كان يكتبها
--   مسار الامتحان سابقًا كنسبة **آخر جلسة فقط** (app/api/exam-sessions/[id]/
--   answers/route.ts قبل Phase 9) إلى **قيمة تراكمية** من كل الأدلة. قيم
--   المواضيع الموجودة مسبقًا تتغير بعد أول تسليم جديد لمسار أدلة. انشر
--   release note ونفّذ مقارنة قبل/بعد (SELECT على user_weaknesses قبل وبعد
--   أول deploy) قبل الإطلاق.
--
-- ROLLBACK (كل الخطوات مستقلة وغير هادمة):
--   drop function if exists public.refresh_user_skill_mastery(uuid);
--   drop function if exists public.record_skill_evidence(
--     uuid, text, uuid, text, int, int, uuid, text, int);
--   drop table if exists public.skill_evidence;
--   (استعادة مسار الكتابة اليدوي القديم في exam-sessions إن لزم — كود فقط.)
-- ============================================================================

create table if not exists public.skill_evidence (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles(id) on delete cascade,
  -- اسم الموضوع — مصدره سيرفر فقط (diagnostic_topics.name / study_days.topic /
  -- عنوان الجزء من بنك الأسئلة المحفوظ). لا يُقبل أبدًا من مدخلات العميل.
  topic_name    text not null,
  subject_id    uuid references public.subjects(id) on delete set null,
  -- معرف المجال التدريسي من TEACHING_DOMAIN_IDS (اختياري — الربط بالسجل
  -- المفتوح في lib/ai/teaching-domains.ts).
  domain        text,
  evidence_type text not null check (evidence_type in
    ('diagnostic', 'exam', 'lesson_quiz', 'chat_quiz', 'coding_exercise')),
  -- معرف المصدر (جلسة تشخيص / محاولة كويز / جلسة امتحان) — مع unique scope
  -- أدناه يمنع تسجيل نفس الدليل مرتين (idempotency على مستوى الدليل).
  source_id     uuid not null,
  attempts      integer not null check (attempts >= 0),
  correct       integer not null check (correct >= 0 and correct <= attempts),
  -- صعوبة الدليل 1..5 — تملؤها Phase 8 لتمارين Coding؛ nullable اليوم.
  difficulty    integer check (difficulty is null or difficulty between 1 and 5),
  created_at    timestamptz not null default now(),
  unique (user_id, evidence_type, source_id, topic_name)
);

comment on table public.skill_evidence is
  'Phase 9 — append-only per-student evidence of graded performance. Server-scored sources only; authenticated has SELECT on own rows and NO write path. user_weaknesses is the derived aggregate (refresh_user_skill_mastery).';

create index if not exists idx_skill_evidence_user_topic
  on public.skill_evidence (user_id, lower(topic_name));
create index if not exists idx_skill_evidence_user_type
  on public.skill_evidence (user_id, evidence_type);

-- ---------------------------------------------------------------------------
-- RLS — ملكية صارمة لكل طالب، لا مشاركة بين الطلاب، لا كتابة من العميل.
-- ---------------------------------------------------------------------------
alter table public.skill_evidence enable row level security;

drop policy if exists "skill_evidence: owner reads" on public.skill_evidence;
create policy "skill_evidence: owner reads"
  on public.skill_evidence for select
  using (auth.uid() = user_id);

-- قصد صريح: لا توجد أي policy for insert/update/delete للـ authenticated —
-- رفض افتراضي. الكتابة فقط عبر service-role (يتجاوز RLS) أو الـ RPC أدناه.

revoke all on public.skill_evidence from authenticated;
grant select on public.skill_evidence to authenticated;
grant all on public.skill_evidence to service_role;

-- ---------------------------------------------------------------------------
-- RPC 1 — record_skill_evidence: بوابة الكتابة الوحيدة من كود التطبيق.
-- ---------------------------------------------------------------------------
-- security definer لأن الجدول مغلق الكتابة على الـ authenticated. يتحقق من
-- الملكية (auth.uid() = p_user) أو يسمح لـ service-role (مسار الامتحان
-- يستخدم admin client حيث auth.uid() null). يطبع الموضوع ويقبله فقط إن كان
-- حقيقيًا (يرفض «عام»/«general» — ليست موضوعات يُدرَّس منها، نفس استبعاد
-- مسار الامتحان الموجود). ON CONFLICT DO NOTHING ⇒ إعادة المحاولة no-op.

create or replace function public.record_skill_evidence(
  p_user         uuid,
  p_evidence_type text,
  p_source_id    uuid,
  p_topic        text,
  p_attempts     integer,
  p_correct      integer,
  p_subject_id   uuid default null,
  p_domain       text default null,
  p_difficulty   integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_topic text;
begin
  -- الملكية: صاحب الدليل نفسه (عبر RLS session) أو service-role.
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role'
     and (auth.uid() is null or auth.uid() <> p_user) then
    raise exception 'evidence_not_yours' using errcode = '42501';
  end if;

  if p_evidence_type not in
    ('diagnostic', 'exam', 'lesson_quiz', 'chat_quiz', 'coding_exercise') then
    raise exception 'unknown_evidence_type' using errcode = '22023';
  end if;

  v_topic := lower(btrim(coalesce(p_topic, '')));
  if v_topic in ('', 'عام', 'general', 'مراجعة عامة') or length(v_topic) < 2 then
    raise exception 'not_a_real_topic' using errcode = '22023';
  end if;

  if p_attempts is null or p_attempts < 0
     or p_correct is null or p_correct < 0 or p_correct > p_attempts then
    raise exception 'invalid_counts' using errcode = '22023';
  end if;

  insert into public.skill_evidence
    (user_id, topic_name, subject_id, domain, evidence_type,
     source_id, attempts, correct, difficulty)
  values
    (p_user, v_topic, p_subject_id, nullif(btrim(coalesce(p_domain, '')), ''),
     p_evidence_type, p_source_id, p_attempts, p_correct,
     p_difficulty)
  on conflict (user_id, evidence_type, source_id, topic_name)
  do nothing;

  return jsonb_build_object('recorded', true, 'topic', v_topic);
end;
$$;

comment on function public.record_skill_evidence(uuid, text, uuid, text, integer, integer, uuid, text, integer) is
  'Phase 9 — the ONLY app-code writer for skill_evidence. Ownership-checked, validates counts (0 <= correct <= attempts), normalizes the topic, idempotent via ON CONFLICT. Mastery itself is NOT written here.';

revoke all on function public.record_skill_evidence(uuid, text, uuid, text, integer, integer, uuid, text, integer) from public;
-- M1 (مراجعة ما قبل Staging): لا EXECUTE للمصادَقين أبدًا — منح authenticated
-- كان يسمح لأي طالب باستدعاء الـ RPC مباشرة بـ correct=attempts وsource_id
-- عشوائي (تزوير أدلة الإتقان يتجاوز "server-scored only"). الكتابة الآن من
-- مسارات السيرفر عبر service_role حصرًا؛ كل مسار يثبت ملكية الجلسة/المحاولة
-- بعميل المستخدم قبل الاستدعاء (بلا عميل مستخدم للكتابة إطلاقًا).
revoke execute on function public.record_skill_evidence(uuid, text, uuid, text, integer, integer, uuid, text, integer) from authenticated;
-- anon صريحًا أيضًا (يتطلب المستخدم): PUBLIC يغطيها ضمنيًا، والسحب الثلاثي
-- الصريح (public/anon/authenticated) يجعل القصد غير قابل للسوء تأويلًا.
revoke execute on function public.record_skill_evidence(uuid, text, uuid, text, integer, integer, uuid, text, integer) from anon;
grant execute on function public.record_skill_evidence(uuid, text, uuid, text, integer, integer, uuid, text, integer) to service_role;

-- ---------------------------------------------------------------------------
-- RPC 2 — refresh_user_skill_mastery: الكاتب الموحد الوحيد لـ user_weaknesses.
-- ---------------------------------------------------------------------------
-- يعيد بناء الإتقان من سجل الأدلة (المصدر) لا يزيده عليه — "safe to run
-- twice, self-healing" بنفس فلسفة refresh_topic_mastery المثبتة.
-- الصيغة: mastery = sum(correct) / sum(attempts) عبر كل الأدلة للموضوع
-- (مقيد بـ user + subject) — تراكمية evidence-weighted.

create or replace function public.refresh_user_skill_mastery(
  p_user uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user  uuid;
  v_count integer := 0;
begin
  v_user := coalesce(p_user, auth.uid());

  if v_user is null then
    raise exception 'user_required' using errcode = '22023';
  end if;

  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role'
     and (auth.uid() is null or auth.uid() <> v_user) then
    raise exception 'mastery_not_yours' using errcode = '42501';
  end if;

  -- 1) صف فارغ لكل (موضوع، مادة) لها أدلة — conflict على الفهرس الفريد
  --    user_weaknesses_unique_scope (نفس تعبيراته بالضبط).
  insert into public.user_weaknesses
    (user_id, subject_id, topic_name, error_count, mastery_level)
  select
    v_user,
    e.subject_id,
    min(e.topic_name),   -- الشكل المحفوظ الأول يبقى الاسم المعروض
    0,
    0
  from public.skill_evidence e
  where e.user_id = v_user
  group by e.subject_id, lower(e.topic_name)
  on conflict (user_id, coalesce(subject_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(topic_name))
  do nothing;

  -- 2) إعادة البناء من الأدلة — تراكمي عبر كل المصادر.
  update public.user_weaknesses u
  set attempts      = agg.attempts,
      correct       = agg.correct,
      error_count   = agg.attempts - agg.correct,
      mastery_level = case
                        when agg.attempts > 0
                        then least(1, greatest(0, agg.correct::numeric / agg.attempts))
                        else 0
                      end,
      updated_at    = now()
  from (
    select
      e.subject_id,
      lower(e.topic_name)        as topic_key,
      sum(e.attempts)::integer   as attempts,
      sum(e.correct)::integer    as correct
    from public.skill_evidence e
    where e.user_id = v_user
    group by e.subject_id, lower(e.topic_name)
  ) agg
  where u.user_id = v_user
    and coalesce(u.subject_id, '00000000-0000-0000-0000-000000000000'::uuid)
        = coalesce(agg.subject_id, '00000000-0000-0000-0000-000000000000'::uuid)
    and lower(u.topic_name) = agg.topic_key;

  get diagnostics v_count = row_count;

  return jsonb_build_object('user_id', v_user, 'topics_refreshed', v_count);
end;
$$;

comment on function public.refresh_user_skill_mastery(uuid) is
  'Phase 9 — the SINGLE writer of user_weaknesses mastery. Rebuilds the cumulative evidence-weighted aggregate (sum correct / sum attempts) from skill_evidence — the audit trail. Idempotent: safe to run twice, self-healing if the cache drifts. NOTE: mastery_level semantics changed from last-session-percent (old exam path) to cumulative — see release note in db/161-skill-evidence.sql.';

revoke all on function public.refresh_user_skill_mastery(uuid) from public;
grant execute on function public.refresh_user_skill_mastery(uuid) to authenticated;
grant execute on function public.refresh_user_skill_mastery(uuid) to service_role;
