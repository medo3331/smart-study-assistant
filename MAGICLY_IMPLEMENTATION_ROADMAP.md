# Magicly Implementation Roadmap — الوثيقة 10 من 10
## خارطة التنفيذ المقترحة (بعد اعتماد التدقيق)

**المنهجية:** مراحل صغيرة بمهام قابلة للفصل وموافقات مستقلة. الترتيب يخدم ثلاث قواعد: **الأمان أولًا، ثم حسم حالة البيانات، ثم التفعيل والتوسع.** كل مرحلة تخرج بحكم قابل للتحقق.

---

## Phase 0 — Security & Data Truth (الأسبوع الأول المقترح)

**الهدف:** إغلاق الثغرات الحرجة وحسم حالة البيانات — شرط لكل ما بعده.

| # | المهمة | الفجوة | الملفات المتوقعة | التحقق |
|---|---|---|---|---|
| 0.1 | فحص مباشر لقاعدة الإنتاج: جداول 161-166، سياسة `knowledge_base` الفعلية، عمودا drift | G1, G2 | SQL قراءة فقط في SQL Editor | تقرير حالة موثق |
| 0.2 | إصلاح سياسة `knowledge_base` على owner-scoped + migration توثيقي للأعمدة السبعة | G2, S8 | migration جديد idempotent | اختبار RLS |
| 0.3 | إغلاق cron fail-open + تسجيل `downgrade-expired` | G4, S3 | `downgrade-expired/route.ts`, `vercel.json` | اختبار: غياب السر = 401 |
| 0.4 | إغلاق 6 مسارات F5 (تغليف lessonPrefix/OCR، نقل page/previousTail، تعقيم systemInstruction، clamp mode) | G5 | `unified-ai.ts`, `unified-ai/route.ts`, `chat/route.ts`, `persona-prompt.ts` | اختبارات adversarial لكل مسار |
| 0.5 | بوابة صور الزوار (منع أو حد) | G6 | `unified-ai/route.ts`, `action-runner.ts` | اختبار زائر بلا كريدت |
| 0.6 | نقل مفتاح OCR سيرفرًا | G7 | env + كود OCR | grep: لا NEXT_PUBLIC للسر |
| 0.7 | Error Boundaries للدرس | G8 | `app/lesson/[dayId]/error.tsx` + boundary | اختبار انهيار أداة |
| 0.8 | تأكيد Backup/PITR + توثيق خطة استرجاع | G20 | لوحة Supabase + doc | اختبار استرجاع على بيئة معزولة |
| 0.9 | تطبيق migrations 161-166 بالترتيب بعد موافقة (161→162→163→164→165→166) مع مقارنة قبل/بعد للـ mastery (موثقة في 166:23-30) | G1 | القاعدة | SELECT تحقق بعد كل تطبيق |

**بوابة الخروج:** كل ثغرة 🔴 مغلقة أو معلنة بموافقة، وحالة القاعدة موثقة.

## Phase 1 — Workspace Core & Contracts

| # | المهمة | الأساس | المخرج |
|---|---|---|---|
| 1.1 | Tool Registry بالعقد الموحد (وثيقة 9 §2) — ترحيل الأدوات الـ 11 تدريجيًا | `MAGIC_ACTION_TOOLS` + `action-runner` | عقد موحد + مصدر سعر واحد |
| 1.2 | Session/Task Manager: ربط المحادثات بالدرس/المهمة | `db/chat.sql` migration | عمود day_id/task_id + فلترة |
| 1.3 | Event & Progress Manager: نقل تقدم الشرائح/البومودورو إلى DB | localStorage patterns موجودة | تقدم عبر الأجهزة |
| 1.4 | Hint Engine في الشات (تلميح متدرج يمنع كشف الحل) + الحالات الاختبارية 1/2/5 | نمط تلميحات المختبر `lib/lab/exercises.ts` | directive + بوابة مستويات + اختبارات |
| 1.5 | تفكيك NotebookEditor على وحدات `lib/notes` | 30 وحدة موجودة | محرر قابل للصيانة |
| 1.6 | توحيد المسارات: دمج تذاكر ×2، أهداف مراحل ×5 → نمط معامل | Audit A §6 | مسارات أقل |

## Phase 2 — Real Execution (Coding Lab الحقيقي)

