-- ===========================================================================
-- Magicly — Phase 8 Coding Lab: seed 5 تمارين Loops (Python)
-- (PROPOSED, NOT APPLIED — Run manually after review.)
-- معيار الخروج من المستند المرجعي: سيناريو Loops كاملًا.
-- تدرج الصعوبة 1→3، لكل تمرين 3 تلميحات متدرجة، واختبار مخفي واحد على الأقل
-- ضد الحل الصلب (hardcoded output). Idempotent عبر ON CONFLICT DO NOTHING.
-- ===========================================================================

INSERT INTO lab_exercises (domain_id, topic_name, difficulty, language, title, brief, starter_code, test_cases, hints, source, version)
VALUES
(
  'programming', 'loops-basics', 1, 'python',
  'اطبع الأرقام من 1 إلى 5',
  'اكتب حلقة for تطبع الأرقام من 1 إلى 5، كل رقم في سطر.',
  'for i in range(1, __):
    print(i)',
  '[
    {"name": "output-1-to-5", "expectedStdout": "1\n2\n3\n4\n5"},
    {"name": "hidden-same-output", "expectedStdout": "1\n2\n3\n4\n5", "hidden": true}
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
  'n = int(input())
total = __
for i in range(1, __):
    total += __
print(total)',
  '[
    {"name": "sum-1-to-5", "stdin": "5\n", "expectedStdout": "15"},
    {"name": "hidden-sum-1-to-7", "stdin": "7\n", "expectedStdout": "28", "hidden": true}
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
  'n = int(input())
for i in range(1, __):
    print(f"{n} x {i} = {__}")',
  '[
    {"name": "table-of-3", "stdin": "3\n", "expectedStdout": "3 x 1 = 3\n3 x 2 = 6\n3 x 3 = 9\n3 x 4 = 12\n3 x 5 = 15\n3 x 6 = 18\n3 x 7 = 21\n3 x 8 = 24\n3 x 9 = 27\n3 x 10 = 30"},
    {"name": "hidden-table-of-7", "stdin": "7\n", "expectedStdout": "7 x 1 = 7\n7 x 2 = 14\n7 x 3 = 21\n7 x 4 = 28\n7 x 5 = 35\n7 x 6 = 42\n7 x 7 = 49\n7 x 8 = 56\n7 x 9 = 63\n7 x 10 = 70", "hidden": true}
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
  'total = 0
while True:
    x = int(input())
    if x == __:
        __
    total += __
print(total)',
  '[
    {"name": "sum-3-4-neg1", "stdin": "3\n4\n-1\n0\n", "expectedStdout": "6"},
    {"name": "hidden-sum-10-20", "stdin": "10\n20\n0\n", "expectedStdout": "30", "hidden": true}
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
  'n = int(input())
for i in range(1, __):
    print(__)',
  '[
    {"name": "triangle-4", "stdin": "4\n", "expectedStdout": "*\n**\n***\n****"},
    {"name": "hidden-triangle-2", "stdin": "2\n", "expectedStdout": "*\n**", "hidden": true}
  ]'::jsonb,
  '[
    "في السطر رقم i نحتاج i نجمة — لا حلقة داخلية ضرورية لو استخدمت ضرب النص.",
    "في بايثون: \"*\" * 3 تساوي \"***\".",
    "الحل: for i in range(1, n + 1): print(\"*\" * i)"
  ]'::jsonb,
  'curated', 1
)
ON CONFLICT (topic_name, language, difficulty) DO NOTHING;
