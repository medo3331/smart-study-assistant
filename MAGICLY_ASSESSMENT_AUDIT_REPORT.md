# Magicly Assessment Intelligence & Exam Preparation — Audit Report

> **النوع:** Phase — Repository & System Audit (Read-Only).
> **التاريخ:** ديسمبر 2025. **الفرع:** `feat/community-c1-discovery` (HEAD `6e36816c`) + شغل محلي غير ملتزَم محفوظ كما هو.
> **المنهجية:** فحص فعلي للكود (لا تقارير قديمة) — كل بند أدناه مُتحقَّق منه من الملفات المشار إليها.
> **المرجعان السابقان:** `MAGICLY_ASSESSMENT_INTELLIGENCE_ARCHITECTURE_V1.md` (Phase 0 معتمد) و`EXAMS_PHASE1_AUDIT.md` — هذا التقرير يحدّثهما بحالة اليوم ويغطي فجوة **رحلة الاستعداد الكاملة**.

---

## 0) حالة المستودع

| البند | الحالة |
|---|---|
| الفرع | `feat/community-c1-discovery` — HEAD `6e36816c` |
| شغل محلي غير ملتزَم | ~40 ملفاً معدّلاً + ملفات جديدة (Assessment Phase 1: gates/lockdown/bank/review UI) — **محفوظ كما هو، لا يُمسّ** |
| Worktrees | ~80 worktree قديم خارج الجلسة — خارج النطاق |
| Stashes | 3 (خارج النطاق) |
| QA baseline | `tsc --noEmit` ✅ نظيف · `vitest run` ✅ 4,381 ناجح/0 فشل · `eslint` ⚠️ خطأ 1 في نطاق الامتحانات (§5) |

---

## 1) محرك الامتحانات المولَّدة (Exam Engine) — ✅ الأنضج في المشروع

**الموجود:** `lib/ai/exam-review.ts` (توليد مُقطَّع: summary لكل قطعة → merge → أسئلة بمجموعات 5 → إصلاح) · `lib/ai/exam-sessions.ts` (جلسات claim/lease/save) · `lib/ai/exam-sources.ts` (محاضرة/مستند/موضوع) · `lib/ai/exam-quality.ts` (Gates) · routes: إنشاء/حالة/معالجة/ورقة/إجابات · UI: `components/exams/*` (`ExamsHub` تبويبان: مولّد + بنك) على `/exams`.

**يعمل:** التوليد من محاضرة/PDF/موضوع عام مع ميزانية نداءات محسوبة (تحقَّق منها اختبار chunking) · التصحيح السيرفي · استئناف الجلسة · حفظ مسودة محلي + autosave.

**أُنجز حديثاً (شغل غير ملتزَم، مُختبَر):**
- 🔒 قفل مفتاح الإجابة: `db/169` (revoke select + RPC بلا result_json) + مسار ورقة آمنة `/paper` + حارس ملفات `tests/exam-answer-key-lockdown.test.ts`.
- 🔍 Gates G2 (اقتباس حرفي حتمي) وG3/G4 (نداء تحقق واحد لكل عنصر + fail-open) مع `gate_stats` — قياس Source Support Rate من اليوم الأول.
- 🗃️ بذرة بنك الأسئلة `db/170-question-bank.sql` (service-role فقط).
- 🎛️ واجهة مراجعة/استبعاد أسئلة قبل الحل.

**المخاطر:** migrations 168/169/170 **غير مطبَّقة على الإنتاج بعد** — تُطبَّق يدوياً مع الإصدار (169 يكسر الكود القديم عمداً: القفل أولاً).

**إعادة الاستخدام:** كامل المحرك هو أساس Phase 2 (Source-Grounded) — لا يُبنى شيء موازٍ.

---

## 2) بنك الامتحانات الرسمية — ✅ موجود بأعلى معيار أمني

`app/api/exam-bank/questions` («never fetched, not filtered») + `past_exams`/`past_exam_questions` + تبويب البنك في `/exams`. التشخيص يقرأ منه بـservice-role مع تبرير أمني موثَّق (`app/api/diagnostic/start/route.ts`).

**إعادة الاستخدام:** مصدر أسئلة للرحلة (اختبار تشخيصي) — جاهز.

---

## 3) خطط الامتحان (خطط الطوارئ) — ✅ نظام قائم **يغطي جزءاً من الرحلة** — هذا حجر الأساس لـPhase 1

