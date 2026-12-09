# MAGICLY — Phase 1 Independent Review & Verification

**النطاق:** مراجعة مستقلة لتنفيذ Phase 1 (Core Exam Preparation Foundation) — قراءة فقط.
**لا SQL، لا تعديل كود، لا commit/push/deploy — التزم الحرفي.**
**التاريخ:** 8 ديسمبر 2026 · فرع `feat/community-c1-discovery` · HEAD `6e36816c`

**مبدأ التصنيف:** PASS = مُثبت بأدلة مقروءة من الكود/الاختبارات · FAIL = مخالف للمطلوب · NEEDS FIX = يعمل لكن فيه خلح يحتاج إصلاحاً قبل أو في Phase 2 · NOT VERIFIED = لم يمكن إثباته في هذه المراجعة.

**⚠️ ملاحظة بيئة مهمة (تؤثر على التحقق):** أثناء المراجعة رُصدت **تعديلات متزامنة من جلسة أخرى** على ملفات خارج نطاق المهمة: `components/unified-ai/UnifiedChat.tsx` (mtime 02:06، خطأ TS عابر `creditUsage`) و`lib/ai/ingest/document-pipeline.ts` (mtime 02:07، خطأ TS عابر `existing`). لم ألمس الملفين. الحزمة الكاملة للاختبارات نجحت 4,449/0 في 02:06، لكن **typecheck على كامل الشجرة غير مستقر حالياً بسبب هذا الشغل المتوازي** — الفحص المُثبت أدناه هو: صفر أخطاء في كل ملفات نطاق Phase 1.

---

## أولاً — Git Diff وسلامة الشغل المحلي السابق

### البند 1.1 — عرض الحالة · **PASS**
- `git status --short`: 44 ملفاً `M` (شغل محلي سابق غير ملتزَم) + ملفات `??` جديدة بينها ملفات Phase 1: `app/api/exam-prep/`، `app/exams/prep/`، `components/exams/ExamPrepWizard.tsx`، `lib/exam-prep.ts`، `lib/__tests__/exam-prep.test.ts`، `db/171-exam-prep-journey.sql`، تقريرا Audit وPhase 1.
- `git diff --stat` (الملفات المعدلة): 44 files, +2,070/−282. أبرزها شغل سابق: `lib/extract-text.ts` +318، `ExamPaper.tsx` +219، `summarize.ts` +152.

### البند 1.2 — diff الملفات المعدلة المنسوبة للمهمة · **PASS**
| الملف | التغيير الفعلي (مقروء من الـdiff) |
|---|---|
| `app/exams/page.tsx` | +`import Link` + بانر «ابدأ الرحلة» (`<Link href="/exams/prep">`) فوق `ExamsHub` — لا مس آخر. |
| `lib/exam-plans.ts` | سطر 232: `.neq("status", "proposed")` في `fetchActiveExamPlan` + تحديث رسالة MISSING_TABLE (سطر 48) لتذكر `db/171-exam-prep-journey.sql`. |
| `components/exams/ExamPaper.tsx` | ضمن diff سابق كبير (ورقة آمنة بلا مفتاح إجابة)، أضافت المهمة فقط: `const solvingQuestions = useMemo(() => questions.filter(...), [questions, excluded])` (أسطر ~212-218 من الـdiff) — إصلاح R1. |

### البند 1.3 — عدم المساس بالشغل المحلي السابق · **PASS**
لم يُنفَّذ أي `git reset/checkout/clean/stash` في هذه المراجعة ولا في المهمة. كل ملفات `M` الأصلية ما زالت موجودة بنفس حالة `git status` الابتدائية، وملفات `??` السابقة (`.scratch-*`, `MAGICLY_*.md`, `db/167-170`...) لم تُحذف أو تُعدّل. الـHEAD لم يتغير.

---

## ثانياً — مراجعة Migration 171 (`db/171-exam-prep-journey.sql`)

