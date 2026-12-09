# MAGICLY — Assessment Intelligence & Exam Preparation
## تقرير Phase 1 — Core Exam Preparation Foundation

**الحالة:** مكتملة — بانتظار المراجعة البشرية قبل بدء Phase 2.
**الفرع:** `feat/community-c1-discovery` · HEAD `6e36816c` (لم يُعمل أي commit — كل التعديلات في الـworking tree كما هو مطلوب).
**التاريخ:** ديسمبر 2026 (بيئة المشروع).

---

## 1. الهدف المحدد للمرحلة

تنفيذ الأساس الذي يحتاجه نظام الاستعداد للامتحان (Exam Preparation Journey) وفق القرارات المعتمدة:

- رحلة إنشاء Exam Preparation: مادة + موعد + درجة مستهدفة (+ مصادر اختيارية).
- خطة استعداد أولية **مقترحة** تعرض على الطالب للمراجعة والتعديل ثم **الاعتماد** (Guided Planning — لا تفعيل تلقائي).
- حفظ الحالة والتقدم بأمان على `exam_plans`/`exam_plan_days` القائمة (إعادة استخدام، لا نظام موازٍ).
- بقاء مسار **Standalone Exam** في `/exams` متاحاً بلا أي تغيير سلوكي.

---

## 2. ما تم تنفيذه فعلياً

### 2.1 دورة حياة الخطة (Guided Planning)
- حالات جديدة على `exam_plans`: `proposed` → `active` → `archived` (check constraint في migration 171؛ الصفوف القديمة default `active` فلا يتأثر أي مستخدم قائم).
- الخطة المولَّدة تُحفظ فوراً بحالة `proposed` (الطالب قد يقفل الصفحة) لكنها **لا تظهر** في كارت الخطط النشطة قبل الاعتماد: أُضيف `.neq("status", "proposed")` في `fetchActiveExamPlan`.
- الاعتماد هو التفعيل الوحيد (`approvePrepPlan`) — idempotent، يرفض الاعتماد من `archived`.
- الإلغاء (`discardPrepPlan`) متاح للمقترحات فقط؛ الخطط المعتمدة تُؤرشف عبر المسار القائم.
- **لا تغييرات جوهرية تلقائية على خطة معتمدة** — أي إعادة ترتيب تمر عبر مسار replan التشخيصي الموجود (لم يُمسّ).

### 2.2 توليد الخطة (نفس نمط exam-plan المجرَّب)
- راوت `POST /api/exam-prep`: تحقق مدخلات صارم (400 قبل أي نداء AI) → حجز Credits عبر `guardAiAccessAndReserve` (نفس النمط والنموذج `openai/gpt-oss-120b` و cost 3 كما في exam-plan) → نداء Groq بمفاتيح متعددة → shadow metering (C4) → حفظ `proposed` + `needs_approval: true`.
- فشل المزوّد أو رد فاسد أو `isValid=false` ⇒ `refundAiCreditIfNeeded` + لا تُحفظ خطة ناقصة.
- عقد الأيام يأتي من `planShape()` في `lib/exam-intent.ts` (آخر يوم quiz وما قبله review) — الموديل يملأ العناوين فقط؛ أرقام/أدوار الأيام **لا تُقبل من العميل إطلاقاً** (استبدال إجباري بصيغة `planShape` عند الحفظ).
- أفق الخطة ≤ 30 يوماً (`MAX_EXAM_DAYS`) — daysCount = diff(اليوم، exam_date) + 1.

### 2.3 الواجهة
- `ExamPrepWizard` (3 خطوات): form → review → approved؛ تعديل عناوين الأيام قبل الاعتماد؛ اختيار مصادر من lectures/documents تحت RLS (نفس نمط ExamGenerator)؛ استئناف تلقائي لمقترح معلّق عبر `GET /api/exam-prep`.
- صفحة `/exams/prep` + بانر «ابدأ الرحلة» فوق `ExamsHub` في `/exams`.
- الامتحان المنفرد: **صفر تغيير** على `ExamGenerator` / `ExamPaper` (المنطق) / مسارات الحل والتصحيح.

### 2.4 Repair داخل النطاق (R1 — من مرحلة الإصلاح)
- `components/exams/ExamPaper.tsx`: `solvingQuestions` أصبحت `useMemo([questions, excluded])` — كانت تُبنى كل render فتكسر memoization اللاحق على `answeredCount` (React Compiler). eslint نظيف بعدها.

---

## 3. الملفات المعدلة أو المنشأة