**الموجود فعلياً:**
- جداول: `exam_plans` + `exam_plan_days` (`db/exam-plans.sql` — RLS مالك كامل، أيام `content/review/quiz` بـ`study_date` و`is_done`).
- التوليد: `app/api/exam-plan/route.ts` — شكل الأيام **يتحدد في الكود** (`planShape`: آخر يوم كويز، ما قبله مراجعة) والموديل يملأ العناوين فقط + حجز كريدت (`guardAiAccessAndReserve` cost 3) + عناوين احتياطية عند سقوط الموديل.
- الحفظ: `lib/exam-plans.ts` — `saveExamPlan/fetchActiveExamPlan/setExamDayDone/archiveExamPlan/planProgress` (إدخال مباشر تحت RLS).
- الاكتشاف: `lib/exam-intent.ts` (نيّة «عندي امتحان بعد ٣ أيام» من الشات) → `ExamPlanChatCard`.
- **التكيّف موجود فعلاً:** `app/api/diagnostic/submit/route.ts` يستدعي `replanExamPlan()` (`lib/exam-plan-replanner.ts`) + RPC `apply_exam_plan_replan` — نتائج التشخيص تُعيد ترتيب أيام الخطة حسب نقاط الضعف (`user_weaknesses`).

**ما يعمل جزئياً / الفجوة أمام رحلة الاستعداد الكاملة:**
1. الخطة تُنشأ **وتُفعَّل فوراً** — لا توجد مرحلة «مقترح → مراجعة الطالب → اعتماد» (Guided Planning غير موجود).
2. لا مفهوم **درجة مستهدفة** ولا ربط أيام الخطة **بمصادر الطالب** (محاضرات/مستندات) — العناوين نص حر من الموديل.
3. لا حالة رحلة (lifecycle) ولا تاريخ موعد امتحان مُدار ككيان رحلة (التاريخ موجود في الخطة لكن بلا تعدد رحلات لامتحان واحد).

**القرار المعماري:** **توسيع `exam_plans` بشكل additive** (أعمدة status/target_grade/journey) بدل جدول موازٍ — نفس نمط `db/02-plan-version-cols`. إعادة استخدام: 90% من المحرك.

---

## 4) التشخيص والإتقان (Diagnostic & Mastery) — ✅ يعمل ومتصل

- `/diagnostic` + `app/api/diagnostic/start|submit` — أسئلة من البنك الرسمي، تصحيح سيرفي (`submit_diagnostic_answers`).
- الأدلة: `db/166-skill-evidence.sql` — `skill_evidence` (append-only، سيرفر-سايد فقط) + `refresh_user_skill_mastery` (الكاتب الموحد لـ`user_weaknesses`، evidence-weighted تراكمي لا «آخر جلسة»). مستهلكوه: تشخيص + كويز الدرس + **مسار إجابات الامتحان** (`answers/route.ts:385-405`).
- الحلقة مكتملة: تشخيص → إتقان → إعادة ترتيب خطة الامتحان (اختبار `lib/__tests__/diagnostic-loop.test.ts`).

**الفجوة:** الإتقان بمستوى «موضوع» لا «هدف تعليمي/مهارة» (`assessment_skills`/`skill_mastery` من §3.2 وثيقة المعمارية — Phase لاحق). لا دالة خطأ (Mistake Intelligence) — Phase 3.

---

## 5) Learning Studio — ✅ يعمل — نقطة الدخول للمستخدم الأول

`app/workspace/lesson` (StudioShell/StudioTabs/practice/tools) + `app/lesson/[dayId]/studio` + كويز الدرس `app/api/lesson-quiz/submit` (يسجل أدلة إتقان أيضاً).

**إعادة الاستخدام:** الرحلة الجديدة تُطلق من نفس عائلة الواجهات (`/exams` كبوابة) وتستفيد من كويز الدرس كأدلة تقدم لاحقاً.

---

## 6) الأكاديميك إيجنت (Academic Agent) — ⚠️ جاهز للاستقبال، غير موصول بالتقييم

`lib/agent/` (actions/action-runner/plan-draft) + `app/api/agent/study-plan` + منظومة Magic الاستباقية (`lib/magic/proactive.ts` يقرأ exam-countdown). لا توجد قناة تستقبل نتائج الامتحانات لتوجيه الشات/المهام اليومية — تكامل Phase 6 (والوثيقة §4.2 تعتمد «جاهز للاستقبال»).

---

## 7) محرك فهم الملفات والمعرفة (Source Engine) — ✅ الأساس المبني عليه

- `db/168-academic-intelligence-foundation.sql` (**PROPOSED — غير مطبَّق**): إصلاح أمني حرِج لسياسة قراءة `knowledge_base` العامة + classification/checksum/summary.
- `lib/ai/lecture-retrieval.ts`/`lecture-chat-context.ts`/`workspace-source-context.ts` + `exam-sources` (نفس القارئ).
- ملاحظة معروفة من Phase 0: حقن فواصل الصفحات في `workspace-source-context` (تحسين، ليس عائقاً).