### البند 2.1 — التوافق مع الـschema القائم · **PASS**
الجدول الأساسي (`db/exam-plans.sql`): `exam_plans(id, user_id→auth.users, subject, exam_date date, source_text, is_archived, created_at)` + RLS أربع سياسات مالك، و`exam_plan_days` فيه `user_id` مكرر عمداً + cascade. ملف 171 يضيف 3 أعمدة فقط:
```sql
alter table public.exam_plans add column if not exists status text not null default 'active';
alter table public.exam_plans add column if not exists target_grade text;
alter table public.exam_plans add column if not exists journey jsonb not null default '{}'::jsonb;
```
لا تعارض أسماء (لا يوجد `status` قديم). RLS غير مماسة — كل قراءات/كتابات الرحلة تمر بسياسات المالك القائمة.

### البند 2.2 — الحالات القديمة · **PASS**
`default 'active'` ⇒ كل الصفوف القديمة تُنشأ بقيمة 'active' → `fetchActiveExamPlan` و`fetchAllExamPlans` و`magic/daily-tasks` و`magic/greeting` تكمل بلا تغيير سلوك. قيد `exam_plans_status_check` (`status in ('proposed','active','archived')`) يضاف **بعد** تعبئة الافتراضي، فلا صف قديم يُرفض. قبل إضافة القيد يوجد `drop constraint if exists` — آمن للتشغيل المتكرر.

### البند 2.3 — أمان إضافة الأعمدة والقيود · **PASS (مع ملاحظة نشر)**
- كل العبارات `if not exists`/`drop if exists` ⇒ idempotent.
- الإضافة أعمدة nullable/بافتراضي ⇒ لا قفل ثقيل على جدول صغير.
- `journey jsonb not null default '{}'` — سيرفري فقط، لا يُثق به من العميل.
- **ملاحظة نشر (تُصنَّف أيضاً في 3.9):** كود `lib/exam-plans.ts:232` يفترض وجود عمود `status`. لو نُشر الكود قبل تطبيق 171، `fetchActiveExamPlan` يفشل بـ42703 ويظهر مسار MISSING_TABLE برسالة «شغّل exam-plans.sql ثم 171» (فشل ظاهر لا صامت). **الترتيب الإلزامي: 171 ثم النشر (أو معاً).** موثق في التقرير وفي رسالة الخطأ نفسها.

### البند 2.4 — Index وتصميم الاستعلامات · **PASS**
`exam_plans_user_status_idx (user_id, status, exam_date)` يخدم استعلامي العرض (`user_id + status≠proposed + exam_date≥today + order exam_date`) والاستئناف (`user_id + status=proposed + order created_at` — يخدمه الـprefix الأول). موجود بجانب الفهرس القديم `(user_id, is_archived, exam_date)` — تكامل لا استبدال.

### البند 2.5 — ROLLBACK · **PASS**
موثق في ترويسة الملف: drop للقيد ثم الأعمدة الثلاثة — غير هادم (الكود القديم لا يقرأها). ملاحظة صغيرة: الفهرس `exam_plans_user_status_idx` لا يُذكر في الـROLLBACK، لكن حذف عمود `status` يُسقطه تلقائياً — لا بقايا فعلية.

### البند 2.6 — التطبيق الفعلي · **NOT VERIFIED (مقصود)**
لم يُنفَّذ SQL على أي قاعدة بيانات — التزاماً بالقواعد. المراجعة ثابتة (static) فقط.

---

## ثالثاً — الأمان والمنطق (بمواضع الأسطر)

