# Magicly Intelligence Audit — الوثيقة 5 من 10
## تدقيق الذكاء والفهم ومعمارية الـ Prompt (Audit D — Read-Only)

**النطاق:** `lib/ai/prompt-architecture.ts`, `understanding.ts`, `teaching-domains.ts`, `lib/unified-ai/*`, `lib/magicly-ai.ts`, `app/api/unified-ai/route.ts`, `app/api/chat/route.ts` + الاختبارات.
**المنهجية:** قراءة كود فقط — لم يُنفَّذ أي نداء API خارجي.

---

## 1. Intent Understanding — **READY**

بنية طبقتين + بوابة تصعيد:
- **طبقة regex (تكلفة صفر)** على كل رسالة: `fastUnderstand` (`understanding.ts:242-283`) تغلف `classifyChatIntent` (`chat-intent.ts:58-170` — 4 أنواع: GENERAL_CHAT / WORKSPACE_SEARCH / RECORDED_LECTURES_SEARCH / CLARIFICATION) + إشارات مستقلة (`taskHint` بـ 5 أنواع بأولوية موثقة، `isReExplain`, `thanks`, `understood`, `wantsContinue`).
- **طبقة LLM رخيصة للغامض فقط:** بوابة صارمة (`shouldEscalateToLlm` — `:305-326`: نتيجة GENERAL + طول 4-200 + ضمير إحالة + تاريخ فعلي)، موديل اقتصادي (`UNDERSTANDING_MODEL`/gpt-oss-20b، مهلة 6s)، فشل ⇒ fallback للـ regex.
- قياس: `recordUnderstandingOutcome` / `getUnderstandingStats`.

## 2. Domain Detection + STEP 3.6.4 — **READY**

- 10 مجالات (`teaching-domains.ts:72-206`)، حسم ثلاثي: سيرفر أولًا (درس→مادة) ثم الرسالة بشروط صارمة (≥2 إشارة مستقلة، متعددة الكلمات وزن 2، **تعادل ⇒ null**) ثم التعارض بوزن ≥3 (`:268-341`).
- STEP 3.6.4 (`topicLinkedToMessage` — `:415-440`): عبارة كاملة أو كلمة أطول بوضوح؛ **بلا تصريفات/مرادفات تخمينية** — مثبت باختبارات («subnets≠Subnetting», «المشتقة≠المشتقات», «heart≠القلب» — `phase3-teaching-strategy.test.ts:435-531`).
- مصدر منطق واحد يخدم `masteryBandForMessage` أيضًا (`lib/magicly-ai.ts:212-227`).

## 3. Adaptive Teaching + F1 — **READY**

- `DOMAIN_DIRECTIVE_FRAME` (`prompt-architecture.ts:221-226`): «طلب الطالب اللحظي > أسلوب المجال»، يُدرج مرة واحدة، بحارس طول 500.
- المستوى: `buildLevelDirective` + عتبة 50% + حداثة ≤90 يوم؛ 50% لا تفعّل (قرار مختبر).
- الاستراتيجية والحرارة: `selectStrategy` واحدة في الراوثين ⇒ temperature مطابق للبرومبت (`unified-ai/route.ts:1055-1063`, `chat/route.ts:170-179`).
- **أدلة F1:** 4 اختبارات (`prompt-architecture.test.ts:200-330`) — الإطار يحفظ الأولوية، Insulin regression، Inheritance preservation، عدم إلغاء بقية الـ directives.

## 4. Continuity + «كمّل» (F2/F4) — **READY**

- `BARE_CONTINUATION_RE` مُرسّاة تغطي كمّل بأشكاله + مرادفات عربية/إنجليزية (`understanding.ts:111-114`).
- التفريقات الثلاث المثبتة: «كمّل» ≠ نية مهمة (null)، ≠ إعادة شرح (مستثناة)، ≠ فهم (wantsContinue منفصلة، «ما فهمت» مستثنى من UNDERSTOOD_RE).
- البوابة F4: توجيه استكمال **فقط مع شرح سابق فعلي** (`hasPriorAssistant === false ⇒ null`)، ومصدر نشط ⇒ متابعة على المصدر (`:251-257`).

## 5. Hint Behavior / Code Review — **Hint في الشات: MISSING**

- **بحث شامل صفر نتائج** عن منطق تلميح متدرج في مسار التدريس. الأسوأ: `STRATEGY_DIRECTIVES.problem_solving` يأمر «حل خطوة بخطوة» — **السلوك الافتراضي يكشف الحل كاملًا من أول طلب**. الموجود (`MODE_GUIDE.explain:525-528`) يخص سؤال التحقق فقط.
- التلميحات المتدرجة الحقيقية محصورة في المختبر: `lib/lab/exercises.ts:39-57,169` + `hint/route.ts:21-41` (hintLevel، لا يفضح مستويات لاحقة) + `LAB_ACTION_DIRECTIVE` «لا تكتب الحل داخل الاقتراح» (`actions.ts:605`).
- Code Review: directive فقط (`prompt-architecture.ts:131-136`) — لا معايير جودة ولا تصنيف خطورة.

## 6. Tool Selection — **PARTIAL (تنفيذ حقيقي، اختيار داخل prompt فقط)**

- 11 أداة حقيقية في `MAGIC_ACTION_TOOLS` (`actions.ts:23-33`) + `validateMagicAction` صارم (allowlists، رفض المجهول) + `runAgentActions` عبر ports سيرفر موصولة (`route.ts:1500-1580`) + agent loop بgrounding ≤2.
- **لا function-calling:** كل الأدوات تُحقن كليًا في الـ prompt دائمًا (`agentTools = true` دائمًا في unified-ai — `route.ts:1039`) — تكلفة توكنز ثابتة لكل رسالة.
- `routerSelectAgent` (`lib/unified-ai/router.ts:18-80`) — مصنّف keywords **logging فقط**، لا يختار شيئًا.