### جديدة (Phase 1)
| الملف | الدور |
|---|---|
| `db/171-exam-prep-journey.sql` | **PROPOSED — تُطبَّق يدوياً مع الإصدار**: أعمدة `status` (check constraint) + `target_grade` + `journey jsonb` + index، مع ROLLBACK موثق. Additive بالكامل. |
| `lib/exam-prep.ts` | تحقق المدخلات، عقد الأيام (planShape)، دورة الحالة proposed→active→archived، save/approve/discard/fetch. |
| `app/api/exam-prep/route.ts` | POST توليد المقترح (Credits + Groq + shadow) / GET استئناف المقترح. |
| `app/api/exam-prep/[id]/approve/route.ts` | POST الاعتماد مع تعديلات اختيارية (404/409/400). |
| `app/api/exam-prep/[id]/route.ts` | DELETE إلغاء المقترح (proposed فقط). |
| `components/exams/ExamPrepWizard.tsx` | الـwizard ثلاثي الخطوات. |
| `app/exams/prep/page.tsx` | صفحة الرحلة. |
| `lib/__tests__/exam-prep.test.ts` | 23 اختبار وحدة. |
| `app/api/exam-prep/__tests__/route.test.ts` | 4 اختبارات تكامل الراوت بموكات كاملة (لا شبكة/لا Supabase). |

### معدلة (تغييراتي فقط — بقية الـdiff في هذه الملفات شغل محلي سابق غير ملتزَم حُفظ كما هو)
| الملف | التغيير |
|---|---|
| `lib/exam-plans.ts` | `.neq("status","proposed")` في `fetchActiveExamPlan` + رسالة MISSING_TABLE تذكر `db/171-exam-prep-journey.sql`. |
| `app/exams/page.tsx` | بانر رابط `/exams/prep` فوق الـhub (باستخدام `next/link`). |
| `components/exams/ExamPaper.tsx` | إصلاح R1 فقط (`useMemo` لـsolvingQuestions). |

**لم يُمسّ:** exam-sessions، exam-sources، diagnostic/replan، ai-credit-guard (الاستيراد فقط)، أي env var، أي سياسة تسعير، أي migration أخرى.

---

## 4. الوظائف التي أصبحت تعمل

1. الطالب يفتح `/exams/prep` → يدخل مادة/موعد/درجة مستهدفة (+ مصادر اختيارية) → يحصل على خطة **مقترحة** بحالة `proposed` مع `needs_approval: true`.
2. يستعرض الخطة، يعدّل عناوين الأيام، يعتمدها ⇒ `active` وتظهر في كارت خطط الامتحان.
3. يستطيع إلغاء المقترح قبل الاعتماد، أو استئناف مقترح معلّق بعد إغلاق الصفحة.
4. الخطط المقترحة لا تسرب إلى كارت الخطط النشطة (`fetchActiveExamPlan` يستثنيها).
5. Standalone Exam كما هو تماماً في `/exams`.

---

## 5. الاختبارات التي تم تشغيلها (فعلياً)

| الفحص | الأمر | النتيجة الفعلية |
|---|---|---|
| وحدة exam-prep | `npx vitest run lib/__tests__/exam-prep.test.ts` | **23/23 ناجح** |
| تكامل الراوت | `npx vitest run app/api/exam-prep` | **4/4 ناجح** |
| الحزمة الكاملة | `npx vitest run` | **4,424 ناجح / 0 فاشل** (354 ملف، 36 skipped كبaseline) |
| Typecheck | `npm run typecheck` (tsc --noEmit) | **نظيف — 0 أخطاء** |
| Lint (النطاق) | `npx eslint app/api/exam-prep components/exams/ExamPrepWizard.tsx lib/exam-prep.ts lib/exam-plans.ts app/exams` | **0 مشاكل** |

*(baseline قبل المهمة: 4,381 ناجح — الفارق +43 = 23 وحدة + 4 راوت + 16 من اختبارات exam-review/quality في Phase 1 السابق)*

### ملاحظة تنفيذية موثقة
أثناء الفحوص لوحظ أن تعديلات bash المباشرة (sed -i / perl -i / node writeFileSync) على ملفات موجودة لا تثبت في بيئة الجلسة — عولج باستخدام أداة التحرير المباشرة، وشُخّص بـprobe file ثم تحقق نهائي بـtsc/eslint/vitest بعد آخر تعديل.

---

## 6. النتائج الفعلية لكل اختبار (ما يثبته)

**وحدة (`exam-prep.test.ts` — 23):**
- تحقق المدخلات: مادة فارغة/طويلة، تاريخ ماضٍ، تاريخ أبعد من 30 يوماً، درجة مستهدفة > 30 حرفاً، مصادر > 10، UUID فاسد ⇒ رفض قبل أي AI.
- عقد الأيام: `planShape(6)` ⇒ الأيام 1..5 review والأخير quiz؛ أيام الموديل تُستبدل إجبارياً بالشكل المعتمد.
- التعديلات: تعديل title/description يقبل؛ أي محاولة تغيير kind/day_number/exam_date تُرفض أو تُتجاهل.
- دورة الحالة: proposed→active مقبول؛ active→active idempotent؛ من archived مرفوض؛ discard على proposed فقط.
- savePrepProposal: يُدخل plan ثم days؛ فشل الأيام ⇒ تنظيف الصف الأب (لا خطة ناقصة).
- fetchProposedPrep/fetchPrepForUser: فلترة status وuser_id تحت RLS.