| # | المهمة | الأساس | التحقق |
|---|---|---|---|
| 2.1 | قرار بيئة التنفيذ (Piston vs Judge0 vs self-hosted) — موافقة مستقلة على الخدمة المدفوعة | `LabExecutionProvider` جاهزة | قرار موثق بميزانية |
| 2.2 | كتابة المحوّل الحقيقي + env + حدود موارد | الواجهة موجودة (~40 سطرًا) | تنفيذ C++/Python/JS حقيقي في بيئة معزولة |
| 2.3 | قرارات تربوية: exact-match على stdout، سياسة hidden tests | `grade.ts` | توثيق |
| 2.4 | Execution logs تشخيصية بسيطة | `lab_attempts` فقط حاليًا | رؤية أعطال المزود |
| 2.5 | Integration test لمسار `/api/lab/run` كاملًا | لا يوجد حاليًا | auth→limit→reserve→insert |
| 2.6 | تفعيل `coding_exercise` كنوع دليل إتقان (المصدر موجود كCHECK، ينقص الكاتب) | `skill_evidence` | الإتقان يتغذى من المختبر فعليًا |
| 2.7 | مسار `/lab` مستقل بجوار نقطة الدخول عبر الشات | LabPanel جاهز | وصول مباشر |

**بوابة الخروج:** الطالب يكتب كودًا، يُنفَّذ معزولًا، يُقيَّم بtest cases حقيقية، ويُسجل إتقانه — **دليل تنفيذ حقيقي معزول مطلوب قبل أي عرض طلابي**.

## Phase 3 — Math & Scientific Tools (أرخص تخصص جديد)

| # | المهمة | ملاحظات |
|---|---|---|
| 3.1 | Equation Workspace + Function Plotter (مكتبات محلية — تكلفة صفر تشغيل) | لا sandbox مطلوب |
| 3.2 | تسجيلهما في الـ Registry (INTERACTIVE_VISUALIZATION) | — |
| 3.3 | تقييم خطوات حل الرياضيات (بداية Output Verification الحقيقي) | يغلق G11 جزئيًا |

## Phase 4 — Specialized Labs (طب / هندسة / محاكاة)

**شرط الدخول:** Phase 2 مكتمل + قرار كل تخصص كTool Entry جديد.
- Medical: يستلزم قرارًا مصدريًا (لا رسومات مولدة كمرجع طبي) — يستفيد من `disclaimer_required` الموجود غير الموصول.
- Simulation: كل محرك يعلن SIMULATION صراحة في العقد — القاعدة الأخلاقية مفروضة في الكود.

## Phase 5 — Learning Intelligence

| # | المهمة | الأساس |
|---|---|---|
| 5.1 | ربط kb-extraction (التغذية) + use_stats (Insights) — أو إزالتهما من المسار | G15 |
| 5.2 | قرار RAG: تفعيل match_knowledge بالembeddings أو إزالة الدالة | G14 |
| 5.3 | Student Skill Graph: عرض الإتقان التراكمي ونقاط الضعف في Progress Panel | `user_weaknesses` جاهزة |
| 5.4 | Adaptive Exercises حسب الفجوات | تلميحات متدرجة + difficulty |
| 5.5 | Learning Improvement Pipeline (مقاييس الحالة العشر من الخطة) | `recordUnderstandingOutcome` موجود |

## Phase 6 — Quality & Scale

- Security review ثانٍ (جرد SECURITY DEFINER G13 + اختبارات اختراق).
- توحيد مكدسات AI (G9) — تدريجي ولا يوقف الميزات.
- Performance/cost: حقن أدوات شرطي، توحيد الأسعار G17.
- Mobile QA + Accessibility.
- **Student Pilot** محدود (النظام الحالي على magiclly.com جاهز للشات الأساسي فورًا).
- Production readiness: مراقبة خارجية (Sentry)، feature flags ديناميكية اختياريًا.

## 6.1. ما يمكن بدؤه فورًا بدون أي انتظار

1. **الشات التكيفي يعمل الآن على magiclly.com** — الفهم والتكييف والتوجيهات READY ومختبرة.
2. Phase 0 كاملة (قراءة أمنية + إصلاحات صغيرة مركزة).
3. Phase 1.4 (Hint Engine) — كله prompt/tests بلا بنية جديدة.

## 7. قواعد الحكم أثناء التنفيذ (من معايير القبول)

- لا تُعلن أداة جاهزة بmock.
- لا نضيف تخصصًا قبل إثبات تخصص سابق.
- كل migration بموافقة منفصلة بعد backup مؤكد.
- كل مرحلة تخرج بتقرير حالة موثق (كما في هذه الجولة).
- الاختبارات البرمجية شرط ضروري لا كافٍ — تجربة الطالب تُختبر بحسابات تجريبية حقيقية قبل أي توسع.
