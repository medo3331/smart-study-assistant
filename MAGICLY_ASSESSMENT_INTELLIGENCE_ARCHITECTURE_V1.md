# Magicly Assessment Intelligence — Architecture v1.0

> **الحالة:** وثيقة مراجعة وتصميم فقط — **صفر كود، صفر قاعدة بيانات، صفر نشر.**
> **النوع:** Phase 0 — Audit & Architecture (أولوية قصوى في خطة الاعتماد).
> **تاريخ الإعداد:** ديسمبر 2025 · **الفرع:** `feat/community-c1-discovery`
> **يبني على:** `EXAMS_PHASE1_AUDIT.md` · `EXAMS_PHASE2_PROPOSAL.md` (المنفَّذ) · `MAGICLY_ACADEMIC_INTELLIGENCE_EVOLUTION_PHASE0.md` · `docs/LESSON_STUDIO_ARCHITECTURE.md`
>
> **الجملة الحاكمة للوثيقة:** الامتحان ليس نهاية عملية التعلم — هو بداية دورة قياس وتطوير. نبني منظومة تعرف ما الذي يعرفه الطالب، وما الذي لا يعرفه، ولماذا أخطأ، وماذا يحتاج لكي يتقن المادة — **فوق** الأنظمة الموجودة، لا موازية لها.

---

## 0) نطاق الوثيقة وقرارات الاعتماد المطلوبة

هذه الوثيقة تجيب على 3 أسئلة قبل أي تنفيذ:

1. **ما الموجود فعلاً في الكود اليوم؟** (Audit مُتحقَّق من الملفات، ليس من الوثائق القديمة)
2. **كيف تُبنى منظومة الـ 6 محركات فوق الموجود؟** (حدود واضحة، عقود بينية، Modular داخل البنية الحالية — لا Microservices)
3. **ما الترتيب الصحيح للتنفيذ؟** (القيمة التعليمية أولاً، مع معايير قبول قابلة للقياس لكل مرحلة)

القرارات الاستراتيجية المعتمدة في هذه الوثيقة (مطابقة لتوجيه صاحب المشروع):

| القرار | القيمة المعتمدة |
|---|---|
| هوية النظام | **Assessment Intelligence** — نظام تقييم وقياس وتطوير، لا مولّد امتحانات |
| مصادر الأسئلة | **Source-first + Curriculum** — كل سؤال مدعوم بمصدر متحقَّق منه |
| محرك المعرفة | **إعادة استخدام الموجود** (`knowledge_base` + `lib/ai/ingest`) — ممنوع محرك موازٍ |
| المستخدم الأول | الطالب داخل Learning Studio و`/exams` |
| المعلم والمدارس | تصميم قابل للتوسع (`org_id` لاحقاً) — ليست أولوية MVP |
| المراقبة بالكاميرا | **مؤجَّلة** نهائياً عن هذه الوثيقة |
| التصحيح | Automatic + AI + Human Review (معايرة عيّنات) |
| Credits | **المحفظة الموحدة** فقط — فصل حق الاستخدام عن تكلفة الذكاء الاصطناعي |
| المعمارية | Modules داخل البنية الحالية بحدود ومسؤوليات مستقلة |
| التسلسل | Audit (هذه الوثيقة) → Architecture → اعتماد → تنفيذ |

---

## 1) Audit — النظام الحالي كما هو في الكود (مُتحقَّق، ديسمبر 2025)

> كل بند أدناه تم التحقق منه من الملفات الفعلية في هذا الـ checkout، وليس من توثيق قديم. ملاحظة تصحيحية للأسماء الواردة في التوجيه الأصلي: لا يوجد ملف باسم `lecture-retrieval.ts` — الاسترجاع الفعلي موزَّع على `lib/ai/retrieval.ts` (الهجين المركزي)، `lib/ai/knowledge/kb-retrieval.ts`، `lib/ai/material-retrieval.ts`، و`lib/ai/lecture-chat-context.ts` (ربط الشات بسياق المحاضرة).

### 1.1 محرك الامتحانات المولَّدة (Exam Engine الحالي) — ✅ مبني ووصل أبعد من تقرير Phase 2

| المكوّن | الحالة | الدليل |
|---|---|---|
| جلسات امتحان + حجز كريدت ذري (1/جلسة) + leases + سقوف ميزانية | ✅ منفَّذ | `db/26-exam-sessions.sql`: 7 RPCs ذرية (`create_exam_session_with_reserve`, claim/renew lease 4 دقائق, سقوف 15 نداء منطقي/45 محاولة مزوّد)، RLS: المالك يقرأ فقط، الكتابة عبر service-role |
| أنواع الأسئلة الثلاثة (MCQ / صح-خطأ / مقالي) + spec (أنواع/صعوبة/عدد 5..20) | ✅ منفَّذ (كان V2 في المقترح) | `lib/ai/exam-review.ts` (1050 سطر): `ExamSpec` · `ExamQuestion` union · validators (رفض مفاتيح زائدة، منع تكرار الاختيارات، دنيا المقالي) · `estimateItemBudget` · GROUNDING (ممنوع تخريف) · دمج وdedupe |
| وضع الموضوع العام (امتحان من موضوع نصي بلا مصدر) | ✅ منفَّذ | `lib/ai/exam-sources.ts`: `ExamSourceKind = "recording" \| "document" \| "topic"` |
| مصادر محاضرات **أو** مستندات | ✅ منفَّذ | `lib/ai/exam-sources.ts`: يقرأ النص المستخرج المفهرس في `knowledge_base` (لا إعادة استخراج — الملف الأصلي غير محفوظ في storage)، تقطيع 3000 حرف، سقف 60,000 حرف/جلسة |
| إجابات الطالب + تصحيح سيرفري + حفظ تلقائي (autosave) | ✅ منفَّذ | `app/api/exam-sessions/[id]/answers/route.ts` (409 سطر): إعادة حساب `is_correct` على السيرفر، `unique(session_id, question_key)`، تصحيح ذاتي للمقالي 0..5، تسليم نهائي → `completed` (مرة واحدة، بعدها 409) |
| `metadata` على الجلسة (مادة/عنوان/spec) | ✅ منفَّذ | `db/48-exam-generator.sql` |
| مسار الاستئناف | ✅ منفَّذ | `GET /api/exam-sessions/[id]` يُعيد حالة البنود بلا `result_json` (sync < 500ms) |
| الواجهة | ✅ منفَّذ | `components/exams/{ExamsHub,ExamGenerator,ExamPaper,ExamRunner,ExamResults}.tsx` + `app/exams/page.tsx` + ربط زر الدرس والمساعد (نمط `?gen=1&subject=&dayId=`) |
| وضع الجلسة | 🟡 واحد فقط | `mode CHECK ('last_minute_review')` — إضافة أوضاع جديدة (تدريبي تكيفي/رسمي) تتطلب migration على الـ CHECK، لا تجاوزاً له |
| ❗ ثغرة: مفتاح الإجابة يصل للعميل | 🔴 **موجودة الآن** | `result_json` (يحتوي `correctAnswer` + التفسيرات) يُقرأ مباشرة من العميل عبر RLS أثناء الحل — `components/exams/ExamPaper.tsx:58` يستخدم `question.correctAnswer`. هذا مخالف تماماً لسياسة البنك الرسمي (§1.2) ويُعالج كأولوية P0 في §8 |

