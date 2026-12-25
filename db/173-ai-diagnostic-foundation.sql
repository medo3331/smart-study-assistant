-- ============================================================================
-- db/173 — AI Diagnostic Foundation (تشخيص AI لكل مادة)
-- ============================================================================
-- WHY A SEPARATE TABLE (not past_exam_questions):
--   The exam bank's documented contract is "official / curated / verified
--   only" (see db/diagnostic-question-bank-foundation.sql header and
--   past_exam_answers comment: "OFFICIAL / CURATED only (NOT AI-generated)").
--   Injecting AI-generated questions into past_exam_questions would break
--   that contract and pollute /exams and every count built on the bank.
--   AI diagnostics are grounded in the STUDENT'S OWN lectures, so they live
--   in their own tables with their own scoring path.
--
-- GROUNDING RULE:
--   A session records which lectures it was generated from (source_lecture_ids
--   + per-question source_lecture_id). Generation without lecture transcripts
--   is rejected at the API layer — no questions out of thin air.
--
-- ANSWER-KEY LOCKDOWN (same rule as the bank):
--   ai_diagnostic_questions holds correct_option_index and has NO user-facing
--   policies at all: the general role can neither SELECT nor INSERT. Only the
--   service role reads/writes it, and the answer key is compared exclusively
--   inside submit_ai_diagnostic_answers (security definer), which returns
--   is_correct for submitted answers only — the key never ships to the client.
--
-- MASTERY NOTE (deliberate V1 scope):
--   The bank diagnostic updates topic mastery via topic_id. AI diagnostics are
--   lecture-grounded, not topic-bound, so V1 stores a per-question breakdown
--   in ai_diagnostic_sessions.result and does NOT touch the topic mastery
--   cache or the replanner. Wiring those in is a later, separate step.
--
-- Idempotent; additive only; no destructive changes.
-- ============================================================================

-- ── ١) الجلسات ──────────────────────────────────────────────────────────────
create table if not exists public.ai_diagnostic_sessions (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references auth.users (id) on delete cascade,
  -- نص حر عمداً: مواد خطط الامتحان نص حر (مثل "Cryptography") ومش في taxonomy
  -- subjects الرسمي. التشخيص الرسمي بيفضل على subjects.id كما هو.
  subject_name        text not null check (length(btrim(subject_name)) between 1 and 120),
  source_lecture_ids  jsonb not null default '[]'::jsonb, -- uuid[] كـ jsonb
  question_count      int not null default 8 check (question_count between 4 and 12),
  status              text not null default 'in_progress'
                        check (status in ('in_progress','completed','abandoned')),
  score               int,
  score_percentage    numeric(5,2),
  correct_count       int default 0,
  wrong_count         int default 0,
  -- تفصيل كل سؤال بعد التصحيح: [{question_id, selected_option_index, is_correct}]
  result              jsonb,
  started_at          timestamptz not null default now(),
  completed_at        timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists ai_diag_sessions_user_idx
  on public.ai_diagnostic_sessions (user_id, created_at desc);

alter table public.ai_diagnostic_sessions enable row level security;

drop policy if exists "ai_diag_sessions: user reads own" on public.ai_diagnostic_sessions;
create policy "ai_diag_sessions: user reads own"
  on public.ai_diagnostic_sessions for select
  using (user_id = auth.uid());

drop policy if exists "ai_diag_sessions: user creates own" on public.ai_diagnostic_sessions;
create policy "ai_diag_sessions: user creates own"
  on public.ai_diagnostic_sessions for insert
  with check (user_id = auth.uid());

-- لا سياسة UPDATE للمستخدم: status/Score بيتغيروا عبر الـRPC فقط
-- (security definer) — الطالب مايقدرش يعدّل نتيجته بإيده.

-- ── ٢) الأسئلة (بحمل مفتاح الإجابة — مغطاة بالكامل) ─────────────────────────
create table if not exists public.ai_diagnostic_questions (
  id                    uuid primary key default gen_random_uuid(),
  session_id            uuid not null references public.ai_diagnostic_sessions (id) on delete cascade,
  user_id               uuid not null references auth.users (id) on delete cascade,
  question_number       smallint not null,
  question_text         text not null check (length(btrim(question_text)) between 1 and 2000),
  options               jsonb not null,          -- string[] مع ٤ اختيارات
  correct_option_index  smallint not null check (correct_option_index between 0 and 3),
  explanation           text,                    -- يظهر بعد التصحيح فقط
  source_lecture_id     uuid references public.lectures (id) on delete set null,
  created_at            timestamptz not null default now(),
  unique (session_id, question_number)
);

create index if not exists ai_diag_questions_session_idx
  on public.ai_diagnostic_questions (session_id, question_number);

alter table public.ai_diagnostic_questions enable row level security;

-- ⚠️ مفيش أي policy هنا — مقصود. الجدول كله للـ service role فقط.
-- الـ RPC هو الباب الوحيد لقراءة الإجابات (داخل السيرفر).