### البند 3.1 — ملكية الخطة في كل endpoint · **PASS**
| الموضع | الدليل |
|---|---|
| `app/api/exam-prep/route.ts:40-46` | `requireUser` ⇒ `userId` من الجلسة؛ كل الكتابة بهوية الطالب. |
| `lib/exam-prep.ts:~390` `fetchPrepForUser` | `.eq("id", planId).eq("user_id", userId)` — بوابة الاعتماد. |
| `lib/exam-prep.ts:~425` day updates في `approvePrepPlan` | `.eq("id", original.id).eq("user_id", userId)`. |
| `lib/exam-prep.ts:~440` status update | `.eq("id", plan.id).eq("user_id", userId)`. |
| `lib/exam-prep.ts:~455+` `discardPrepPlan` | `.eq("id", planId).eq("user_id", userId).eq("status","proposed")`. |
| `lib/exam-prep.ts:~370` `fetchProposedPrep` | `.eq("user_id", userId).eq("status","proposed").limit(1)`. |

### البند 3.2 — RLS · **PASS**
`lib/api-guard.ts:25` → `lib/supabase/server.ts`: العميل يُبنى بـ`NEXT_PUBLIC_SUPABASE_ANON_KEY` + هوية الطالب (cookies أو `Authorization: Bearer`). **لا service-role في أي مسار من الرحلة** — حتى لو حذف فحص صريح، RLS owner policies (`db/exam-plans.sql:57-64`) تمنع العبور. دفاع مزدوج.

### البند 3.3 — صلاحيات approve/discard · **PASS**
- approve: `fetchPrepForUser` أولاً (404 لغير الموجود/لغير المالك)، ثم `approvePrepPlan` يرفض من `archived` بـ409 (`canTransition` — proposed→active فقط + idempotent same-state).
- discard: يحذف `proposed` فقط — الخطة النشطة/المؤرشفة غير قابلة للحذف من هذا المسار (اختبار `lib/__tests__/exam-prep.test.ts:424` «الإلغاء بيحذف المقترح فقط»).
- الحذف على id غلط/غير ملكك يرجع success بلا صفوف محذوفة (idempotent DELETE) — لا تسريب ولا ضرر. مقبول.

### البند 3.4 — التزامن وidempotency · **PASS (بملاحظات)**
- approve المتكرر: نفس الحالة ⇒ `approvePrepPlan` يرجع الخطة كما هي بلا كتابة (اختبار سطر 390).
- سباق approve مزدوج متزامن: كلاهما يقرأ proposed ويكتب active ⇒ النتيجة نفسها (تقارب آمن). تعديلات الأيام المتزامنة: last-write-wins لكل يوم — مقبول لعملية فردية (طالب واحد).
- `reserve_ai_credit` idempotent على `p_ref_id` (`ai-credit-guard.ts:119-124`) — إعادة النداء لا تخصم مرتين.
- سباق الحجز المتزامن لنفس المرجع معروف ومصنف P3 في `MAGICLY_CONCURRENCY_C1_C7_REPORT.md:84` — خارج نطاق هذه المرحلة.

### البند 3.5 — التحقق من المصادر المختارة · **NEEDS FIX (منخفض، بوابة Phase 2)**
`lib/exam-prep.ts:56-70` (`uuidList`): يتحقق من **الصيغة** (UUID) والعدد ≤10 والتكرار فقط — **لا يتحقق من الملكية** (لا SELECT على `lectures`/`documents`). اليوم لا تسريب: `journey` خاص بالمالك عبر RLS ولا يُقرأ من العميل، والمصادر لا تُستخدم في استرجاع في Phase 1. لكن لو وُضعت UUIDs أجنبية في `journey` فستفسد التوليد المصدرَي في Phase 2. **الإصلاح المقترح (لا يُنفذ الآن):** فلترة المعرّفات بـ`.select("id").in("id", ids)` قبل الحفظ (سطر واحد في savePrepProposal) أو إلزامياً قبل أول استخدام توليدي في Phase 2.
- قراءة قوائم المصادر في الـwizard (`ExamPrepWizard.tsx:118-135`) تمر بعميل المتصفح تحت RLS ⇒ الطالب يرى مصادره فقط. ✔