### 1.2 بنك الامتحانات الرسمية — ✅ موجود بأعلى معيار أمني في المشروع

- `past_exams` + `past_exam_questions` (+ إجابات رسمية)، `verification_status` (pending/verified/rejected)، نشر محكوم، `topic_id` → `diagnostic_topics`.
- **سياسة ذهبية قائمة**: `app/api/exam-bank/questions/route.ts` — مفتاح الإجابة (`correct_option_index`) **لا يُسحب من القاعدة أصلاً** (ليس "يُسحب ويُفلتر" — لا يُسحب)، ونفس الشيء لأعمدة التحقق والمصدر. التعليق داخل الملف يوثّق السبب: إعطاء العميل service-role كان سيحل مشكلة النشر بحذف الشرط الذي تعتمد عليه الإجابة.
- انتقال التشخيص مكتمل البنية: `db/phase4-*.sql` (exam-bank schema/security/copy/duplicate، retire diagnostic-question-bank، answers write-lockdown، RPC للبنك).
- امتحان تخطيطي بالمساعد: `lib/exam-plans.ts` + `app/api/exam-plan` (كريدت 3) + `ExamPlanChatCard` + عدّاد تنازلي (`exam-countdown`).

### 1.3 محرك فهم الملفات والمعرفة (Source Engine الحالي) — ✅ هذا هو الأساس الذي يُبنى عليه

- خط استخراج موحّد: `lib/ai/ingest/{document-pipeline,extract-text → page-quality,chapters,classification,summarize,retrieval,embeddings}.ts` — checksum dedupe، فهرسة صفحة-بصفحة في `knowledge_base` مع `source_page` + `chunk_index` + RLS مالك، تصنيف أكاديمي بثقة و`needsConfirmation`.
- استرجاع هجين مركزي: `lib/ai/retrieval.ts` (كلمي مرتَّب + دلالي اختياري عبر `MAGICLY_EMBEDDINGS`) مع استشهاد `source_name · source_page`.
- طبقة معرفة منفصلة إضافية: `lib/ai/knowledge/kb-{extraction,retrieval,server,types}.ts` (استخراج مفاهيم واسترجاعها).
- ربط الشات بالسياق: `lib/ai/lecture-chat-context.ts` + `workspace-source-context.ts` (سياق مسطَّح — ملاحظة تحسين معروفة من Phase 0: حقن فواصل صفحات).
- **خطة تطوير قائمة موثّقة** (`MAGICLY_ACADEMIC_INTELLIGENCE_EVOLUTION_PHASE0.md`): جودة صفحة ثلاثية (confirmed/inferred/unreadable)، فصول، علامات مائية، Vision للصفحات السيئة، كاش بمفتاح `(checksum, processing_version)` — **الامتحانات ستستفيد من هذه الطبقة مباشرة، ولا تنتظرها بالكامل** (انظر §8).

### 1.4 Learning Studio ونقاط الضعف — ✅ بذرة الـ Intelligence Engine موجودة

- `lesson_content` v2 + checkpoints + SRS + محاولات كويز (`lesson_quiz_attempts` — نمط "test cases تُخزَّن سيرفر-فقط لحظة التوليد" في `db/159-lesson-quiz-award.sql`, `db/164-lab-exercises.sql`).
- استخراج نقاط الضعف **بلا AI**: `lib/lesson/weaknesses.ts` (من آخر 5 محاولات + checkpoints) → `app/lesson/[dayId]/studio/practice/WeakPointsQuiz.tsx` (كويز مركّز، practiceOnly).
- جدول `db/user_weaknesses.sql`: `(user_id, subject_id, topic_name, error_count, mastery_level)` — أبسط شكل لقياس الإتقان، لكنه **على مستوى "topic نصي" لا "مهارة" ولا مرتبط بالامتحانات**.
- وضع امتحان داخل الدرس: `practice/ExamMode.tsx` + `practice/LessonQuiz.tsx`.
- تدفق تحديد المستوى عند التسجيل: `app/assessment` + `components/assessment/AssessmentFlow.tsx` (placement 3 أسئلة → خطة مبدئية) — منفصل تماماً عن منظومة الامتحانات.

### 1.5 الأكاديميك إيجنت (Academic Agent) — ✅ جاهز للاستقبال، غير موصول

- **Magic Assistant**: `app/api/magic-assistant/chat` + `lib/agent/{actions,action-runner}.ts` — أدوات موجودة: `quiz`, `web_search`, `diagram`, `image`, `file`, `add_task/list_tasks/complete_task`, `save_memory`, `create_path`, `lab_open`.
- نبض دوري: `app/api/magic/{daily-tasks,proactive,weekly-report,greeting,persona}` — قنوات جاهزة لتلقي نتائج التقييم (تقرير أسبوعي، تنبيهات استباقية).
- بريفينج شخصي نصي بنزاهة معلنة ("NO FABRICATION") + حقل `actions` منظَّم للروابط: `lib/personal-assistant/briefing.ts`.
- سجل وكلاء متخصصين: `lib/ai/agents/registry.ts` — بينهم `exam_solver` (يحل أسئلة خطوة-بخطوة، مدخل رؤية، "never invents answer") و`quiz_generator` و`study_tutor` و`document_analyzer` و`planner`.
- **الفجوة**: نتائج الامتحانات (`exam_session_answers`, النتائج الإجمالية) غير موجودة في سياق الوكيل ولا في التقرير الأسبوعي ولا في الخطة — الربط أحادي الاتجاه حالياً (درس ← امتحان) وليس (امتحان ← خطة).

### 1.6 التقييم العملي والبرمجي (Practical Assessment) — ✅ أساس موجود يُهمل في التقرير الأصلي