**إعادة الاستخدام:** جمع مصادر الرحلة = نفس مفاتيح `exam_session_items` (lecture_id/document_id/topic) — لا بنية جديدة.

---

## 8) Credits والحصص — ✅ ناضجة وتفرض النمط

`db/31-credit-rpcs.sql` + `credit-pricing-reserve.sql` + `lib/ai/ai-credit-guard.ts` (`guardAiAccessAndReserve`/`refundAiCreditIfNeeded`/`interpretReserveResult`) + `getCreditCost(feature)` في راوتات الخطة. جلسات الامتحان تحجز عند الإنشاء وتسترجل idempotently عند الفشل الكامل (`refundIfSessionDead`).

**القاعدة الملزمة للرحلة الجديدة:** نفس النمط — حجز قبل النداء، تسوية/استرجاع، لا كريدت على عرض خطة محفوظة.

---

## 9) DB / RLS — ✅ أنماط مجرَّبة، مع بنود معلّقة

- أنماط معتمدة: RLS مالك (exam_plans/days) · lockdown سيرفي للمفاتيح (169) · RPCs `security definer` للكتابة الحساسة (`apply_exam_plan_replan`, `record_skill_evidence`).
- **معلّق على الإنتاج:** 168 (إصلاح knowledge_base) + 169 + 170 — تُطبَّق يدوياً بترتيب موثَّق.

---

## 10) QA — حالة الاختبارات والأخطاء

| الفحص | النتيجة |
|---|---|
| `npm run typecheck` | ✅ 0 أخطاء (بعد إصلاحات جولة سابقة؛ HEAD كان فيه 24) |
| `npx vitest run` | ✅ 4,381 ناجح / 0 فشل / 36 skipped (عمداً) |
| `eslint` (نطاق الامتحانات) | ⚠️ **خطأ 1** — `components/exams/ExamPaper.tsx:269` (React Compiler: `solvingQuestions` مُعاد بناؤه كل render كمعلَّقة لـ`useMemo`) → **Repair** |
| lint script | لا يوجد `npm run lint` في المشروع — الفحص عبر `npx eslint` |

---

## 11) خريطة القرار — إعادة استخدام مقابل تطوير جديد

| المكوّن | القرار |
|---|---|
| محرك توليد الامتحان + Gates | إعادة استخدام كما هو (Phase 2 تُوسّعه) |
| جداول exam_plans/exam_plan_days + saveExamPlan + planShape | **إعادة استخدام — أساس الرحلة** (توسيع additive) |
| التشخيص + skill_evidence + replan | إعادة استخدام (الربط بالرحلة: اقتراح اختبار تشخيصي عند البدء) |
| Credits guard | إعادة استخدام بالنمط نفسه |
| مسار الامتحان المنفرد `/exams` | **يبقى كما هو بلا أي تغيير** (Standalone) |
| مرحلة «مقترح → اعتماد» + درجة مستهدفة + ربط مصادر | **تطوير جديد** (Phase 1: migration additive + API + UI رحلة) |
| Skill mapping / Mistake Intelligence / Rubrics / Adaptive / محاكاة نهائية | مراحل لاحقة (2-5) حسب خطة المهمة |

## 12) قائمة الإصلاحات المرشّحة (نطاق المهمة)

1. **R1 — ESLint** `ExamPaper.tsx:269`: `solvingQuestions` → `useMemo([questions, excluded])`. (خطأ فعلي مُتحقَّق منه)
2. لا أخطاء typecheck أو اختبارات فاشلة قائمة في النطاق.
3. بند تحسين غير عائق (يُؤجَّل لمرحلة Source Engine): فواصل الصفحات في `workspace-source-context`.

---

## 13) خلاصة

البنية موجودة وأنضج مما تفترضه خطة نظيفة: **محرك امتحان مكتمل + خطط امتحان بتكيّف تشخيصي حقيقي + إتقان بالأدلة + Credits موحدة**. الفجوة الحقيقية الوحيدة لمعيار قبول Phase 1 هي **رحلة الاستعداد المُوجَّهة**: مدخل منظّم (مادة/موعد/درجة مستهدفة/مصادر) → خطة **مقترحة** قابلة للمراجعة → اعتماد الطالب → تفعيل — فوق `exam_plans` القائم، مع بقاء الامتحان المنفرد مساراً مستقلاً بلا مساس.