### البند 3.6 — فشل حفظ الأيام · **PASS**
`lib/exam-prep.ts` `savePrepProposal`: فشل insert الأيام ⇒ حذف الخطة الأب (cascade للأيام) في مساري الخطأ والاستثناء (`then(()=>undefined)` يبتلع فشل التنظيف الثانوي) ⇒ لا خطة يتيمة. مُثبت باختبار سطر 321 «فشل حفظ الأيام ⇒ مسح الخطة». قيد حقيقي: PostgREST بلا transaction — النمط نفسه المعتمد في `saveExamPlan`.

### البند 3.7 — Credits reserve/refund · **NEEDS FIX (تسريب على 400)**
المسارات الصحيحة (`app/api/exam-prep/route.ts`):
| الحالة | الموضع | refund؟ |
|---|---|---|
| لا مفاتيح Groq | ~سطر 76-80 | ✔ + 503 |
| فشل كل المفاتيح/لا محتوى | ~170-175 | ✔ + throw ⇒ 500 |
| JSON فاسد | ~180-190 | ✔ + 502 |
| `isValid:false` (مادة غير مفهومة) | ~195-205 | ✔ + رسالة السبب |
| رد بلا أيام | ~206-215 | ✔ + 502 |
| **فشل الحفظ** | ~235-242 | ✘ بلا refund — مبرر جزئياً: التكلفة الفعلية للمزوّد حصلت (توليد نُفذ)؛ لكن الطالب لم يحصل على شيء. قرار سياسة يحتاج تثبيتاً (نفس سلوك exam-plan؟ — exam-plan يرفض الحفظ نادراً؛ **يُطلب تثبيت القرار**). |
| **مدخلات فاسدة (400)** | 47-57 | ✘ **تسريب**: `guardAiAccessAndReserve` (حجز فعلي) يسبق `normalizeExamPrepInput`، ومسار الـ400 يرجع **بلا refund**. التحقق حتمي ومجاني — لوَجه قبل الحجز لا تسريب أصلاً. **نفس الخلل قائم في `app/api/exam-plan/route.ts:52-57`** (اتساق قائم، لا جديد)، لكن مع 649 حجزاً معلقاً موثقاً (`MAGICLY_RECONCILIATION_DESIGN.md`) كل إضافة للكومة تُحتسب. |
- **ملاحظة على الاختبار:** اسم اختبار الراوت الأول «400 … ولا كريدت يُحجز عملياً» **مضلل** — الحجز حدث فعلاً؛ الاختبار لا يتحقق من refundSpy في مسار الـ400. (لا يُعدَّل الآن — مراجعة فقط.)

### البند 3.8 — تكرار الطلبات وفشل المزوّد · **PASS (بملاحظة)**
- فشل مزوّد: تجربة كل المفاتيح تباعاً (`for (const apiKey of apiKeys)` ~سطر 145) + تسجيل C4 shadow لكل محاولة (`startProviderAttempt/recordDirectProviderAttempt`) ⇒ ملاحظة تكلفة كاملة.
- تكرار POST (double-click): الـwizard يحمي بـ`if (submitting) return` + تعطيل الزر (`ExamPrepWizard.tsx:174, 216`)، والـrate limit 6/دقيقة لكل مستخدم (route.ts:49). بلا dedup سيرفري: طالبا POST متتاليان ينشئان مقترحين — الأقدم يبقى proposed غير مرئي (الاستئناف يجيب الأحدث فقط). استهلاك ممكن لكن محدود بحد المعدل. مقبول لـMVP، يُلاحَظ.

### البند 3.9 — استئناف المقترح دون خصم إضافي · **PASS**
`GET /api/exam-prep` (route.ts:250-264): `requireUser` ثم `fetchProposedPrep` — **قراءة فقط، بلا `guardAiAccessAndReserve` وبلا أي نداء AI**. الاعتماد أيضاً بلا AI وبلا كريدت (approve route: بلا استيراد حارس). ✔ مُثبت بمراجعة الكود، وباختبار الراوت الرابع (GET يرجع المقترح).