- **Coding Lab**: `db/164-lab-exercises.sql` (تمارين مع test cases تُخزَّن سيرفر-فقط) + `app/api/lab/run` (تنفيذ معزول، كريدت `lab-run`) + لغات `python/js/java/cpp/c` (`lib/agent/actions.ts:156`).
- هذا يوفّر نواة "امتحان كود يُنفَّذ ويُقاس بنتائجه" **بدون أي بناء جديد** — التقييم العملي في Magicly يبدأ من هنا.

### 1.7 الكريدتس (المحفظة الموحدة) — ✅ ناضجة وتفرض النمط

- `lib/ai/ai-credit-guard.ts`: `guardAiAccessAndReserve` + `refundAiCreditIfNeeded` + `settle` — reserve/refund **idempotent بـ refId** ثابت للعملية.
- تسعير مركزي: `lib/ai/credit-pricing.ts` — `CREDIT_COSTS` (Server هو سلطة التكلفة الوحيدة؛ العميل لا يرسل تكلفة أبداً) + ملفات وحدة اقتصادية موثّقة (`MAGICLY_CREDITS_PRICING_AND_UNIT_ECONOMICS.md`, shadow metering, reconciliation).
- امتحانات حالياً: توليد جلسة = 1، امتحان تخطيطي = 3. **لا يوجد** تسعير لتصحيح AI أو خطط علاجية أو تحليل أخطاء — مطلوب في §5.

### 1.8 خلاصة الـ Audit — خريطة إعادة الاستخدام مقابل الفجوات

| المحرك المقترح | الموجود (يُعاد استخدامه) | الفجوة الحقيقية |
|---|---|---|
| 1. Source Engine | فهرسة `knowledge_base` صفحة-بصفحة + استرجاع هجين + `exam-sources.ts` + جودة صفحات قيد البناء | **لا يوجد تحقق أن الاقتباس يدعم السؤال والإجابة فعلاً** — الـGROUNDING برومبت فقط، لا Gate |
| 2. Question Engine | توليد 3 أنواع + validators + بنك رسمي بـ`verification_status` | لا Gate متعدد المراحل (دقة الإجابة، جودة المشتتات)، لا بنك قابل لإعادة الاستخدام للامتحان المولَّد، لا ربط بالمناهج الرسمية |
| 3. Exam Engine | جلسات + كريدت + leases + استئناف + إجابات + UI كامل | وضع واحد فقط، لا توقيت/نسخة مجمدة للامتحان الرسمي، لا Blueprint توزيع |
| 4. Grading Engine | تصحيح آلي سيرفري لـMCQ/TF + تصحيح ذاتي للمقالي | لا تصحيح AI للمقالي (مسجَّل Tech Debt V2)، لا Rubrics مطبَّقة، لا درجات جزئية، لا معايرة بشرية |
| 5. Intelligence Engine | `user_weaknesses` + استخراج ضعف الدرس بلا AI + `exam-topics.ts` (تجميع حسب الموضوع من نتائج موجودة) | لا تصنيف لنوع الخطأ (سوء فهم/نسيان/حساب/فهم السؤال)، لا نموذج إتقان لكل مهارة، لا تمييز ضعف الطالب عن ضعف السؤال |
| 6. Learning Recovery | WeakPointsQuiz داخل الدرس + SRS في lesson_content | لا خطة علاجية آلية بعد الامتحان، لا إعادة اختبار مجدولة عبر المنظومة، لا ربط بالوكيل الأكاديمي |

**الاستنتاج المعماري:** لا نبني أي محرك من الصفر. نبني 4 أشياء جديدة فقط — (أ) Quality Gate متعدد المراحل، (ب) طبقة المهارات والإتقان فوق `user_weaknesses`، (ج) خطاطيف الربط بالوكيل الأكاديمي، (د) بذرة بنك أسئلة موحّد — ونمدّد كل ما عداه.

---

## 2) المعمارية النهائية — المحركات الستة (Modular داخل البنية الحالية)

المحركات **حدود معمارية ومسؤوليات**، وليست خدمات منفصلة. كل محرك = مجموعة ملفات/جداول/عقود واضحة داخل نفس التطبيق، تُستدعى كدوال sيرفيرية مباشرة.

```
Magicly Assessment Intelligence
═══════════════════════════════════════════════════════════════

 1. Source Engine            2. Question Engine
 (lib/ai/ingest +            (lib/ai/exam-review.ts
  lib/ai/retrieval.ts         + lib/ai/exam-quality.ts (جديد)
  + lib/ai/exam-sources.ts)   + question_banks (جديد)
        │                            │
        └──────────┬─────────────────┘
                   ▼
 3. Exam Engine              4. Grading Engine
 (exam_sessions RPCs         (answers route (موجود)
  + exam-blueprints (جديد)    + lib/ai/grading.ts (جديد)
  + أوضاع الجلسة)             + rubrics)
        │                            │
        └──────────┬─────────────────┘
                   ▼
 5. Intelligence Engine      6. Learning Recovery
 (assessment-skills (جديد)   (recovery_plans (جديد)
  + mistakes taxonomy         + SRS من lesson_content
  + skill_mastery)            + WeakPointsQuiz مُعامَم)
        │
        ▼
 Academic Agent (موجود: magic-assistant + briefing + weekly-report)
 يستقبل نتائج التقييم ← يحدّث الخطة والتجربة التعليمية
```

### 2.1 العقود بين المحركات (Engine Contracts)

كل محرك يُعرَّف بعقده المدخلة/المخرجة — أي مكوّن يستخدم محركاً يمر عبر العقد، لا عبر جداول المحرك الداخلية:

| العقد | الشكل (تصميم، لا كود نهائي) | المالك |
|---|---|---|
| `SourceContext` | `{ sourceId, kind: recording\|document\|topic\|curriculum, title, chunks[], pages[]{no, quality, text}, confidence }` — مخرج `exam-sources.ts` الحالي مُوسَّع بجودة الصفحة | Source Engine |
| `QuestionCandidate` | `{ question, type, options?, correct?, modelAnswer?, rubric[], sourceRef: { sourceId, page?, quote }, difficulty, skillId? }` — يمر عبر Gates (§6) قبل أن يصبح `Question` | Question Engine |
| `ExamBlueprint` | `{ scope, topicDistribution, typeDistribution, difficultyTarget, questionCount, timingSec?, freezeVersion? }` | Exam Engine |
| `GradingResult` | `{ perQuestion: { key, isCorrect?, score?, maxScore, feedback? }, totals, auto\|self\|ai }` | Grading Engine |
| `AssessmentOutcome` | `{ sessionId, skills: [{ skillId, mastery, evidence }], mistakes: [{ key, category, skillId }], weakPoints[] }` — **العقد الوحيد الذي يراه Academic Agent** | Intelligence Engine |
| `RecoveryPlan` | `{ planId, steps: [{ skillId, resource: lesson\|lecture\|document, retestAfter }], status }` | Learning Recovery |

