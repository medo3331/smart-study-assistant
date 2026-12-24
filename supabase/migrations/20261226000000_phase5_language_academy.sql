-- ============================================================================
-- Magicly — Phase 5 Language Academy: CEFR placement + vocab SRS + attempts
-- (CANONICAL, IDEMPOTENT — PROPOSED, NOT APPLIED. Run manually after review.)
--
-- هذا الملف هو النسخة القابلة للنشر Canonical لأكاديمية اللغة (MVP):
--   1. language_academy_profiles — مستوى CEFR (A1..C2) + هدف الطالب.
--   2. language_vocab_cards     — حالة Leitner SRS لكل كلمة (jsonb، نفس شكل
--                                  lib/lesson/srs.ts: {cards, updatedAt}).
--   3. language_academy_attempts — سجل المحاولات (idempotency source_id لأدلة
--                                  skill_evidence + عدّاد تصحيحات الكتابة).
--
-- القواعد الأمنية (نفس عقد db/164 و migration Phase 4):
--   1. جميع الجداول owner-scoped: RLS صارم، قراءة للمالك فقط
--      (auth.uid() = user_id)، **لا سياسات INSERT/UPDATE/DELETE للعملاء** —
--      الرفض الافتراضي؛ الكتابة service role فقط من الراوتات.
--   2. REVOKE صريح شامل من PUBLIC + anon + authenticated قبل GRANT
--      (بما فيه TRUNCATE الذي لا تقيّده RLS).
--   3. الأدلة الحتمية (grammar/reading/listening/speaking) تُسجَّل عبر
--      record_skill_evidence بـ evidence_type="lesson_quiz" و
--      domain="language_academy" — source_id = attempt id (idempotent).
--      المراجعة الذاتية للمفردات (known/unknown) **لا تُسجَّل كدليل** — ليست
--      server-scored؛ تقدم الكتابة (تصحيح AI) بلا درجة حتمية ⇒ measured=false
--      ونسبة تقدم null (لا أرقام مخترَعة).
--
-- Idempotency: CREATE TABLE/INDEX IF NOT EXISTS، DROP POLICY IF EXISTS قبل
-- CREATE POLICY.
--
-- ROLLBACK (خطوات مستقلة وغير هادمة):
--   drop table if exists public.language_academy_attempts;
--   drop table if exists public.language_vocab_cards;
--   drop table if exists public.language_academy_profiles;
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- language_academy_profiles — مستوى CEFR والهدف (صف واحد لكل طالب).
-- ----------------------------------------------------------------------------

create table if not exists public.language_academy_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  cefr_level text not null check (cefr_level in ('A1','A2','B1','B2','C1','C2')),
  goal text not null default 'general'
    check (goal in ('general','travel','work','exam','conversation')),
  target_language text not null default 'en' check (target_language in ('en')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.language_academy_profiles is
  'Language Academy — مستوى CEFR والهدف. قراءة owner-only؛ الكتابة service role فقط (من /api/language-academy/placement).';

alter table public.language_academy_profiles enable row level security;

drop policy if exists "language_profiles_owner_read" on public.language_academy_profiles;
create policy "language_profiles_owner_read" on public.language_academy_profiles
  for select to authenticated using (auth.uid() = user_id);

-- REVOKE صريح شامل: PUBLIC (الدور الافتراضي) + anon + authenticated —
-- قبل GRANT، بما فيه TRUNCATE اللي لا تقيّده RLS.
revoke all on public.language_academy_profiles from public;
revoke all on public.language_academy_profiles from anon;
revoke all on public.language_academy_profiles from authenticated;
grant select on public.language_academy_profiles to authenticated;
grant all on public.language_academy_profiles to service_role;
-- لا سياسات INSERT/UPDATE/DELETE ⇒ الرفض الافتراضي؛ الكتابة service role فقط.

-- ----------------------------------------------------------------------------
-- language_vocab_cards — حالة Leitner SRS لكل كلمة (PK: user_id + word).
-- ----------------------------------------------------------------------------

create table if not exists public.language_vocab_cards (
  user_id uuid not null references auth.users(id) on delete cascade,
  word text not null,
  -- نفس شكل lib/lesson/srs.ts SrsState: { cards: { [cardKey]: {box,due,lastAt,lastResult} }, updatedAt }
  srs jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, word)
);

comment on table public.language_vocab_cards is
  'Language Academy — حالة مراجعة Leitner لمفردات الطالب. قراءة owner-only؛ الكتابة service role فقط (من /api/language-academy/vocab).';

alter table public.language_vocab_cards enable row level security;

drop policy if exists "language_vocab_owner_read" on public.language_vocab_cards;
create policy "language_vocab_owner_read" on public.language_vocab_cards
  for select to authenticated using (auth.uid() = user_id);

revoke all on public.language_vocab_cards from public;
revoke all on public.language_vocab_cards from anon;
revoke all on public.language_vocab_cards from authenticated;
grant select on public.language_vocab_cards to authenticated;
grant all on public.language_vocab_cards to service_role;

-- ----------------------------------------------------------------------------
-- language_academy_attempts — سجل المحاولات (أدلة + عدّاد كتابة).
-- ----------------------------------------------------------------------------

create table if not exists public.language_academy_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  skill text not null check (skill in ('grammar','reading','listening','speaking','writing','vocabulary')),
  -- معرّف التمرين/الجملة من البنك المحلي (سيرفر-فقط): gr-a2-1، sp-b1-1، ...
  source_key text not null default '',
  -- null للكتابة (بلا درجة حتمية) — measured=false ⇒ لا تدخل في نسب الإتقان.
  correct boolean,
  measured boolean not null default true,
  created_at timestamptz not null default now()
);

comment on table public.language_academy_attempts is
  'Language Academy — سجل محاولات التمارين الحتمية وتصحيح الكتابة. source_id للأدلة (idempotent). قراءة owner-only؛ الكتابة service role فقط.';

create index if not exists language_attempts_user_day_idx
  on public.language_academy_attempts (user_id, created_at desc);
create index if not exists language_attempts_user_skill_idx
  on public.language_academy_attempts (user_id, skill);

alter table public.language_academy_attempts enable row level security;

drop policy if exists "language_attempts_owner_read" on public.language_academy_attempts;
create policy "language_attempts_owner_read" on public.language_academy_attempts
  for select to authenticated using (auth.uid() = user_id);

revoke all on public.language_academy_attempts from public;
revoke all on public.language_academy_attempts from anon;
revoke all on public.language_academy_attempts from authenticated;
grant select on public.language_academy_attempts to authenticated;
grant all on public.language_academy_attempts to service_role;
-- لا سياسات كتابة للعملاء (منع تزوير أدلة الإتقان عبر REST).

commit;