---

## رابعاً — قرار الـ30 يوماً (`MAX_EXAM_DAYS`)

### البند 4.1 — الأثر الفعلي · **PASS كتنفيذ للقرار الحالي / NEEDS FIX كتجربة طالب**
- سقف الأفق معرّف في `lib/exam-intent.ts:19` (`MAX_EXAM_DAYS = 30`) و`planShape` يقصّ عند 30 (`exam-intent.ts:380`).
- أثر طالب امتحانه بعد **60 يوماً**: `normalizeExamPrepInput` يرفض (`diff >= MAX_EXAM_DAYS` ⇒ 400 «الخطة بتغطي حتى 30 يوماً…») — `lib/exam-prep.ts:96-103`. الـwizard يمنع أصلاً اختيار تاريخ أبعد (`maxExamDate()` = اليوم+29 و`min/max` على الـinput، و`daysCount` يصفّر فوق 30 — `ExamPrepWizard.tsx:154-158`).
- **90 يوماً:** نفس النتيجة — الرحلة غير قابلة للبدء إطلاقاً. الطالب الحل الوحيد: ينتظر حتى يقترب الامتحان لـ30 يوماً. هذا صادق (لا خطة صامتة الجزئية) لكنه يخسر قيمة «الاستعداد المبكر» التي هي جوهر الرحلة، ويدفع الطالب لأدوات خارج Magicly لشهرين.
- لماذا السقف موجود: `planShape` بني ليوزّع محتوى/مراجعة/كويز على أيام فعلية — خطة 90 صفاً ستكون ضخمة (90 يوم حفظ + عرض + AI) وغير قابلة للاستخدام في واجهة الأيام.

### البند 4.2 — الحل المقترح (عرض فقط — **لم يُنفذ**) · **NEEDS FIX → قرار مطلوب**
**النوافذ المتدرجة (Windowed Journey)** — يبقي سقف الخطة 30 يوماً ويفتح أفق الرحلة:
1. يُرفع حد `exam_date` في `normalizeExamPrepInput` إلى ~180 يوماً (تحقق فقط — لا تكلفة).
2. الخطة المولَّدة تغطي **أول نافذة 30 يوماً فقط**: `daysCount = min(diff + 1, 30)`.
3. `journey.window = { index: 1, exam_date }` يُحفظ في jsonb — لا أعمدة جديدة، لا migration إضافية.
4. عند انتهاء النافذة (اليوم 30) — أو بزر «خطة الشهر التالي» — يولَّد امتداد جديد (خطة exam_plans جديدة بـjourney.window.index=2) بنداء AI واحد إضافي (نفس cost 3). لا خطة ضخمة، لا تكلفة مسبقة لشهور لم تأتِ، والطالب يعدّل كل نافذة على حدة (Guided Planning لكل نافذة).
5. كارت الداشبورد يعرض `exam_date` الحقيقي دائماً؛ `fetchAllExamPlans` يعرض النوافذ كخطط منفصلة أو يجمّعها على `journey`.
- البديل الأبسط (غير موصى به): خطة واحدة 30 صفاً «دورية أسبوعية» — يفقد تحديد المحتوى اليومي ويخالف عقد planShape.
- **الكلفة:** تعديل تحقق + الحقول في journey + زر امتداد — بدون migration جديدة، وبدون تغيير أي سياسة تسعير (نفس النداء نفس الكريدت).

---

## خامساً — تجربة الطالب