قاعدة صارمة: **Academic Agent لا يقرأ جداول الامتحانات مباشرة أبداً** — يستهلك `AssessmentOutcome` فقط. هذا يحمي الوكيل من أي تغيير مستقبلي في schema الامتحانات، ويعزل بيانات الإجابات الصحيحة.

### 2.2 التمييز الإلزامي: امتحان قياس رسمي ≠ اختبار تدريبي تكيفي

| | امتحان قياس رسمي (Formal) | اختبار تدريبي تكيفي (Adaptive Practice) |
|---|---|---|
| الهدف | قياس مرجعي قابل للمقارنة عبر الزمن | تعلّم أسرع |
| الأسئلة | **نسخة مجمدة** (freeze) عند النشر — لا تتغير | تُبنى لحظياً من البنك حسب الإتقان |
| التكيّف | ممنوع — ثابت بالكامل | أسئلة تالية تتغير حسب الأداء |
| مقارنة الدرجات | صالحة (نفس النسخة) | **غير صالحة مقارنةً بالرسمي — تُعرض بمعزل عنه** |
| الكريدت | توليد/نشر مدفوع؛ الحل والعرض مجاني | التوليد مدفوع؛ إعادة الحل مجانية |
| التنفيذ | لاحقاً (Phase 3) — `mode` جديد + snapshot | يمتد من الوضع الحالي |

قاعدة المنتج: أي واجهة تعرض درجات النوعين معاً يجب أن تُسمّيهما بشكل مختلف صريح ("نتيجة امتحان رسمي" مقابل "مؤشر تدريب") — لا تُقارنان أبداً في نفس الرسم.

---

## 3) Data Model والعلاقات والصلاحيات (تصميم — لا migration يُنفَّذ الآن)

### 3.1 الجداول الموجودة التي تُبنى عليها (لا تُمسّ)

`exam_sessions` (+`metadata`, mode CHECK) · `exam_session_items` (`result_json`) · `exam_session_answers` · `past_exams`/`past_exam_questions`/`past_exam_answers` · `exam_bank*` (phase4) · `diagnostic_topics` · `user_weaknesses` · `knowledge_base` · `documents` · `lesson_content` (+checkpoints/SRS) · `lesson_quiz_attempts` · `lab_exercises` · جداول الكريدتس.

### 3.2 الإضافات المقترحة (Migration مستقبلية واحدة أو اثنتين، additive بالكامل — نمط `db/46`/`db/47`/`db/48`)

#### أ) `assessment_skills` — المهارات والأهداف التعليمية (Skill & Knowledge Mapping)

```sql
assessment_skills (
  id uuid pk,
  scope text check in ('lecture','document','chapter','subject','curriculum_unit'),
  scope_id uuid,                -- مصدر التعريف (محاضرة/فصل/مستند/وحدة منهج)
  subject_name text,            -- نفس نمط ربط المواد بالاسم في المنظومة الحالية
  skill_key text,               -- مفتاح مستقر مثل "subnetting" — للتجميع عبر الامتحانات
  title text, description text,
  source_ref jsonb,             -- { sourceId, pages } — من أين عُرّفت المهارة
  extraction_status text,       -- pending | ready | failed
  created_at, updated_at,
  unique (scope, scope_id, skill_key)
)
```

- تُشتق **بلا AI وقت الامتحان**: عند فهم المحاضرة/المستند (نفس لحظة `kb-extraction`) تُستخرج 3..8 مهارات وتُخزَّن. الامتحان يختار منها — لا توليد مفاهيم جديد كل جلسة.
- `skill_key` المستقر هو ما يسمح بتراكم الإتقان عبر محاضرات مختلفة ("Subnetting" في محاضرة 1 ومحاضرة 7 = مهارة واحدة).

#### ب) `skill_mastery` — إتقان الطالب لكل مهارة (بديل تطويري لـ`user_weaknesses`، لا بديل هدّام)

```sql
skill_mastery (
  user_id, skill_id → assessment_skills,
  mastery numeric 0..1, attempts int, correct int,
  last_seen_at, evidence jsonb,        -- آخر مخرجات AssessmentOutcome الداعمة
  updated_at,
  primary key (user_id, skill_id)
)
```

- `user_weaknesses` يبقى كما هو للاستهلاك الحالي (Navigator/WeakPointsQuiz)؛ `skill_mastery` هو المصدر الجديد ويُزرَع منه تحديث لـ`user_weaknesses` حتى تتحدث كل القارئات تدريجياً.

#### ج) `exam_mistakes` — Mistake Intelligence (تصنيف نوع الخطأ)

```sql
exam_mistakes (
  id, user_id, session_id, question_key,
  skill_id, chosen jsonb, expected jsonb,
  category text check in ('misconception','forgetting','calculation','misread_question','knowledge_gap','careless'),
  confidence numeric, rationale text,   -- تعليل موجز من التحليل (بلا إجابة صحيحة نصاً للعميل)
  classified_by text,                   -- rules | ai
  created_at
)
```

- القاعدة الأولى بلا AI: إجابة صحيحة على سؤال آخر من نفس المهارة في نفس الجلسة ⇒ لا `knowledge_gap` (أرجح `careless`/`misread`). الـAI (تصنيف رخيص، برومبت واحد لكل ورقة) يصنّف الباقي ويُكتب عبر service-role.

#### د) `recovery_plans` + `recovery_steps` — Automatic Recovery Plan

```sql
recovery_plans ( id, user_id, session_id, status, created_at, completed_at )
recovery_steps (
  id, plan_id, skill_id,
  resource_kind text check in ('lesson','lecture','document_pages','practice_quiz','lab'),
  resource_id, retest_after timestamptz,   -- يُحسب من SRS الموجود في lesson_content
  status text check in ('pending','done','retested','passed'),
  retest_question_keys jsonb               -- أسئلة متابعة من البنك لنفس المهارة — لا توليد جديد
)
```

#### هـ) `question_bank_items` — بنك أسئلة موحّد (بذرة، يخدم إعادة الاستخدام والجودة إحصائياً)

```sql
question_bank_items (
  id, owner_scope text check in ('user','global'),
  owner_id uuid,                         -- null للـglobal
  source_kind, source_id, source_ref jsonb,   -- { page, quote, verified }
  question jsonb,                        -- نفس union الأنواع الثلاثة الموجودة
  skill_id, difficulty, topic_id,
  verification_status text,              -- نفس نمط البنك الرسمي: pending|verified|rejected
  usage_count, correct_rate,             -- لتحليل جودة السؤال إحصائياً (Phase 3)
  created_at
)
```