**تكامل الراوت (`route.test.ts` — 4):**
1. 401 بلا مستخدم.
2. 400 على مدخلات فاسدة — **قبل** أي نداء AI (لا حجز عملي).
3. 200 ⇒ حفظ `status=proposed` + `target_grade="90%"` + 6 أيام (index 5 quiz) + `needs_approval=true` + لا refund.
4. فشل المزوّد ⇒ refund استُدعي + 500 + `exam_plans` فارغة (لا خطة ناقصة).

---

## 7. المشاكل المتبقية

1. **`db/171` غير مطبَّقة على قاعدة البيانات** (مقصود — تنفيذ قاعدة البيانات عرضي للمراجعة). راجع §9.
2. الاختبارات تعتمد stub Supabase — لا E2E حقيقي على Supabase محلي في هذه المرحلة (لا env متاح للاختبار الآمن، ولا يُسمح بلمس Production).
3. تحذير Vitest العام عن `configLoader: 'native'` (قائم قبل المهمة، خارج النطاق).

---

## 8. المخاطر والتأثير على الوظائف الحالية

| الخطر | التقييم | التخفيف |
|---|---|---|
| نشر الكود دون تطبيق db/171 | متوسط | `lib/exam-plans.ts` يفترض وجود `status`؛ إن غاب يظهر مسار MISSING_TABLE برسالة «شغّل الملفين» — فشل واضح لا صمت. **التطبيق additive/آمن مع ROLLBACK موثق.** |
| الصفوف القديمة بلا status | لا شيء | default `'active'` في migration — سلوك قائم بلا تغيير. |
| التحقق من `.neq("status",...)` على أعمدة قديمة | منخفض | إن طُبقت 171 أولاً فلا مشكلة؛ الترتيب موثق في الرسالة. |
| Cost/تكرار AI | منخفض | نفس حارس Credits والـshadow metering المجرَّب في exam-plan؛ العرض/الاعتماد بلا AI وبلا كريدت. |
| الشغل المحلي غير الملتزَم (~44 ملفاً) | — | حُفظ كما هو؛ لم يُستبدل أو يُ reverted شيء. |

---

## 9. ما لم يتم تنفيذه ولماذا

- **تطبيق `db/171` على أي قاعدة بيانات** — القاعدة الصريحة: لا SQL/Migrations بدون عرض للمراجعة. الملف جاهز additive مع ROLLBACK، ويُطبَّق يدوياً في Supabase عند/قبل نشر الكود.
- Phase 2 وما بعدها (Source-Grounded Assessment, Grading, Adaptive, Simulation, Agent integration) — ممنوعة قبل موافقتك.
- E2E على Supabase حقيقي — لا بيئة اختبار آمنة معتمدة متاحة.
- المصادر المختارة في الرحلة تُحفظ في `journey` وتُمرر للتوليد نصياً فقط؛ الاسترجاع الدلالي منها هو جوهر Phase 2.

---

## 10. أدلة معايير القبول

> **المعيار:** «يستطيع الطالب بدء رحلة استعداد، وإدخال بياناته، والحصول على خطة قابلة للمراجعة، ثم اعتمادها، مع بقاء إنشاء الامتحان المنفرد متاحاً.»

| البند | الدليل القابل للتحقق |
|---|---|
| بدء الرحلة وإدخال البيانات | صفحة `/exams/prep` + `ExamPrepWizard` (form step) — مغطاة بتحقق المدخلات (اختبارات 1–9 في وحدة exam-prep: رفض كل مدخل فاسد بـ400 قبل AI). |
| خطة قابلة للمراجعة | savePrepProposal يُخزن `status='proposed'` + العناوين قابلة للتعديل قبل الاعتماد (اختبار applyDayEdits + اختبار الراوت 3). |
| ثم اعتمادها | `approvePrepPlan` proposed→active (اختبارات دورة الحالة) + راوت approve (404/409/400) + تظهر في كارت الخطط لأن `fetchActiveExamPlan` يستثني `proposed` فقط. |
| بقاء الامتحان المنفرد | صفر تعديل منطقي على ExamGenerator/ExamPaper (المنطق)/exam-sessions؛ الحزمة الكاملة 4,424 ناجح تشمل كل اختبارات الامتحانات القائمة (exam-review/quality/sessions). |
| التحقق الآلي | أوامر §5 أعلاه بنتائجها الحرفية. |

---

## ما ينتظر قرارك

1. مراجعة هذا التقرير + `git diff` (الملفات الجديدة §3 + التعديلات الثلاثة على الملفات القائمة).
2. مراجعة `db/171-exam-prep-journey.sql` — اعتماد التطبيق اليدوي في Supabase (عند/قبل النشر).
3. **موافقة صريحة** على بدء Phase 2 (Source-Grounded Assessment) — لن يبدأ أي عمل فيها قبلها.