### البند 5.1 — الجولات المدعومة بالكود
| التدفق | الحالة | الدليل |
|---|---|---|
| بدء رحلة جديدة | مُثبت بالكود + اختبار API | `/exams/prep` (صفحة + بانر في `/exams`) → wizard form (`submitForm` → POST). |
| إدخال البيانات | مُثبت | تحقق مزدوج (عميل: `submitForm` أسطر 172-180؛ سيرفر: `normalizeExamPrepInput` — 9 اختبارات وحدة). |
| استعراض الخطة | مُثبت | شاشة review تعرض الأيام بأدوارها وتواريخها (wizard ~340-390). |
| تعديل الأيام | مُثبت (عناوين فقط) | `editedTitles` → approve `{days:[{day_number,title}]}` → `applyDayEdits` (اختباران). ⚠️ الوصف قابل للتعديل في الـAPI لكن **الواجهة تعدّل العنوان فقط** — مقصود للـMVP؟ يحتاج تأكيداً. |
| اعتماد الخطة | مُثبت | `approve()` → POST approve → شاشة «خطتك اتفتّلت» + روابط. idempotent. |
| استئناف مقترح | مُثبت | `useEffect` يفتح على review مباشرة لو GET رجّع proposed (wizard 108-132). |
| إلغاء مقترح | مُثبت | `discard()` → DELETE → رجوع للـform. ⚠️ `discard` يتجاهل فشل الاستجابة (يمسح الواجهة حتى لو فشل الحذف سيرفرياً) — المقترح سيعود للاستئناف في الزيارة التالية (تصحيح ذاتي، لا فقدان بيانات). |
| ظهور الخطة المعتمدة | مُثبت منطقياً | `status=active` + `fetchActiveExamPlan` يستثني proposed فقط ⇒ تظهر في مسارات الداشبورد (`magic/daily-tasks`, `magic/greeting`, `agent/study-plan`). |
| Standalone Exam مستمر | مُثبت | صفر تعديل منطقي على ExamGenerator/ExamPaper (منطق)/exam-sessions؛ الحزمة الكاملة (تشمل كل اختبارات الامتحانات القائمة) 4,449/0. |

### البند 5.2 — ما **لم يُختبر فعلياً** (NOT VERIFIED) · **معلن بوضوح**
1. **لا E2E في متصفح**: لم يُشغَّل dev-server ولا فُتحت الصفحات — كل ما سبق مُثبت بمراجعة الكود واختبارات API/وحدة، لا بتجربة بشرية حقيقية.
2. **لا اختبار على Supabase حقيقي**: RLS، القيد، الفهرس، cascade الحقيقي — مراجعة ثابتة فقط (ممنوع SQL).
3. **النداء الحقيقي لـGroq**: موك بالكامل في الاختبارات.
4. **الـRPCs الحقيقية للحجز/الاسترجاع**: موكة.
5. **سباق approve تحت Postgres فعلي**: تحليل منطقي فقط.
6. **typecheck الشجرة الكاملة لحظة إغلاق التقرير**: غير قابل للإثبات بسبب التعديلات المتزامنة خارج النطاق (UnifiedChat/document-pipeline) — ملفات نطاق Phase 1 نظيفة (صفر أخطاء).

### البند 5.3 — فحوص مُشغّلة أثناء المراجعة (حالياً، على الشجرة الحالية)
| الفحص | النتيجة |
|---|---|
| `npx vitest run lib/__tests__/exam-prep.test.ts app/api/exam-prep` | **27/27 ناجح** (02:06) |
| `npx vitest run` كامل | **4,449 ناجح / 0 فاشل** (02:06) |
| `npm run typecheck` — تصفية نطاق Phase 1 | **صفر أخطاء** في exam-prep/ExamPrepWizard/exam-plans/exams |
| `npm run typecheck` — كامل الشجرة | خطأان عابران **خارج النطاق** من جلسة متزامنة (`document-pipeline.ts:164` الآن؛ كانت `UnifiedChat.tsx:1199`) |
| `npx eslint` النطاق | نظيف (من جلسة التطوير — لا تعديل بعدها على النطاق سوى حذف import) |

---