- عند التوليد تُخزَّن الأسئلة هنا **إضافةً إلى** `result_json` (التوافق للخلف: الورقة تبقى تعمل كما هي). إعادة عرض/إعادة حل الامتحان تقرأ من الورقة المحفوظة — **صفر تكلفة توليد**.
- أسئلة إعادة الاختبار العلاجية تُسحب من هنا أولاً (نفس المهارة، `verified`) — توليد جديد استثناء لا قاعدة.

#### و) امتحان رسمي مجمد (Phase 3)

`exam_versions` (snapshot لأسئلة النسخة + الإعدادات عند النشر + hash) — لا يُصمَّم بالتفصيل الآن، يكفي أن يبقى `question_bank_items.verification_status` و`exam_bank_items` جاهزين ليصبحا مصدر النسخ المجمدة.

### 3.3 الصلاحيات (RLS) — نفس النمط المجرَّب، بلا استثناءات

| القاعدة | التطبيق |
|---|---|
| المالك يقرأ؛ الكتابة عبر service-role/RPC | كل جداول الطالب الجديدة (`skill_mastery`, `exam_mistakes`, `recovery_*`, إجابات) — لأن التصحيح والتحليل يحدثان على السيرفر |
| `force row level security` + سياسة select واحدة | نمط `db/48` حرفياً |
| مفتاح الإجابة لا يغادر السيرفر | §7-س1 — القيد الأول في كل SELECT جديد |
| عزل مؤسسي مستقبلي | كل جدول جديد يحصل من اليوم على خطة واضحة: أعمدة `org_id` **لا تُضاف الآن**، لكن الـ`owner_scope` في `question_bank_items` يسمح بإضافة `org_id` لاحقاً بلا إعادة تصميم |
| الأطفال والخصوصية | لا جمع لأي بيانات جديدة عن هوية الطالب — كل الجداول تحمل فقط `user_id` الموجود أصلاً. تصنيف الأخطاء يحلل **نص الإجابة والسؤال**، لا سلوكاً بيئياً (لا كاميرا، لا شاشة، لا توقيت ضغطات) |

---

## 4) التكاملات

### 4.1 مع Learning Studio (نقطة البداية — المستخدم الأول)

- **دخول**: زر «اختبر فهمك في الدرس ده» (موجود) يصبح مدخل الامتحان المولَّد من مصادر الدرس (`dayId` → `source_lecture_id` → مصادر جاهزة).
- **مخرج**: نتيجة الامتحان تكتب في `skill_mastery` للمهارات المرتبطة بمهارات الدرس نفسه (نفس `skill_key` من checkpoints حيث أمكن) — فيرى WeakPointsQuiz والـNavigator التحديث بلا تغيير في واجهتيهما.
- قاعدة: Learning Studio يستهلك `AssessmentOutcome`/`skill_mastery` — لا يقرأ `result_json` أبداً.

### 4.2 مع محرك فهم الملفات (اقتران طبيعي لا اعتماد متسلسل)

- الامتحان يقرأ من `knowledge_base` عبر `exam-sources.ts` (موجود) — يرث تلقائياً أي تحسين جودة صفحات/فصول/علامات مائية يجيء من خطة Phase 0 لفهم الملفات.
- **لا تنتظر** اكتمال طبقة الجودة: الأسئلة تُولَّد اليوم بنص مصدرها الصفحات المقروءة، وGate الاقتباس (§6) يعمل على النص المتاح. عند اكتمال `page_quality` يُضاف شرط: لا سؤال من صفحة `unreadable` — سطر واحد في `exam-sources`.
- المهارات (`assessment_skills`) تُشتق في نفس لحظة `kb-extraction` — نداء AI واحد مشترك يخدم الفهم والامتحان معاً (وفق مبدأ الكاش بالـ`processing_version` الموثّق في Phase 0).

### 4.3 مع Academic Agent (الحلقة الأخيرة — هي ما يجعل الامتحان «بداية» لا «نهاية»)

ثلاث خطاطيف فقط، كلها فوق قنوات موجودة:

1. **بعد كل تسليم**: الراوت المسؤول عن التسليم يكتب ملخص `AssessmentOutcome` في سياق الوكيل (نفس نمط `save_memory` الموجود في `MAGIC_ACTION_TOOLS`) — يصبح «المساعد يعرف أنك أخطأت في Subnetting» حقيقة لا وعد.
2. **البريفينج والتقرير الأسبوعي**: `lib/personal-assistant/briefing.ts` + `app/api/magic/weekly-report` يقرآن آخر `AssessmentOutcome`/`skill_mastery` — نص صادق ("مفيش بيانات" إن لم توجد، بذات فلسفة NO FABRICATION) + `actions` جاهزة (`href: /exams?…`).
3. **Proactive**: `app/api/magic/proactive` يستهلك `recovery_plans.retest_after` — «اختبار المتابعة لخلص أسبوع» يصبح تنبيهاً استباقياً حقيقياً.

---

## 5) تكامل Credits والتكلفة المتوقعة

### 5.1 المبادئ المعتمدة (من توجيه صاحب المشروع — كاملة بلا نقصان)

1. كل عملية AI تمر عبر `guardAiAccessAndReserve` + `refId` ثابت + `refundAiCreditIfNeeded` — **ممنوع أي wallet أو تسعير موازٍ**.
2. **فصل حق الاستخدام عن تكلفة الذكاء الاصطناعي**: عرض امتحان موجود، استعراض النتيجة، حل امتحان رسمي منشور، إعادة حل تدريبي — **كلها مجانية بلا أي نداء AI**. الاشتراك لا يُفرض على من يريد فقط أن يحل امتحاناً موجوداً.
3. الأسئلة الموضوعية (MCQ/TF) وتصحيحها الآلي: **صفر كريدت** — لا استدعاء نموذج.
4. تخزين نتائج التوليد والتحليل القابل لإعادة الاستخدام: `result_json` (موجود) + `question_bank_items` (جديد) + `assessment_skills` (مشتقة مرة واحدة عند الفهم، مشتركة عبر checksum) — التوليد المتكرر لنفس المادة يجب أن ينقص لا يزيد.
5. **الحجز قبل التنفيذ ثم التسوية أو الاسترجاع حسب الاستهلاك الفعلي** — النمط الذري الموجود في `create_exam_session_with_reserve` هو المرجع.

### 5.2 تسعير مقترح (يُضاف إلى `CREDIT_COSTS` — أرقام أولية للمراجعة مع نموذج الوحدة الاقتصادية)

