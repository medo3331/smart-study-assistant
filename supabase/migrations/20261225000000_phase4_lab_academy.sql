-- ============================================================================
-- Magicly — Phase 4 Programming Academy: Coding Lab schema + academy seed
-- (CANONICAL, IDEMPOTENT — PROPOSED, NOT APPLIED. Run manually after review.)
--
-- هذا الملف هو النسخة القابلة للنشر Canonical لمسار ممارسة أكاديمية البرمجة،
-- ويجمي المحتوى من db/164-lab-exercises.sql و db/165-lab-seed-loops.sql
-- (المقترحان المؤرشفان — لا يتم تعديلهما هنا).
--
-- القواعد الأمنية (نفس عقد db/164):
--   1. test_cases وhints **سيرفر-فقط**: تُقرأ عبر service role في
--      app/api/lab/run وapp/api/lab/hint، ولا تغادر السيرفر أبدًا
--      (buildClientExercise/buildClientRunSummary يسقطانها).
--   2. lab_attempts ملكية owner-only — RLS صارم، والكتابة service role فقط
--      (منع تزوير أدلة الإتقان عبر REST).
--   3. lab_exercises للقراءة للمسجّلين فقط؛ لا سياسات INSERT/UPDATE/DELETE
--      ⇒ رفض افتراضي؛ الكتابة service role فقط.
--   4. REVOKE صريح شامل (بما فيه TRUNCATE الذي لا تقيّده RLS) قبل GRANT.
--
-- Idempotency: CREATE TABLE/INDEX IF NOT EXISTS، DROP POLICY IF EXISTS قبل
-- CREATE POLICY، والبذور عبر ON CONFLICT DO NOTHING على المفتاح الفريد
-- (topic_name, language, difficulty).
--
-- البذور: تمارين loops من db/165 + تمارين أكاديمية Phase 4 للمواضيع
-- variables / input / conditions / functions / lists (Python) — أسماء
-- topic_name تحتوي مفاتيح labTopic في lib/academy/curriculum.ts حتى يجدها
-- LabPanel بالبحث عن الموضوع.
--
-- ROLLBACK (خطوات مستقلة وغير هادمة):
--   drop table if exists public.lab_attempts;
--   drop table if exists public.lab_exercises;
-- ============================================================================

begin;

create table if not exists public.lab_exercises (
  id uuid primary key default gen_random_uuid(),
  domain_id text,
  topic_name text not null,
  difficulty smallint not null check (difficulty >= 1 and difficulty <= 5),
  language text not null check (language in ('python', 'javascript', 'java', 'cpp', 'c')),
  title text not null,
  brief text,
  starter_code text,
  -- سيرفر-فقط: [{name, stdin?, expectedStdout?, expectExitCode?, hidden?}]
  test_cases jsonb not null default '[]'::jsonb,
  -- سيرفر-فقط: تلميحات متدرجة ["المستوى 1", "المستوى 2", ...]
  hints jsonb not null default '[]'::jsonb,
  -- عدّادات آمنة للعميل (بدون النصوص) — تُقرأ بصلاحية عمودية آمنة.
  tests_count integer not null default 0,
  hints_count integer not null default 0,
  source text not null default 'curated' check (source in ('curated', 'template', 'llm')),
  version integer not null default 1,
  created_at timestamptz not null default now()
);

comment on table public.lab_exercises is
  'Coding Lab — تمارين برمجة. test_cases/hints سيرفر-فقط عبر service role؛ قراءة للمسجلين فقط.';

-- للنسخ التي وُجد جدولها مسبقًا بدون عدّادات آمنة:
alter table public.lab_exercises add column if not exists tests_count integer not null default 0;
alter table public.lab_exercises add column if not exists hints_count integer not null default 0;

-- منع تكرار نفس التمرين — يدعم البذور idempotent.
create unique index if not exists lab_exercises_unique_variant
  on public.lab_exercises (topic_name, language, difficulty);
create index if not exists lab_exercises_domain_idx
  on public.lab_exercises (domain_id, difficulty);

alter table public.lab_exercises enable row level security;

drop policy if exists "lab_exercises_read_authenticated" on public.lab_exercises;
create policy "lab_exercises_read_authenticated" on public.lab_exercises
  for select to authenticated using (true);