## 7. Output Verification — **PARTIAL**

- الموجود: فحص فراغ، `validateUnderstandingJson` صارم، `validateMagicAction` (quiz فاسد يُشال)، fence filter أثناء البث، hasMore.
- **الغائب:** أي تحقق دلالي من ردود التدريس — لا grounding check للمرفقات، لا كشف تناقض. التحقق الوحيد تعليمات ذاتية داخل الـ prompt («شغّل ذهنيًا» — مختبرة كنص فقط).

## 8. Model Routing — **PARTIAL**

- 3 طبقات (`route.ts:517-627`): موديل صريح (entitlement قبل أي حجز) → توجيه بالمهمة (`TASK_MODEL_PREFERENCE`: chat سريع أولًا، **explain قوي أولًا**، coding NVIDIA — مختبر `task-model-routing.test.ts:24-97`) → افتراضي 20b.
- Fallback سليم (registry-only، 429 مع Retry-After، تقليص الحمولة على 413).
- **فجوة موثقة:** داخل `unifiedAI` النداء يمر دائمًا عبر `callGroqWithModel` إلى GROQ_URL حتى لو اختير موديل NVIDIA ⇒ المحاولة الأولى فاشلة مضمونًا وتُستنزف قبل fallback (مستنتج من الكود — NEEDS VERIFICATION سلوكيًا).
- Doc drift: رأس `unified-ai.ts` يقول 120b بينما الافتراضي 20b.

## 9. Prompt Injection Protection (F5) — **PARTIAL: نواة ممتازة، 6 مسارات side-channel**

**المطبق والممتاز:** `untrustedEnvelope` قياسي + `TRUST_RULES` هرمي + Zone 1/Zone 2 + `sanitizeUntrustedContent` مركزي (رؤوس/أغلفة مزيفة، override عربي، أوامر أدوات، أسوار كود) + `lateDataBlocks` تظل داخل الغلاف + WEB_CITATION_DIRECTIVE تعليمات Zone 1 ونتائجه Zone 2. اختبارات: `phase4-untrusted-isolation.test.ts`, `phase4-content-sanitization.test.ts`, `phase6-s5-wiring.test.ts`.

**الفجوات الباقية (كلها بمواضع دقيقة):**

| # | المصدر | الموقع | المشكلة |
|---|---|---|---|
| 1 | `context.lesson` من العميل | `lib/unified-ai/unified-ai.ts:726-741` | lessonPrefix يبني تعليمات حول محتوى خام (4000 حرف) **بلا غلاف ولا تعقيم** |
| 2 | نص OCR من ملف مرفق | `unified-ai.ts:736-741` | يُلصق في الـ prompt بلا غلاف |
| 3 | `context.page` من العميل | `route.ts:861-863` | يُحقن في **Zone 1** كـ lateDirective |
| 4 | `previousTail` من العميل | `route.ts:864-867` | يُحقن في Zone 1 |
| 5 | `systemInstruction` من جسم الطلب | `chat/route.ts:95-99,317-321` | clamp فقط ثم دخول Zone 1 — الحقل مقروء من طلب HTTP عام |
| 6 | `persona.mode` / subject خام | `lib/magic/persona-prompt.ts:33-40` ← `route.ts:1186` | نص عميل في Zone 1؛ mode بلا clamp في مسار الزائر |

## 10. الحالات الاختبارية العشر

| # | الحالة | التغطية |
|---|---|---|
| 1 | تلميح فقط | **MISSING** (لا سلوك أصلًا) |
| 2 | رفض الحل | **MISSING** |
| 3 | compilation error | PARTIAL — تصنيف فقط (`phase3-teaching-strategy.test.ts:39-42`) |
| 4 | نتيجة خاطئة | PARTIAL — نص التعليمة الذاتية فقط (`:159-165`) |
| 5 | محاولة صحيحة | **MISSING** — لا تمييز صحيح/خاطئ في الشات |
| 6 | استكمال «كمّل» | **COVERED** — F4 كامل (`:298-331` + `understanding.test.ts:61-71`) |
| 7 | تغيير موضوع | **COVERED** (طبقة البرومبت — Insulin regression `:269-297`) |
| 8 | طلب غير واضح | COVERED جزئيًا (تصنيف CLARIFICATION) |
| 9 | أداة غير متاحة | COVERED جزئيًا (`actions.test.ts:16-107` + vision + lab 503) |
| 10 | عملية غير آمنة | PARTIAL — أمن الحقن قوي؛ لا اختبار سلوكي لرفض طلب خطير |

**الملخص:** 2 مغطاة كاملة، 5 جزئية، 3 غائبة — والغياب متركز في سلوكيات التلميح/الرفض/تقييم المحاولة التي لا وجود لها في الكود أصلًا.

## 11. أولويات التوصيات

1. **P0 — إغلاق فجوات F5 الستة** (تغليف lessonPrefix/OCR، نقل page/previousTail لdataBlocks، تعقيم أو تقييد systemInstruction، clamp persona.mode).
2. **P1 — Hint Behavior** في الشات (تلميح متدرج يمنع كشف الحل) + الحالات 1، 2، 5.
3. **P1 — Output Verification** خفيف (grounding للمصادر) + اختبارات سلوكية 3، 4.
4. **P2 — إصلاح توجيه unified-ai** (عدم تمرير موديل غير-Groq لـ callGroqWithModel) + تصحيح doc drift.
5. **P2 — توثيق/تقييد systemInstruction** كسطح هجوم.