| العملية | الكريدت المقترح | الأساس |
|---|---|---|
| توليد جلسة امتحان (موجود) | 1 | كما هو |
| امتحان تخطيطي بالمساعد (موجود) | 3 | كما هو |
| **تصحيح مقالي بالـAI** (Phase 2 من الخطة) | 1 / ورقة (مستقلة عن حجمها) | برومبت واحد لكل ورقة بروبايت |
| **تصنيف الأخطاء بالـAI** (ورقة بعد التسليم) | 1 / ورقة، **مرة واحدة فقط** (النتيجة تُخزَّن في `exam_mistakes` ولا يُعاد التحليل أبداً) | نداء رخيص، قابل للتحويل لقواعد جزئياً |
| **خطاطيف الوكيل** (ملخص/خطة علاجية بعد الامتحان) | 1 | نداء واحد عبر الموجود |
| Quality Gates (§6) | **ضمن كريدت التوليد نفسه** — لا كريدت إضافي على الطالب | Gates نداءات تحقق صغيرة داخل نفس الجلسة ضمن سقف الميزانية الحالي (15 منطقية) |
| عرض/حل/استعراض نتيجة | **0** | بلا AI |

### 5.3 حمايات التكلفة

- سقوف الجلسة القائمة (60k حرف/9 قطع/15 نداء/45 محاولة) تبقى **سلطة القاعدة** — أي Gate جديد يُحسب ضمنها، وإلا فشل نظيف بـrefund.
- `Cost per Exam` مؤشر رسمي (§9) يُقاس من سجلات الكريدتس الموجودة — لا قياس موازٍ.
- كاش مخرجات AI بمفتاح `(checksum, processing_version)` (قرار موثّق من Phase 0) يشمل المهارات المستخرجة — نفس المستند لا يُفهم ولا يُسأل مرتين.

---

## 6) سياسات جودة الأسئلة والتصحيح — Quality Gate متعدد المراحل

> المبدأ من توجيه صاحب المشروع: **مش كل سؤال له اقتباس يبقى سؤالاً صحيحاً**. الوجود منفصل عن الصحة.

### 6.1 Gates الأسئلة (تسلسل إلزامي — سؤال لا يجتاز لا يظهر)

| Gate | ما يفحصه | كيف (مرحلة MVP → لاحقاً) |
|---|---|---|
| **G1 — بنية** (موجود) | الأنواع، المفاتيح، 4 خيارات بلا تكرار، دنيا المقالي، dedupe | validators `exam-review.ts` الحالية — كما هي |
| **G2 — تمركز المصدر** (جديد) | الاقتباس `sourceRef.quote` **موجود حرفياً** (بعد تطبيع مسافات/تشكيل) في نص المصدر المُشار إليه | فحص نصي حتمي على السيرفر — رخيص وحاسم؛ يرفض الاقتباس المخترع 100% |
| **G3 — دعم الإجابة** (جديد) | أن الاقتباس **يدعم السؤال والإجابة النموذجية فعلاً** (استنتاج غير مدعوم = رفض) | نداء تحقق AI صغير لكل دفعة أسئلة (سؤال+إجابة+اقتباس → يدعم/لا يدعم + سبب) ضمن ميزانية الجلسة؛ مؤجل للنسخة المدفوعة فقط |
| **G4 — دقة المشتتات** (جديد) | الإجابة الصحيحة فريدة فعلاً والمشتتات غير الحقّة خاطئة بوضوح | يُدمج في نداء G3 (حكم واحد: question/options/correct على المصدر) |
| **G5 — معايرة إحصائية** (Phase 3) | ضعف السؤال نفسه (نسبة صحيح < عتبة، تمييز سالب) | من `correct_rate` في `question_bank_items` — يحتاج بيانات استخدام أولاً |

سياسة الفشل: سؤال يفشل G2/G3/G4 ⇒ **يُحذف من الورقة ولا يُستبدل بنداء إصلاح إلا ضمن الميزانية** (نفس سياسة `SPEC_UNFULFILLED` الحالية) — لا تُعرض أوراق ملوثة أبداً.

مقاييس الجودة تُسجَّل من اليوم: `Source Support Rate` (نسبة الأسئلة التي نجت من G2/G3) و`Answer Accuracy` (عينة G3) — هما اللذان يقيسان هل الـGate يعمل، قبل أي ادعاء.

### 6.2 سياسة التصحيح (Automatic + AI + Human Review)

1. **Automatic** (MCQ/TF): سيرفري حتمي — موجود، صفر كريدت، مرجع الحقيقة `result_json` على السيرفر.
2. **AI Grading للمقالي**: Rubric-driven — `rubric[]` موجودة أصلاً في أسئلة `essay`؛ الدرجة = تطابق الطالب على نقاط الـRubric (0..maxScore مع درجات جزئية)، مع تعليل قصير لكل نقطة مفقودة. يستبدل تدريجياً التصحيح الذاتي (يبقى خياراً).
3. **Human Review / معايرة**: عيّنات عشوائية (تبدأ 10% وتهبط بالثقة) تُعرض للمراجعة، ومقياس `Grading Agreement` (اتفاق AI مع المعلم) هو مؤشر الاعتماد. **بلا معلمين حقيقيين في MVP** تُعامل إجابات G3/الإجابة النموذجية كمرجع المعايرة الأولي — وتبقى السياسة جاهزة للمعلم (Phase 4).
4. **التمييز بين ضعف الطالب وضعف السؤال**: أي تحليل إتقان يستثني الأسئلة التي فشلت عتبات G5 — بيانات مهارة نظيفة لا تُبنى على أسئلة مكسورة.

---

## 7) Security & Privacy Review

### س1 — مفتاح الإجابة يصل للعميل في الامتحان المولَّد 🔴 (P0 — إصلاح شرط لكل ما بعده)

- **الدليل**: `result_json` يُقرأ مباشرة من العميل عبر RLS أثناء الحل، و`components/exams/ExamPaper.tsx:58` يستهلك `question.correctAnswer` — أي أن مفتاح الإجابة والتفسيرات في payload الشبكة أثناء الحل.
- **المقارنة**: البنك الرسمي يعلن صراحة أن المفتاح "لا يغادر قاعدة البيانات أبداً" (`app/api/exam-bank/questions/route.ts`) — الامتحان المولَّد مخالف لمعيارنا الذهبي.
- **الإصلاح المعماري** (تصميمي — لا يُنفَّذ الآن): إسقاط سيرفري — مسار قراءة الورقة يُعيد الأسئلة **بلا** `correctAnswer`/`explanation`/`modelAnswer` (نفس فلسفة "never fetched, not filtered")، والتسليم يحسب التصحيح سيرفرياً (موجود)، والمراجعة بعد التسليم تُظهر الإجابات من مسار التصحيح. RLS المباشر على `exam_session_items` يُقيَّد إلى select بالحد الأدنى أو يُستبدل بمسار إسقاط.