-- 🔒 Phase 4 hardening (M1): لا SELECT على مستوى الجدول للمصادَقين — المنح
--    السابق على مستوى الجدول كان يكشف العمودين JSONB test_cases/hints.
--    المنح الآن **عمودي** على الأعمدة الآمنة فقط؛ test_cases/hints يبقيان
--    service-role-only. RLS السياسة أعلاه تقيّد الصفوف، وصلاحيات العمود
--    تقيّد الأعمدة.
revoke all on public.lab_exercises from public;
revoke all on public.lab_exercises from anon;
revoke all on public.lab_exercises from authenticated;
grant select (id, domain_id, topic_name, difficulty, language, title, brief,
              starter_code, tests_count, hints_count, source, version, created_at)
  on public.lab_exercises to authenticated;
grant all on public.lab_exercises to service_role;
-- لا سياسات INSERT/UPDATE/DELETE ⇒ الرفض الافتراضي؛ الكتابة service role فقط.

-- ----------------------------------------------------------------------------
-- lab_attempts — أدلة الإتقان (تغذي skill_evidence عبر coding_exercise):
-- نتائج تنفيذ فعلية فقط — «فهمت» لا يكتب صفًا هنا أبدًا.
-- ----------------------------------------------------------------------------

create table if not exists public.lab_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  exercise_id uuid not null references public.lab_exercises(id) on delete cascade,
  code text not null,
  run_status text not null check (run_status in ('ok', 'compile_error', 'runtime_error', 'timeout', 'provider_error')),
  tests_total integer not null default 0,
  tests_passed integer not null default 0,
  passed boolean not null default false,
  hints_used smallint not null default 0,
  exec_ms integer,
  created_at timestamptz not null default now()
);

comment on table public.lab_attempts is
  'Coding Lab — أدلة إتقان فعلية من تنفيذ كود معزول؛ مصدر skill_evidence (coding_exercise).';

create index if not exists lab_attempts_user_day_idx
  on public.lab_attempts (user_id, created_at desc);
create index if not exists lab_attempts_user_exercise_idx
  on public.lab_attempts (user_id, exercise_id);

alter table public.lab_attempts enable row level security;

drop policy if exists "lab_attempts_select_owner" on public.lab_attempts;
create policy "lab_attempts_select_owner" on public.lab_attempts
  for select to authenticated using (user_id = auth.uid());

-- الكتابة (INSERT/UPDATE) بلا أي سياسة ⇒ رفض افتراضي للعملاء.
-- الصف يُكتب حصرًا من مسار التنفيذ عبر service role (createServiceClient).
drop policy if exists "lab_attempts_insert_owner" on public.lab_attempts;
drop policy if exists "lab_attempts_update_owner" on public.lab_attempts;

revoke all on public.lab_attempts from public;
revoke all on public.lab_attempts from anon;
revoke all on public.lab_attempts from authenticated;
-- قراءة الصفوف المملوكة فقط عبر سياسة الملكية أعلاه (كود الطالب بياناته هو).
grant select on public.lab_attempts to authenticated;
grant all on public.lab_attempts to service_role;

-- ----------------------------------------------------------------------------
-- programming_academy_profiles — نتيجة اختبار تحديد المستوى المحفوظة (Phase 4).
-- الكتابة service-role فقط (لا سياسات INSERT/UPDATE/DELETE للمصادَقين)؛ القراءة
-- owner-only عبر RLS. العميل لا يكتب مستواه أبدًا — السيرفر يحفظه بعد التصحيح.
-- ----------------------------------------------------------------------------

create table if not exists public.programming_academy_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  level text not null check (level in ('beginner', 'elementary', 'intermediate')),
  starting_lesson_id text not null,
  updated_at timestamptz not null default now()
);

comment on table public.programming_academy_profiles is
  'Phase 4 — ملف أكاديمية البرمجة: مستوى التحديد المحفوظ وبداية المسار. كتابة service role فقط.';

alter table public.programming_academy_profiles enable row level security;

drop policy if exists "academy_profiles_owner_read" on public.programming_academy_profiles;
create policy "academy_profiles_owner_read" on public.programming_academy_profiles
  for select to authenticated using (user_id = auth.uid());

revoke all on public.programming_academy_profiles from public;
revoke all on public.programming_academy_profiles from anon;
revoke all on public.programming_academy_profiles from authenticated;
grant select on public.programming_academy_profiles to authenticated;
grant all on public.programming_academy_profiles to service_role;