-- ── ٣) التصحيح — security definer، الملكية من الجلسة مش من البراميتر ─────────
create or replace function public.submit_ai_diagnostic_answers(
  p_session_id uuid,
  p_answers    jsonb
)
  returns jsonb
  language plpgsql
  security definer
  set search_path to 'public', 'pg_temp'
as $fn$
declare
  v_user      uuid;
  v_status    text;
  v_correct   int := 0;
  v_total     int := 0;
  v_item      jsonb;
  v_qid       uuid;
  v_sel       smallint;
  v_ok        boolean;
  v_row       record;
  v_breakdown jsonb := '[]'::jsonb;
begin
  -- ١. الملكية: user_id من الجلسة، مش من البراميتر — مفيش انتحال.
  select s.user_id, s.status
    into v_user, v_status
  from public.ai_diagnostic_sessions s
  where s.id = p_session_id
    and s.user_id = auth.uid();

  if v_user is null then
    raise exception 'session_not_found_or_not_yours' using errcode = 'no_data_found';
  end if;
  if v_status <> 'in_progress' then
    raise exception 'session_already_closed' using errcode = 'object_not_in_prerequisite_state';
  end if;

  -- ٢. شكل الإجابات: مصفوفة non-empty من objects.
  if p_answers is null or jsonb_typeof(p_answers) <> 'array'
     or jsonb_array_length(p_answers) = 0 then
    raise exception 'answers_must_be_a_non_empty_array' using errcode = '22023';
  end if;

  -- ٣. التصحيح: مفتاح الإجابة يُقرأ هنا فقط ولا يخرج أبداً.
  for v_item in select value from jsonb_array_elements(p_answers)
  loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'each_answer_must_be_an_object' using errcode = '22023';
    end if;

    v_qid := (v_item ->> 'question_id')::uuid;
    v_sel := (v_item ->> 'selected_option_index')::smallint;

    if v_qid is null or v_sel is null then
      raise exception 'question_id_and_selected_option_index_required' using errcode = '22023';
    end if;

    select (q.correct_option_index = v_sel) as ok,
           q.question_number
      into v_row
    from public.ai_diagnostic_questions q
    where q.id = v_qid
      and q.session_id = p_session_id
      and q.user_id = auth.uid();

    if v_row.question_number is null then
      -- سؤال من جلسة تانية أو معرّف عشوائي ⇒ نتجاهله بدل ما نكسر الجلسة،
      -- لكن نحسبه غلط عشان ماينفعش تجاوب بأسئلة بره الجلسة وتكسب.
      v_ok := false;
    else
      v_ok := v_row.ok;
    end if;

    v_total := v_total + 1;
    if v_ok then v_correct := v_correct + 1; end if;

    v_breakdown := v_breakdown || jsonb_build_array(
      jsonb_build_object(
        'question_id', v_qid,
        'selected_option_index', v_sel,
        'is_correct', v_ok
      )
    );
  end loop;

  if v_total = 0 then
    raise exception 'no_valid_questions_in_session' using errcode = 'no_data_found';
  end if;

  -- ٤. النتيجة النهائية — جلسة واحدة تتقفل مرة واحدة (guard الحالة فوق).
  update public.ai_diagnostic_sessions s
     set status           = 'completed',
         score            = v_correct,
         score_percentage = round((v_correct::numeric / v_total) * 100, 2),
         correct_count    = v_correct,
         wrong_count      = v_total - v_correct,
         result           = v_breakdown,
         completed_at     = now(),
         updated_at       = now()
   where s.id = p_session_id
     and s.user_id = auth.uid()
     and s.status = 'in_progress';

  if not found then
    raise exception 'session_closed_concurrently' using errcode = 'object_not_in_prerequisite_state';
  end if;

  return jsonb_build_object(
    'score', v_correct,
    'total', v_total,
    'score_percentage', round((v_correct::numeric / v_total) * 100, 2),
    'correct_count', v_correct,
    'wrong_count', v_total - v_correct,
    'breakdown', v_breakdown
  );
end;
$fn$;

revoke all on function public.submit_ai_diagnostic_answers(uuid, jsonb) from public;
grant execute on function public.submit_ai_diagnostic_answers(uuid, jsonb) to authenticated;

-- ── ٤) توثيق ────────────────────────────────────────────────────────────────
comment on table public.ai_diagnostic_sessions is
  'AI diagnostic sessions grounded in the student''s own lectures. Subject is free text (exam-plan subjects are not in subjects taxonomy). Scored only via submit_ai_diagnostic_answers; V1 does not touch topic mastery or the replanner.';
comment on table public.ai_diagnostic_questions is
  'AI diagnostic questions WITH the answer key. No RLS policies by design: service role only; the key is compared exclusively inside submit_ai_diagnostic_answers and never returned to the client before scoring.';
comment on function public.submit_ai_diagnostic_answers(uuid, jsonb) is
  'Scores an in-progress AI diagnostic session for its owner. Reads the key server-side, closes the session once, and returns per-answer correctness only.';