### س2 — نمط RLS

كل إضافة في §3 تتبع النمط المجرَّب: `force row level security` + سياسة select للمالك + كتابة service-role فقط، مع اختبار migration بأسلوب `migration-168.test.ts`. لا استثناءات حتى لجداول "القراءة فقط" — الخبرة المتراكمة في هذا المشروع أن كل جدول بلا قفل يُساء استخدامه لاحقاً.

### س3 — عزل البيانات المؤسسية

المدارس/الفصول (Phase 4) تعني بيانات أطفال تحت إدارة جهة: لا يُبنى أي من MVP على افتراض جدول مشترك. `owner_scope` + خطة `org_id` (§3.3) تكفي الآن؛ الفصل الفعلي للـRLS المؤسسي شرط دخول Phase 4، لا تحسين لاحق.

### س4 — خصوصية الأطفال

- لا مراقبة كاميرا/شاشة/ضغطات — مؤجَّلة نهائياً ومدونة في §0.
- تصنيف الأخطاء يعالج نص السؤال والإجابة فقط؛ لا يخزّن تعليقاً نفسياً أو حكماً على الطالب كشخص — `rationale` في `exam_mistakes` وصف تقني للخطأ.
- بيانات التقييم محصورة بـ`user_id` المملوك أصلاً؛ لا مصادر هوية جديدة تُجمع.

### س5 — الوكيل والتحقق

- Academic Agent يستهلك `AssessmentOutcome` فقط — لا صلاحية قراءة إجابات صحيحة أو أوراق خام.
- أي مخرج وكيل يذكر نتائج امتحان يُتحقق منه ضد السجل (نفس فلسفة citations المُتحقَّقة في DeckPanel/Phase 0) — الوكيل لا يخترع درجات.

### س6 — حدود المدفوعات

- الحجز الذري قبل التنفيذ + refund عند فشل أي Gate — الطالب لا يدفع عن ورقة لم تُسلَّم.
- لا تكلفة خفية: شاشة التوليد تعلن الكريدت قبل الضغط (موجود) — نفس الظهور للعمليات الجديدة (تصحيح AI/خطة علاجية).

---

## 8) خطة التنفيذ المُعاد ترتيبها — القيمة التعليمية أولاً

> عن تقرير Phase 2 الأصلي: مُنفَّذ فعلاً ويُعتمد كخط أساس. الخطة أدناه تبدأ **بعد** خط الأساس، بالترتيب الذي يجعل كل مرحلة تضيف قيمة تعليمية قابلة للقياس، لا قدرات معزولة.

### Phase 0 — Audit & Architecture ✅ (هذه الوثيقة)

المخرجات: هذا الملف. **معيار القبول:** اعتماد صاحب المشروع على المعمارية وترتيب المراحل والقرارات العشرة في §0.

### Phase 1 — Source-grounded Exam MVP مُحصَّن (أولوية قصوى — أسبوعان تقديريان)

| # | العمل | النوع |
|---|---|---|
| 1.1 | إصلاح تسريب مفتاح الإجابة (§7-س1) + إسقاط سيرفري لورقة الحل | أمان |
| 1.2 | Gate G2 (تحقق الاقتباس حتمي) في خط التوليد + تخزين `source_ref` لكل سؤال في `result_json` | جودة |
| 1.3 | Gate G3/G4 (دعم الإجابة والمشتتات) كنداء تحقق ضمن ميزانية الجلسة | جودة |
| 1.4 | بذرة `question_bank_items` (تخزين متوازٍ عند التوليد + `verification_status`) | بنية |
| 1.5 | مراجعة الأسئلة: واجهة تعديل/رفض سؤال قبل بدء الحل (يرفع `Question Acceptance` من اليوم الأول) | تجربة |
| 1.6 | قياس `Source Support Rate` و`Answer Accuracy` من سجلات الـGates | قياس |

**معايير القبول والاختبارات:** (أ) اختبارات validators الحالية تظل خضراء + اختبارات جديدة لـG2 (اقتباس مخترع ⇒ رفض حتمي، تطبيع المسافات/التشكيل) وG3/G4 (استنتاج غير مدعوم ⇒ رفض) — نمط `exam-review.test.ts`/`exam-sources.test.ts` الموجود. (ب) اختبار أمان: أي استجابة ورقة قبل التسليم **لا تحتوي** `correctAnswer` (اختبار على مستوى الـroute، نمط تعليق `exam-bank/questions`). (ج) قبول تشغيلي: امتحان من محاضرة + مستند + موضوع عام يكتمل بـ`Source Support Rate ≥ 85%`، ولا يُخصم كريدت عند فشل (refund يتحقق آلياً). (د) Gates: typecheck + `test:all` الموجودة.

### Phase 2 — Academic Intelligence (قلب المنظومة — أسبوعان-ثلاثة)

| # | العمل |
|---|---|
| 2.1 | `assessment_skills` + اشتقاق المهارات في لحظة `kb-extraction` (نداء مشترك) |
| 2.2 | `skill_mastery` + تحديثه من نتائج الامتحانات (وعكسه في `user_weaknesses` حتى تتحدث القارئات) |
| 2.3 | `exam_mistakes` — تصنيف أخطاء بقواعد أولاً ثم AI لكل ورقة (مرة واحدة، مخزَّن) |
| 2.4 | `recovery_plans/recovery_steps` — خطة علاجية آلية بعد التسليم (موارد درس/محاضرة/صفحات) + إعادة اختبار مجدولة عبر SRS الموجود، أسئلة المتابعة من البنك (1.4) لا توليد جديد |
| 2.5 | خطاطيف Academic Agent الثلاثة (§4.3): save_memory بعد التسليم + بريفينج/تقرير أسبوعي + proactive للمتابعة |
| 2.6 | WeakPointsQuiz يقرأ من `skill_mastery` (نفس واجهته — مصدره يتطور) |

**معايير القبول والاختبارات:** (أ) اختبار العقد: `AssessmentOutcome` وحيد الشكل تستهلكه ثلاث واجهات (درس/بريفينج/وكيل) بلا قراءة مباشرة لأي جدول امتحانات. (ب) حلقة القياس كاملة: امتحان ⇒ مهارات محدثة ⇒ خطأ مصنَّف ⇒ خطة علاجية ⇒ إعادة اختبار مجدولة ⇒ تحديث إتقان — تُغطى باختبار تكاملي واحد يمر عبر كل الحلقات. (ج) مؤشرا `Mastery Improvement` و`Error Recovery Rate` يُحسبان فعلياً من البيانات (حتى لو لم يُعرضا في واجهة بعد). (د) خصوصية: اختبار أن `exam_mistakes.rationale` لا يحوي الإجابة الصحيحة نصاً.