-- ----------------------------------------------------------------------------
-- البذور — Python. كل تمرين: اختبار ظاهر + اختبار مخفي ضد الحل الصلب،
-- وثلاث تلميحات متدرجة. ON CONFLICT DO NOTHING ⇒ آمن لإعادة التشغيل.
-- ----------------------------------------------------------------------------

insert into public.lab_exercises (domain_id, topic_name, difficulty, language, title, brief, starter_code, test_cases, hints, source, version)
values
-- ── variables (أكاديمية Phase 4) ──
(
  'programming', 'variables-sum', 1, 'python',
  'مجموع رقمين',
  'اقرأ عددين a و b (كل رقم في سطر) واطبع مجموعهما.',
  'a = int(input())\nb = int(input())\nprint(__)',
  '[
    {"name": "sum-3-4", "stdin": "3\n4\n", "expectedStdout": "7"},
    {"name": "hidden-1", "stdin": "10\n20\n", "expectedStdout": "30", "hidden": true}
  ]'::jsonb,
  '[
    "اقرأ السطرين في متغيرين منفصلين قبل الجمع.",
    "input() ترجع نصًا — حوّلها بـ int() قبل الجمع.",
    "الحل: a = int(input()); b = int(input()); print(a + b)"
  ]'::jsonb,
  'curated', 1
),
-- ── input-output (أكاديمية Phase 4) ──
(
  'programming', 'input-greeting', 1, 'python',
  'رسالة ترحيب',
  'اقرأ اسمك من المدخل واطبع: Hello, <name>!',
  'name = input()\nprint(__)',
  '[
    {"name": "greet-ahmed", "stdin": "Ahmed\n", "expectedStdout": "Hello, Ahmed!"},
    {"name": "hidden-1", "stdin": "Sara\n", "expectedStdout": "Hello, Sara!", "hidden": true}
  ]'::jsonb,
  '[
    "input() ترجع النص كما هو — لا تحتاج int() هنا.",
    "استخدم f-string: f\"Hello, {name}!\" — انتبه لعلامة التعجب في النهاية.",
    "الحل: name = input(); print(f\"Hello, {name}!\")"
  ]'::jsonb,
  'curated', 1
),
-- ── conditions (أكاديمية Phase 4) ──
(
  'programming', 'conditions-even-odd', 2, 'python',
  'زوجي أم فردي',
  'اقرأ عددًا n واطبع even إذا كان زوجيًا وإلا odd.',
  'n = int(input())\nif n % __ == __:\n    print("even")\nelse:\n    print("odd")',
  '[
    {"name": "even-4", "stdin": "4\n", "expectedStdout": "even"},
    {"name": "hidden-1", "stdin": "7\n", "expectedStdout": "odd", "hidden": true}
  ]'::jsonb,
  '[
    "الباقي من قسمة n على 2 (n % 2) يخبرك بالزوجية.",
    "العدد زوجي عندما يكون الباقي صفر — قارن بـ == وليس =.",
    "الحل: if n % 2 == 0: print(\"even\") else: print(\"odd\")"
  ]'::jsonb,
  'curated', 1
),
-- ── loops (من db/165 — نفس المحتوى الحرفي) ──
(
  'programming', 'loops-basics', 1, 'python',
  'اطبع الأرقام من 1 إلى 5',
  'اكتب حلقة for تطبع الأرقام من 1 إلى 5، كل رقم في سطر.',
  'for i in range(1, __):\n    print(i)',
  '[
    {"name": "output-1-to-5", "expectedStdout": "1\n2\n3\n4\n5"},
    {"name": "hidden-1", "expectedStdout": "1\n2\n3\n4\n5", "hidden": true}
  ]'::jsonb,
  '[
    "تذكر: range(a, b) يشمل a ولا يشمل b — لإخراج 1..5 ماذا يجب أن تكون b؟",
    "داخل الحلقة اطبع المتغير i كما هو — بدون أي عملية عليه.",
    "الحل: for i in range(1, 6): print(i)"
  ]'::jsonb,
  'curated', 1
),
(
  'programming', 'loops-sum', 1, 'python',
  'مجموع الأرقام من 1 إلى N',
  'اقرأ عددًا N من المدخل، واطبع مجموع الأرقام من 1 إلى N.',
  'n = int(input())\ntotal = __\nfor i in range(1, __):\n    total += __\nprint(total)',
  '[
    {"name": "sum-1-to-5", "stdin": "5\n", "expectedStdout": "15"},
    {"name": "hidden-1", "stdin": "7\n", "expectedStdout": "28", "hidden": true}
  ]'::jsonb,
  '[
    "ابدأ بـ total = 0 قبل الحلقة — المتغير لازم يتعرف قبل التجميع.",
    "الحلقة تمشي من 1 إلى n شاملة: فكر في حدود range.",
    "الجمع داخل الحلقة (total += i)، والطباعة **بعد** الحلقة مرة واحدة."
  ]'::jsonb,
  'curated', 1
),
(
  'programming', 'loops-multiplication-table', 2, 'python',
  'جدول الضرب',
  'اقرأ عددًا من المدخل واطبع جدول ضربه من 1 إلى 10 بالصيغة: N x i = الناتج.',
  'n = int(input())\nfor i in range(1, __):\n    print(f"{n} x {i} = {__}")',
  '[
    {"name": "table-of-3", "stdin": "3\n", "expectedStdout": "3 x 1 = 3\n3 x 2 = 6\n3 x 3 = 9\n3 x 4 = 12\n3 x 5 = 15\n3 x 6 = 18\n3 x 7 = 21\n3 x 8 = 24\n3 x 9 = 27\n3 x 10 = 30"},
    {"name": "hidden-1", "stdin": "7\n", "expectedStdout": "7 x 1 = 7\n7 x 2 = 14\n7 x 3 = 21\n7 x 4 = 28\n7 x 5 = 35\n7 x 6 = 42\n7 x 7 = 49\n7 x 8 = 56\n7 x 9 = 63\n7 x 10 = 70", "hidden": true}
  ]'::jsonb,
  '[
    "لاحظ الصيغة المطلوبة بالضبط: مسافات حول x وحول = — المخرج يُقارن حرفيًا.",
    "الحلقة من 1 إلى 10 شاملة — تذكر أن نهاية range غير شاملة.",
    "استخدم f-string: f\"{n} x {i} = {n * i}\""
  ]'::jsonb,
  'curated', 1
),
(
  'programming', 'loops-while-sum', 3, 'python',
  'مجموع حتى الصفر',
  'اقرأ أرقامًا من المدخل سطرًا بسطر حتى يأتي الصفر، ثم اطبع مجموعها (بدون الصفر). حلقة while مناسبة هنا.',
  'total = 0\nwhile True:\n    x = int(input())\n    if x == __:\n        __\n    total += __\nprint(total)',
  '[
    {"name": "sum-3-4-neg1", "stdin": "3\n4\n-1\n0\n", "expectedStdout": "6"},
    {"name": "hidden-1", "stdin": "10\n20\n0\n", "expectedStdout": "30", "hidden": true}
  ]'::jsonb,
  '[
    "while True تعمل للأبد إلا إذا خرجت منها — ابحث عن break.",
    "عندما x == 0: نفّذ break قبل الجمع — الصفر نفسه لا يدخل المجموع.",
    "الأرقام السالبة تدخل المجموع كالأرقام العادية — الشرط هو الصفر فقط."
  ]'::jsonb,
  'curated', 1
),
(
  'programming', 'loops-triangle-pattern', 3, 'python',
  'النمط المثلثي',
  'اقرأ عددًا N واطبع مثلثًا من النجوم: السطر الأول نجمة واحدة، والثاني نجمتان، حتى N أسطر.',
  'n = int(input())\nfor i in range(1, __):\n    print(__)',
  '[
    {"name": "triangle-4", "stdin": "4\n", "expectedStdout": "*\n**\n***\n****"},
    {"name": "hidden-1", "stdin": "2\n", "expectedStdout": "*\n**", "hidden": true}
  ]'::jsonb,
  '[
    "في السطر رقم i نحتاج i نجمة — لا حلقة داخلية ضرورية لو استخدمت ضرب النص.",
    "في بايثون: \"*\" * 3 تساوي \"***\".",
    "الحل: for i in range(1, n + 1): print(\"*\" * i)"
  ]'::jsonb,
  'curated', 1
),
-- ── functions (أكاديمية Phase 4) ──
(
  'programming', 'functions-double', 2, 'python',
  'دالة Double',
  'عَرّف دالة double(x) ترجع ضعف الرقم، ثم اقرأ n من المدخل واطبع double(n).',
  'def double(x):\n    return __\n\nn = int(input())\nprint(double(n))',
  '[
    {"name": "double-5", "stdin": "5\n", "expectedStdout": "10"},
    {"name": "hidden-1", "stdin": "8\n", "expectedStdout": "16", "hidden": true}
  ]'::jsonb,
  '[
    "الدالة تُعرّف بـ def ثم اسم والمعاملات بين قوسين ونقطةين بعدها.",
    "داخل الدالة: return x * 2 — كلمة return ترجع القيمة للمستدعي.",
    "الحل: def double(x): return x * 2 ثم print(double(n))"
  ]'::jsonb,
  'curated', 1
),
-- ── lists-dicts (أكاديمية Phase 4) ──
(
  'programming', 'lists-max', 3, 'python',
  'أكبر رقم في القائمة',
  'اقرأ عدد الأرقام n ثم n أرقام (كل رقم في سطر)، واطبع أكبرها.',
  'n = int(input())\nnumbers = []\nfor i in range(n):\n    numbers.append(int(input()))\nprint(__)',
  '[
    {"name": "max-3-9-1-7", "stdin": "4\n3\n9\n1\n7\n", "expectedStdout": "9"},
    {"name": "hidden-1", "stdin": "3\n5\n2\n8\n", "expectedStdout": "8", "hidden": true}
  ]'::jsonb,
  '[
    "ابنِ قائمة بالأرقام أولًا ثم ابحث عن أكبر عنصر فيها.",
    "الدالة max(numbers) ترجع أكبر عنصر في القائمة مباشرة.",
    "الحل: print(max(numbers)) بعد تعبئة القائمة في الحلقة."
  ]'::jsonb,
  'curated', 1
),
-- ── project-calculator (مشروع أكاديمية Phase 4) ──
(
  'programming', 'project-calculator-basic', 3, 'python',
  'المشروع: الآلة الحاسبة',
  'اقرأ رقمين ورمز عملية (+ - * /) واطبع ناتج العملية.',
  'a = float(input())\nb = float(input())\nop = input().strip()\nif op == "+":\n    print(a + b)\nelif op == "-":\n    print(a - b)\nelif op == "*":\n    print(a * b)\nelse:\n    print(a / b)',
  '[
    {"name": "calc-add", "stdin": "3\n4\n+\n", "expectedStdout": "7.0"},
    {"name": "hidden-1", "stdin": "6\n7\n*\n", "expectedStdout": "42.0", "hidden": true}
  ]'::jsonb,
  '[
    " اقرأ العمليات الثلاث في متغيرات منفصلة — الرمز يأتي كنص.",
    " استخدم if/elif لكل رمز، وتأكد من مطابقة الرمز حرفيًا.",
    " للحل الكامل: if op == \"+\": print(a + b) … elif للـ * و/ وهكذا."
  ]'::jsonb,
  'curated', 1
),
-- ── project-todo (مشروع أكاديمية Phase 4) ──
(
  'programming', 'project-todo-basic', 3, 'python',
  'المشروع: مدير مهام — عرض المهام',
  'اقرأ عدد المهام n ثم n مهام (نصوص)، واطبع كل مهمة في سطر.',
  'n = int(input())\ntasks = []\nfor i in range(n):\n    tasks.append(input())\nfor t in __:\n    print(__)',
  '[
    {"name": "todo-echo", "stdin": "2\nbuy milk\nread book\n", "expectedStdout": "buy milk\nread book"},
    {"name": "hidden-1", "stdin": "1\ncall mom\n", "expectedStdout": "call mom", "hidden": true}
  ]'::jsonb,
  '[
    "خزّن المهام في قائمة tasks داخل حلقة for.",
    "لفّ على القائمة بـ for t in tasks واطبع كل عنصر t.",
    "الحل: for t in tasks: print(t)"
  ]'::jsonb,
  'curated', 1
)
on conflict (topic_name, language, difficulty) do nothing;

-- تزامن العدّادات الآمنة مع محتوى JSONB (بعد البذور).
update public.lab_exercises
  set tests_count = jsonb_array_length(coalesce(test_cases, '[]'::jsonb)),
      hints_count = jsonb_array_length(coalesce(hints, '[]'::jsonb));

commit;