## سادساً — التقرير النهائي (التصنيف المجمّع)

| # | البند | التصنيف |
|---|---|---|
| 1.1 | عرض git status/diff دون أوامر مسرِبة | **PASS** |
| 1.2 | diff الملفات المعدلة المنسوبة للمهمة | **PASS** |
| 1.3 | سلامة الشغل المحلي السابق | **PASS** |
| 2.1 | توافق 171 مع الـschema | **PASS** |
| 2.2 | الحالات القديمة (default active) | **PASS** |
| 2.3 | أمان الأعمدة والقيود (مع إلزامية ترتيب النشر) | **PASS** + ملاحظة نشر |
| 2.4 | Index والاستعلامات | **PASS** |
| 2.5 | ROLLBACK | **PASS** |
| 2.6 | تطبيق SQL فعلي | **NOT VERIFIED** (ممنوع — مقصود) |
| 3.1 | ملكية الخطة في كل endpoint | **PASS** |
| 3.2 | RLS (عميل JWT، لا service-role) | **PASS** |
| 3.3 | صلاحيات approve/discard | **PASS** |
| 3.4 | تزامن/idempotency | **PASS** (last-write-wins على تعديلات متزامنة — مقبول) |
| 3.5 | تحقق ملكية المصادر | **NEEDS FIX** (فورمات فقط — بوابة إلزامية لـPhase 2) |
| 3.6 | فشل حفظ الأيام (تنظيف) | **PASS** |
| 3.7 | Credits reserve/refund | **NEEDS FIX** (400 بعد الحجز بلا refund — قائم أيضاً في exam-plan؛ + قرار refund عند فشل الحفظ) |
| 3.8 | تكرار الطلبات/فشل المزوّد | **PASS** (بلا dedup سيرفري — محدود بالـrate limit) |
| 3.9 | استئناف بلا خصم | **PASS** |
| 4.1 | أثر 30 يوماً على 60/90 | **NEEDS FIX** (تجربة طالب — راجع §4.2) |
| 4.2 | حل النوافذ المتدرجة | **معروض — بانتظار قرارك، غير منفذ** |
| 5.1 | تدفقات الـwizard | **PASS** (كود + اختبارات API) |
| 5.2 | E2E حقيقي/Supabase/Groq حقيقي | **NOT VERIFIED** |
| 5.3 | فحوص مُشغّلة | **PASS** (4,449/0 · 27/27 · tsc-scoped 0 · eslint 0) |
| — | نص مكسور في الواجهة «تت.link لاحقاً» (`ExamPrepWizard.tsx:~466`) | **NEEDS FIX** (تجميلي) |
| — | approve: mapping الخطأ→HTTP بنص عربي `"مش في حالة"` (`approve/route.ts:39`) | **NEEDS FIX** (هش — يُفضَّل كود خطأ صريح) |
| — | `fetchAllExamPlans` لا يصفّي `proposed` ⇒ المقترحات تظهر في «خططي» (`lib/exam-plans.ts:~255`) | **NEEDS FIX** (قرار مقصود أم لا؟) |
| — | الواجهة تعدّل عنوان اليوم فقط والـAPI يدعم الوصف | ملاحظة تصميم — تحتاج قراراً |

**الخلاصة:** النواة سليمة ومُثبتة (ملكية، RLS، دورة الحالة، التنظيف عند الفشل، الاستئناف المجاني، عقد الأيام). **لا FAIL.** خمس بنود NEEDS FIX — أهمها تسريب الكريدت على الـ400 (سطران: نقل التحقق قبل الحجز، ويُصلح exam-plan معه)، وملكية المصادر (بوابة Phase 2). بند 30 يوماً عليه حل جاهز معروض في §4.2 بانتظار قرارك.

**توقف — لا Phase 2، لا تنفيذ أي إصلاح، بانتظار موافقتك وتحديد الإصلاحات المعتمدة.**