### Phase 3 — Advanced Assessment (بعد إثبات حلقة التعلم)

- Adaptive Testing للتدريب (وضع جلسة جديد عبر migration على الـCHECK — لا تجاوز) + فرض تمييز العرض بين الرسمي والتدريبي (§2.2).
- Rubric AI Grading للمقالي بدرجات جزئية + عيّنات معايرة (`Grading Agreement`).
- تحليل جودة الأسئلة إحصائياً (G5: `correct_rate`, تمييز) — يستثني الأسئلة المكسورة من تحليل الإتقان.
- الاختبارات العملية: امتحان كود فوق Coding Lab (`lab_exercises` + `lab/run` + test cases سيرفر-فقط) — تجارب عملية وحل حالات تليه.
- امتحان رسمي مجمد (`exam_versions` snapshot عند النشر) + توقيت معلن.

**معايير القبول:** امتحان تكيفي لا يعرض درجة قابلة للمقارنة بالرسمي (اختبار واجهة) · تصحيح AI يحقق `Grading Agreement ≥ 80%` على العيّنات قبل اعتماده افتراضياً · تمرين كود يُصحَّح من نتائج التنفيذ المعزول لا من نص الإجابة.

### Phase 4 — Education Ecosystem (معلم/فصول/مدارس/مناهج رسمية/ولي أمر/تقارير مؤسسية)

شرط الدخول: `org_id` + RLS مؤسسي مُراجَع (§7-س3)، `curricula.json`/`subjects.json` الحالية تُرتقى لجداول منهج مرتبطة بـ`assessment_skills`. تصميم قابل للتوسع منذ اليوم الأول — تنفيذ لاحق.

### Phase 5 — Advanced Capabilities (كلها مؤجَّلة صراحة)

صوتي، خط يد، محاكاة رسمية عالية الدقة، مراقبة اختيارية — لا شيء منها يعتمد عليه في تصميم Phases 1..4 (مبدأ: بنية عامة + إطلاق تدريجي).

---

## 9) مؤشرات النجاح (KPIs المعتمدة)

> النجاح ليس عدد الامتحانات المولَّدة — بل مقدار تحسن الطالب وجودة ما نبنيه. المؤشرات الثمانية من توجيه صاحب المشروع معتمدة كما هي، مع مصدر القياس لكل واحد من الأنظمة الموجودة:

| المؤشر | يقيس | مصدر القياس (موجود/جديد) |
|---|---|---|
| Source Support Rate | نسبة الأسئلة المدعومة فعلاً بالمصدر | سجلات G2/G3 (Phase 1) |
| Answer Accuracy | صحة الإجابات النموذجية | عيّنات G3 ثم مراجعة بشرية |
| Question Acceptance | نسبة الأسئلة التي يقبلها المستخدم/المعلم | واجهة المراجعة 1.5 ثم Phase 4 |
| Grading Agreement | اتفاق تصحيح AI مع المرجع البشري | عيّنات المعايرة (Phase 3) |
| Mastery Improvement | تحسن إتقان المهارات | `skill_mastery` عبر الزمن (Phase 2) |
| Error Recovery Rate | أخطاء لا تتكرر بعد العلاج | `exam_mistakes` + `recovery_steps` (Phase 2) |
| Cost per Exam | تكلفة الإنشاء والتصحيح | سجلات الكريدتس الموجودة |
| Completion Reliability | نجاح حفظ وتسليم المحاولات | `exam_session_answers` + حالات الجلسات (متاح من اليوم) |

قاعدة عرض: مؤشرات الجودة داخلياً أولاً (Admin/Analytics)؛ الطالب يرى فقط ما يخدمه (إتقانه وتقدمه) — لا مقاييس تشغيلية في واجهته.

---

## 10) القرارات المفتوحة — تحتاج قرار صاحب المشروع قبل تنفيذ Phase 1

| # | القرار | التوصية |
|---|---|---|
| 1 | هل يبدأ G3/G4 (تحقق AI) في Phase 1 أم يُؤجل لما تنضج عيّنات المعايرة؟ | **البدء به** — تكلفته ضمن كريدت الجلسة، وهو الفرق الفعلي بين "له اقتباس" و"صحيح" |
| 2 | مراجعة الأسئلة قبل الحل: إلزامية أم اختيارية؟ | اختيارية مع شارة جودة — إلزاميتها تكسر الرغبة السريعة (وضع المراجعة اللحظية) |
| 3 | هل تُعرض مهارات الدرس (`assessment_skills`) للطالب كقائمة صريحة من Phase 2؟ | نعم داخل Learning Studio فقط — لغة "أتمت إيه/محتاج إيه" لا "نسب" |
| 4 | أول نطاق للاختبار التكيفي (Phase 3): الدرس أم المادة؟ | الدرس أولاً — بيانات checkpoints/SRS جاهزة هناك |
| 5 | تسمية الأوضاع في `exam_sessions.mode` الجديدة | `practice_adaptive` و`formal` — تُضاف بـmigration واحد مع Phase 3 |

---

## خلاصة تنفيذية

**الموجود أقوى مما يوحي به تقييم المعمارية (7.5/10) — المشكلة لم تكن غياب المحركات بل غياب الحلقة الواصلة بينها.** محرك امتحانات مكتمل (كريدت/leases/استئناف/3 أنواع/مصادر محاضرات ومستندات)، محرك فهم ملفات ناضج، نقاط ضعف وSRS ووكيل بأدوات جاهزة — كلها موجودة. الفجوات الحقيقية أربع فقط: **تحقق جودة أسئلة حقيقي** (لا مجرد اقتباس)، **طبقة مهارات وإتقان فوق `user_weaknesses`**، **خطاطيف الوكيل الأكاديمي**، و**خطة علاجية مغلقة الحلقة** — إضافة إلى إصلاح أمني واحد عاجل (تسريب مفتاح الإجابة في الامتحان المولَّد).

بهذا الترتيب، Magicly لا تضيف "مولّد امتحانات" إلى قائمة ميزاتها — بل تُغلق الدورة: **يفهم المصدر ← يسأل بجودة متحقَّقة ← يقيس ← يفهم لماذا أخطأ ← يعالج ← يعيد القياس ← ويحدّث خطة الطالب تلقائياً.**
