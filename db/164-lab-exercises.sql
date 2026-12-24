-- ===========================================================================
-- Magicly — Phase 8 Coding Lab: lab_exercises + lab_attempts
-- (PROPOSED, NOT APPLIED — Run manually after review. Do not auto-apply.)
-- نفس نمط 20260426_incidents.sql: ملف مراجعة فقط — لا SQL على أي قاعدة حقيقية
-- في هذه الجولة.
--
-- القواعد الأمنية:
--   1. test_cases وhints **سيرفر-فقط**: تُقرأ عبر service role في مسارات
--      app/api/lab/run وapp/api/lab/hint، ولا تغادر السيرفر أبدًا
--      (نمط lesson_quiz_attempts: العميل يرسل كوده فقط والدرجة تُحسب سيرفرًا).
--   2. lab_attempts ملكية owner-only — RLS صارم.
--   3. lab_exercises للقراءة للمسجّلين فقط، والكتابة عبر service role فقط
--      (لا سياسات INSERT/UPDATE/DELETE ⇒ deny افتراضيًا).
--   4. domain_id سلسلة مفتوحة تُطابق TEACHING_DOMAIN_IDS في
--      lib/ai/teaching-domains.ts (سجل مفتوح — بلا FK عمدًا).
-- ===========================================================================

CREATE TABLE IF NOT EXISTS lab_exercises (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  domain_id TEXT,
  topic_name TEXT NOT NULL,
  difficulty SMALLINT NOT NULL CHECK (difficulty >= 1 AND difficulty <= 5),
  language TEXT NOT NULL CHECK (language IN ('python', 'javascript', 'java', 'cpp', 'c')),
  title TEXT NOT NULL,
  brief TEXT,
  starter_code TEXT,
  -- سيرفر-فقط: [{name, stdin?, expectedStdout?, expectExitCode?, hidden?}]
  test_cases JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- سيرفر-فقط: تلميحات متدرجة ["المستوى 1", "المستوى 2", ...]
  hints JSONB NOT NULL DEFAULT '[]'::jsonb,
  source TEXT NOT NULL DEFAULT 'curated' CHECK (source IN ('curated', 'template', 'llm')),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE lab_exercises IS 'Phase 8 Coding Lab — تمارين برمجة. test_cases/hints سيرفر-فقط عبر service role؛ قراءة المناخ العام للمسجلين فقط.';
COMMENT ON COLUMN lab_exercises.test_cases IS 'حالات الاختبار مع المخرجات المتوقعة — لا تُرسل للعميل أبدًا (buildClientExercise يسقطها).';
COMMENT ON COLUMN lab_exercises.hints IS 'تلميحات متدرجة — تُقدَّم مستوى-مستوى عبر /api/lab/hint؛ العميل يرى العدد فقط.';

-- منع تكرار نفس التمرين (نفس الموضوع واللغة والصعوبة) — يدعم seed idempotent.
CREATE UNIQUE INDEX IF NOT EXISTS lab_exercises_unique_variant
  ON lab_exercises (topic_name, language, difficulty);

CREATE INDEX IF NOT EXISTS lab_exercises_domain_idx ON lab_exercises (domain_id, difficulty);

ALTER TABLE lab_exercises ENABLE ROW LEVEL SECURITY;

-- قراءة التمارين: للمسجّلين فقط (المختبر ليس للزوار).
DROP POLICY IF EXISTS "lab_exercises_read_authenticated" ON lab_exercises;
CREATE POLICY "lab_exercises_read_authenticated" ON lab_exercises
  FOR SELECT
  TO authenticated
  USING (true);

-- 🔒 M2 + Phase 4 hardening: REVOKE صريح — الصلاحيات الافتراضية في Supabase
-- تمنح authenticated كل شيء شامل TRUNCATE الذي لا تقيّمه سياسات RLS
-- (نفس درس phase4-write-lockdown). الكتابة service_role فقط.
--
-- ⚠️ Phase 4 (M1): الـ GRANT على مستوى الجدول كان يكشف العمودين JSONB
--    test_cases/hints. استُبدل بمنح **عمودي** على الأعمدة الآمنة فقط —
--    test_cases/hints يبقيان service-role-only. النسخة الـ Canonical
--   Authority: supabase/migrations/20261225000000_phase4_lab_academy.sql
--    (هذا الملف المؤرشف مُحدث للاتساق، ولا يُعدُّ بديلاً عنها).
REVOKE ALL ON lab_exercises FROM public;
REVOKE ALL ON lab_exercises FROM anon;
REVOKE ALL ON lab_exercises FROM authenticated;
GRANT SELECT (id, domain_id, topic_name, difficulty, language, title, brief,
              starter_code, source, version, created_at)
  ON lab_exercises TO authenticated;
GRANT ALL ON lab_exercises TO service_role;

-- لا سياسات INSERT/UPDATE/DELETE ⇒ الرفض الافتراضي؛ الكتابة عبر service role فقط.

-- ---------------------------------------------------------------------------
-- lab_attempts — أدلة الإتقان (تغذي Phase 9): نتائج تنفيذ فعلية فقط.
-- «فهمت» لا يكتب صفًا هنا أبدًا — الصف يُكتب حصرًا من تنفيذ عند المزود.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS lab_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  exercise_id UUID NOT NULL REFERENCES lab_exercises(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  run_status TEXT NOT NULL CHECK (run_status IN ('ok', 'compile_error', 'runtime_error', 'timeout', 'provider_error')),
  tests_total INTEGER NOT NULL DEFAULT 0,
  tests_passed INTEGER NOT NULL DEFAULT 0,
  passed BOOLEAN NOT NULL DEFAULT false,
  hints_used SMALLINT NOT NULL DEFAULT 0,
  exec_ms INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE lab_attempts IS 'Phase 8 — أدلة إتقان فعلية من تنفيذ كود معزول. مصدر Phase 9 لقياس الإتقان (أدلة لا أقوال).';

CREATE INDEX IF NOT EXISTS lab_attempts_user_day_idx ON lab_attempts (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS lab_attempts_user_exercise_idx ON lab_attempts (user_id, exercise_id);

ALTER TABLE lab_attempts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "lab_attempts_select_owner" ON lab_attempts;
CREATE POLICY "lab_attempts_select_owner" ON lab_attempts
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

-- الكتابة (INSERT/UPDATE) بلا أي سياسة ⇒ رفض افتراضي للعملاء.
-- الصف يُكتب حصرًا من مسار التنفيذ عبر service role (createServiceClient) —
-- منع تزوير أدلة الإتقان مباشرة عبر REST (مراجعة تكامل الجولة الثانية).
DROP POLICY IF EXISTS "lab_attempts_insert_owner" ON lab_attempts;
DROP POLICY IF EXISTS "lab_attempts_update_owner" ON lab_attempts;

-- 🔒 M2 + Phase 4: نفس حزام الأمان — REVOKE صريح شامل TRUNCATE وPUBLIC
-- (الصلاحيات الافتراضية تمنحه للـ authenticated ولا تقيّده RLS)، والمسجّل
-- يقرأ محاولاته فقط عبر سياسة الملكية أعلاه (لا أعمدة سرية في lab_attempts —
-- كود الطالب بياناته هو). الكتابة service_role صريحة.
REVOKE ALL ON lab_attempts FROM public;
REVOKE ALL ON lab_attempts FROM anon;
REVOKE ALL ON lab_attempts FROM authenticated;
GRANT SELECT ON lab_attempts TO authenticated;
GRANT ALL ON lab_attempts TO service_role;
