# PHASE_3_FULL_AUDIT_REPORT.md
## Adaptive Understanding & Prompt Architecture — Pre-Commit Review

- **التاريخ**: 2026-12-04
- **النطاق**: مراجعة شاملة Read-only لـ Phase 3 (3.2 → 3.6.4) قبل قرار الـ Commit.
- **الدور**: Auditor فقط — لم يُعدَّل أي ملف كود، ولا Commit/Push/Stash/Reset.
- **الاستثناء الوحيد**: إنشاء هذا التقرير (ويُستبعد من نطاق الـ Commit).

---

## A. Executive Summary

### الحكم النهائي: **READY AFTER MINOR FIXES**

**الأسباب:**

1. كل الفحوصات الآلية خضراء ومُتحقَّق منها فعليًا في هذا الـ Audit:
   - `tsc --noEmit` ✅ (exit 0)
   - `eslint` على ملفات Phase 3 التسعة ✅ (exit 0)
   - `vitest run` الكاملة: **3,728 passed / 36 skipped** (294 ملف اختبار) ✅ — مطابق لادعاء التقرير السابق حرفيًا.
2. البنية المعمارية متماسكة: مسار تجميع واحد (`assemblePromptV2`)، Zone 1/Zone 2 محفوظتان، العدادات أرقام فقط، وفصل بيانات العميل غير الموثوقة (`sanitizeActiveSourceHint`) سليم.
3. توجد **مشكلة واحدة High مثبتة بالدليل**: توجيه المجال (`domainDirective`) يؤدي إلى **رفض صريح للإجابة** عندما يكون موضوع السؤال خارج مجال الدرس المفتوح — حالة insulin/برمجة في نتائج التقييم نفسها (`adaptive-364.json`، السجل `adaptive-programming`: «عذرًا، لا أستطيع المساعدة في هذا الموضوع»).
4. الإصلاح محدد بوضوح ومنخفض المخاطر (الخيار C — تلطيف صياغة الإطار + توثيق الخيار B كخطوة لاحقة) — راجع القسم E.
5. نطاق الملفات نظيف: ملفات المستخدم الثلاثة (onboarding / AssessmentFlow / UnifiedChat) **صفر تلوث** بأي كود Phase 3 (فحص diff: 97 سطرًا متغيرًا، 0 مطابقات لأي رمز من رموز المرحلة).

لا توجد أخطاء Critical. المشكلة High وحدها لا تستوجب إيقاف Commit بعد إصلاحها الصغير، لكنها **تمنع إطلاق الإجابات بمجال محسوم بدون التلطيف**.

---

## B. Verified Claims

| # | الادعاء من التقارير السابقة | النتيجة | الدليل |
|---|---|---|---|
| 1 | 3,728 اختبارًا ناجحًا | ✅ **مثبت** | تشغيل `npx vitest run`: 3,728 passed / 36 skipped / 3,764 |
| 2 | TypeScript ناجح | ✅ **مثبت** | `npx tsc --noEmit` exit 0 |
| 3 | ESLint ناجح | ✅ **مثبت** | `npx eslint` على 9 ملفات Phase 3: exit 0 |
| 4 | STEP 3.6.4 شملت 12 نداء تقييم | ✅ **مثبت** | `adaptive-364.json`: 12 سجلًا في `results`، `label: adaptive-364`، `maxTokens: 2048` |
| 5 | 41,284 prompt tokens / 8,059 completion tokens | ✅ **مثبت** | مجموع `promptTokens`/`completionTokens` عبر السجلات الـ 12 بالضبط |
| 6 | Latency 1.3–3.7s | ✅ **مثبت** | `latencyMs`: 1290–3656 عبر السجلات |
| 7 | max_tokens = 2048 (قرار رفض الرفع لـ 3000) | ✅ **مثبت** | `lib/unified-ai/unified-ai.ts:296` (`max_tokens: 2048`) و`:472` (`maxTokens: 2048`) |
| 8 | DIAGRAM_GUIDELINES مرة واحدة كحد أقصى | ✅ **مثبت** | الحقن فقط عبر `prompt-architecture.ts:309-315` مع فحص `alreadyPresent`؛ صفر استخدام مباشر في الـ routes؛ حارس اختباري ثابت (`phase3-teaching-strategy.test.ts:528-530`) |
| 9 | SEGMENTATION يُحقن عبر المعمارية لا بعد التجميع | ✅ **مثبت** | `magiclySystemExtras.segmentationDirective = SEGMENTATION_DIRECTIVE` (route:1080) → `assemblePromptV2`؛ حارس ثابت في الاختبارات |
| 10 | 3.6.2–3.6.4 سلكت في المسارين عبر `buildAdaptiveDirectives` | ✅ **مثبت** | unified-ai route:1059-1077 (طالب) و1096-1125 (زائر)؛ chat route:267-301 |
| 11 | العميل لا يرسل `resolvedDomain`/`domainDirective` كبيانات موثوقة | ✅ **مثبت** | الحسم من `StudentContext` + `user_weaknesses` سيرفر-سايد فقط؛ إشارة المصدر من العميل تُنظف بـ `sanitizeActiveSourceHint` (UUID + family محصورة + sourceTitle مُهمَل) |
| 12 | عدم تخزين نصوص رسائل الطلاب في العدادات | ✅ **مثبت** | `understanding.ts:469-510` — البنية أرقام ومعرفات فقط + اختبار بنيوي (`phase3-teaching-strategy.test.ts:504-516`) |
| 13 | error_count لا يُستخدم كدليل إتقان | ✅ **مثبت** | `getStudentWeaknesses` تقرأ `topic_name, mastery_level, updated_at` فقط (`magicly-ai.ts:133-155`)؛ `buildLevelDirective` لا يستقبل error_count أصلًا |
| 14 | انتهاء صلاحية الإتقان بعد 90 يومًا | ✅ **مثبت** | `WEAKNESS_MAX_AGE_DAYS = 90` + فحص `updatedAt` (`teaching-domains.ts:390-404`) |
| 15 | حد 500 حرف للـ domainDirective و200 للـ levelDirective مع حارس اقتطاع | ✅ **مثبت** | الثوابت + `.slice(0, …)` في `assemblePromptV2` + اختبارا الحدود |
| 16 | اختبارات subnets/Subnetting، المشتقة/المشتقات، heart/القلب، المعادلات/التفاضلية | ✅ **مثبت** | `phase3-teaching-strategy.test.ts:392-479` — كل الحالات الأربع موجودة وتفحص منطق `topicLinkedToMessage` فعليًا (التعادل ⇒ لا ربط، التصريف المختلف ⇒ لا ربط، «الـ» العربية تُعالج) |
| 17 | 413 mapping سليم | ✅ **مثبت** | route:1712-1719 — `PAYLOAD_TOO_LARGE` ⇒ 413، غير ذلك 502 |
| 18 | AGENT_ACTION_INSTRUCTIONS تُحقن حرفيًا | ✅ **مثبت** | `prompt-architecture.ts:287-288` — `parts.push(AGENT_ACTION_INSTRUCTIONS)` بدون أي تحويل |
| 19 | «ما فهمتش/مفهمتش» لا تُصنَّف فهمًا | ✅ **مثبت** | `UNDERSTOOD_RE` بـ lookbehinds للنفي + `فهمت(?!ش)`، و`isUnderstoodMessage` ترفض أي نص يطابق `RE_EXPLAIN_RE` (`understanding.ts:196-205`) |
| 20 | «كمّل» لا تتحول لإعادة شرح | ✅ **مثبت** | `isReExplainRequest` تستبعد `BARE_CONTINUATION_RE` (`understanding.ts:183`) |
| 21 | DORA يحتفظ بنقطة التوقف ولا يعيد الشرح من البداية | ⚠️ **غير مثبت بالكامل** | الآلية موجودة (`continuationPart` + حقن `tail` آخر ما انتهيت — route:856، و`BARE_CONTINUATION` ⇒ متابعة بلا استرجاع) لكن **سلوك الموديل النهائي** غير قابل للإثبات من unit tests — لا يوجد اختبار تكامل حقيقي |
| 22 | عينة التقييم تمثل الإنتاج | ❌ **غير صحيح (وقد نُوِّه سابقًا)** | 12 سجلًا فقط، موديل واحد، بيانات اصطناعية — حدود الاستنتاج موضحة في القسم G |

---

## C. Findings

| ID | Severity | File + Line | Problem | Reproduction Scenario | Impact | Recommended Fix | Required Phase |
|----|----------|-------------|---------|----------------------|--------|-----------------|----------------|
| F1 | **High** | `lib/ai/teaching-domains.ts:305-318` + `adaptive-364.json` سجل `adaptive-programming` | توجيه مجال الدرس يتغلب على موضوع سؤال خارج مجاله بشكل واضح، والتوجيه صيغته إلزامية («اشرح بالكود أولًا») ⇒ الموديل **يرفض الإجابة** | طالب فاتح درس برمجة (lesson_context = programming) يسأل «اشرحلي إزاي بيشتغل الـ insulin في الجسم» ⇒ 0 إشارة مجال في الرسالة ⇒ domain = programming ⇒ توجيه «اشرح بالكود أولًا» ⇒ الرد: «عذرًا، لا أستطيع المساعدة في هذا الموضوع» (7 كلمات، `finishReason: stop`) | رفض مباشر لسؤال مشروع — أسوأ تجربة طالب ممكنة، وسببها ميزة أُضيفت في هذه المرحلة (regression) | الخيار C فورًا: تلطيف `DOMAIN_DIRECTIVE_FRAME` والتوجيهات لتكون «أسلوب مساعد عند ملاءمة السؤال» + توصية معمارية B لاحقًا (القسم E) | 4 (إصلاح صغير قبل/مع الـ Commit) |
| F2 | **Medium** | `lib/ai/prompt-architecture.ts:76-79` | لا يوجد أي تحكم مقيس بطول الإجابة عند طلب الاختصار: توجيه teaching يذكر «لو قال اختصر غيّر أسلوبك» نصًا نوعيًا بلا حد، ولا يوجد brevity directive موصول بإشارات الاختصار | «اشرح subnetting بس باختصار» ⇒ `taskHint=teaching` (TEACHING_HINT_RE يطابق «اشرح») ⇒ 173 كلمة في التقييم — لا يثبت الالتزام بـ«باختصار» | تجربة طالب: إجابات طويلة رغم طلب صريح بالاختصار | توجيه brevity مشروط بإشارات (باختصار/مختصر/سريع) بحد عددي قابل للقياس، يُوضع بعد الاستراتيجية ويُختبر بعدد الكلمات — تصميم فقط الآن | 4 |
| F3 | Low | `lib/ai/understanding.ts:176` | كلمة «اختصر» غير موجودة في `RE_EXPLAIN_RE` ولا في أي كاشف — رغم أن توجيه teaching يشير إليها صراحة | رسالة «اختصر» وحدها ⇒ لا re_explain ولا taskHint ⇒ مسار عام | السلوك يبقى معقولًا (متابعة عادية) لكن الإشارة الضمنية في التوجيه بلا كاشف مقابل | إضافة «اختصر» كإشارة brevity ضمن إصلاح F2 (وليس ضمن re_explain) | 4 |
| F4 | Low | `lib/ai/understanding.ts:106-109` | «كمّل من هنا» لا يطابق `BARE_CONTINUATION_RE` (البدائل: «كمّل من عند»/«من آخر نقطة»/«كمّل على نفس» — لكن ليس «كمّل من هنا»، والبديل الأول مُرسّاه `$`) | رسالة «كمّل من هنا» ⇒ تسقط إلى `classifyChatIntent` ⇒ قد تُفقد دلالة الكمال الصريحة | السلوك يبقى متابعة شات عامة في الغالب — تدهور طفيف | إضافة البديل `كمّ?ل من هنا` للـ regex | 4 |
| F5 | Low | `app/api/chat/route.ts:356-364`؛ `app/api/unified-ai/route.ts:1249,1353,1355` | إلحاقات بعد التجميع تتجاوز غلاف `untrustedEnvelope` القياسي: محتوى المصدر والمقتطفات (chat) ونتائج بحث الويب وإشارة التسجيلات (unified-ai) تُلصق بعد Zone 2 بعناوين نصية مخصصة | فحص الكود مباشرة | التصنيف نصي («بيانات مش تعليمات»/«من حساب الطالب») وليس عبر الغلاف الموحد — ضعف شكلي في عزل الثقة لا يغير السلوك المرصود | نقلها إلى `dataBlocks` عند أول لمسة Phase 4 — بدون إعادة هيكلة الـ route الآن | 4 |
| F6 | Low | `scripts/eval/results/adaptive-364.json` | سجل الرفض (adaptive-programming) مسجل `ok: true` — `ok` يقيس نجاح النداء لا جودة الإجابة، وexpected flags فشلت بلا أي تصعيد في الملخص | فحص السجل | قد يوهم قارئ سريع أن كل الحالات ناجحة | إضافة flag `refusal` في سكربت التقييم (كشف عبارات الرفض) — ملف التقييم مستبعد من الـ Commit أصلًا | 4 |
| F7 | Low | `app/api/chat/route.ts:267-272` | `buildAdaptiveDirectives` في chat تُنادى قبل معرفة إن كانت الرسالة شكرًا/تأكيدًا فقط — أي أن كشف المجال يعمل على «شكرًا» أيضًا (وقد تُحسم مجالًا من سياق الدرس) مع feedback directive معًا | «شكرًا» داخل درس شبكات ⇒ domainDirective (networking) + feedbackDirective معًا | غير ضار عمليًا (التوجيهان لا يتعارضان — القسم D)، لكنه directives زائدة بلا فائدة على ردود من سطر واحد | تخطي domain/level directives عند `thanks && !taskHint && !isReExplain` | 4 |

**لا توجد أي Finding من نوع Critical.**

---

## D. Architecture Review

### التدفق الفعلي (مُتحقَّق من الكود، لا من التقارير)

```
User Message
→ sanitizeActiveSourceHint (تنظيف إشارة العميل — UUID/family فقط، title مُهمَل)
→ fastUnderstand (regex صفر تكلفة: intent + taskHint + isReExplain + thanks + understood)
→ [بوابة ضيقة] shouldEscalateToLlm ⇒ LLM فهم صغير (بقيمة افتراضية openai/gpt-oss-20b، مهلة 6s،
   JSON مُدقَّق صارم validateUnderstandingJson — أي حقل غريب ⇒ null) ⇒ applyLlmUnderstanding يضيّق فقط
→ Subject Resolution: detectDomain (explicit lesson > explicit subject > message ≥2 إشارة،
   تعادل ⇒ null، override بوزن ≥3، studyField خلفية فقط)
→ Level Adaptation: buildLevelDirective (3 شروط مجتمعة: ربط موضوع بالسؤال + mastery رقمي <50% + حديثة ≤90 يوم)
→ Strategy: selectStrategy (override > وضع صريح > re_explain > taskHint > expectedOutput > chatIntent > fallback)
→ Feedback: buildFeedbackDirective (الطلب الجديد أولوية ⇒ null، وإلا شكر/تأكيد/كمّل)
→ buildAdaptiveDirectives + recordAdaptiveOutcome (أرقام ومعرفات فقط)
→ assemblePromptV2: Zone 1 (هوية → هرم الثقة → TEACHING_CORE+استراتيجية واحدة → domainDirective
   بإطار غير إلزامي → levelDirective → MODE_GUIDE → style → extras → أدوات حرفيًا → امتحان مشروط
   → diagram مرة واحدة → segmentation) ثم Zone 2 (كل البيانات داخل untrustedEnvelope، لا تعليمات بعدها)
→ temperature = temperatureForStrategy (0.25 حل/كود، 0.7 غير ذلك) — من نفس selectStrategy
→ Model Response
```

### التقييم

- **المصدر الواحد**: تجميع واحد عبر `assemblePromptV2` في المسارين — unified-ai عبر `buildMagiclySystemPrompt` وchat عبر نفس الدالة (توقيع موحد). ✅
- **عدم التكرار**: الهوية من `persona-prompt.ts` مرة واحدة؛ DIAGRAM وSEGMENTATION بحارس؛ هرم الثقة مرة واحدة. ✅
- **أولوية الوضع الصريح**: `modeIsExplicit` يغلق `chatIntent/taskHint` في `selectStrategy` (override عبر explicitMode أولًا). ✅ — وملاحظة F7: على «شكرًا» يُحسم مجال زائد لكنه لا يتعارض مع feedback directive لأن الأخير يصمت عند أي taskHint/isReExplain، والشكر المجرد لا يحمل طلبًا.
- **الترتيب المتسق**: temperature محسوبة من نفس `selectStrategy` المستخدمة في التجميع (route:1044-1057 ثم 1711؛ chat:178 ثم 347) — لا انحراف ممكن. ✅
- **عدم فرض تخصص على سؤال عام**: `studyField` خلفية فقط (لا يُنشئ مجالًا — `teaching-domains.ts:233-236`)؛ المجال من الرسالة يتطلب إشارتين. ✅ لكن انظر F1: سياق الدرس الصريح يظل يفرض أسلوبه على أي سؤال بلا إشارات — هنا تقع مشكلة الرفض.
- **Zone 2 بعد كل التعليمات**: محقق في التجميع؛ الاستثناءات هي إلحاقات ما بعد التجميع (F5) — كلها بيانات بعناوين توضيحية، لا تعليمات موثوقة متأخرة.
- **عند عدم تفعيل أي Adaptive feature**: `null` ⇒ لا تُضاف تعليمات؛ السلوك يعود لمسار Phase 2 (استراتيجية fallback teaching = سلوك explain الافتراضي القديم). ✅
- **الخصوصية**: العدادات in-memory أرقام فقط، بلا كتابة في أي جدول، بلا نصوص. ✅ (اختبار بنيوي، لا مجرد أسماء حقول).
- **حجم الـ Prompt**: كل directive مشروط بقيمة فعلية؛ أسوأ حالة ≈ +700 حرف (domain 500 + level 200) — تكلفة إضافية ضئيلة مقابل قيمة التكييف.

**أمثلة تعارض حقيقية من الكود**: لم أجد تعارضًا بين التوجيهات المفعلة معًا في Zone 1. التعارض الوحيد المثبت هو بين **domainDirective والموضوع الفعلي للسؤال** (F1) — وهو تعارض عبر حد المهمة لا داخل الـ Prompt.

---

## E. Adaptive Conflict Decision (حالة insulin/OOP)

**الحالة المثبتة**: طالب فاتح درس برمجة يسأل «اشرحلي إزاي بيشتغل الـ insulin في الجسم» — 0 إشارة مجال في الرسالة (insulin ليست في قائمة إشارات الطب، وهذا صحيح عمدًا لتجنب keyword matching ساذج) ⇒ `lesson_context` يفوز ⇒ توجيه «💻 اشرح بالكود أولًا...» ⇒ رفض صريح.

| الخيار | الدقة | التكلفة | خطر التصنيف الخاطئ | سهولة الاختبار | الأثر على البقية |
|---|---|---|---|---|---|
| **A** — إبقاء السلوك + توثيق محدودية | يترك الرفض يحدث | صفر | — | — | صفر، لكن يترك أسوأ تجربة طالب قائمة |
| **B** — Message Topic Conflict Gate (إسقاط domainDirective المتعارض لهذه الرسالة فقط) | عالية نظريًا، لكن **لن يعمل على حالة insulin الحالية**: الرسالة بلا إشارات كافية لكشف موضوعها بالـ regex المحافظ، وكشف الموضوع الموثوق يتطلب LLM | regex: صفر / LLM: نداء إضافي | متوسط — نفس فلسفة `topicLinkedToMessage` المحافظة تُقلّله، لكن بوابات الكشف الحالية لا ترى insulin | جيد إذا بُني بنفس نمط اختبارات الربط الحالية | محصور: إسقاط توجيه واحد لرسالة واحدة، دون تغيير مجال الدرس أو ملف الطالب |
| **C** — تلطيف الصياغة: التوجيهات تصف «أسلوبًا مساعدًا عند ملاءمة السؤال» بدل الأوامر الإلزامية، وإضافة سطر صريح: «لو السؤال خارج مجال الدرس، أجب عن السؤال نفسه وتجاهل أسلوب المجال» | تعالج جذر الرفض مباشرة (الموديل رفض لأن التوجيه أُمِر بأسلوب لا يناسب السؤال) | صفر | منخفض جدًا — لا كشف جديد إطلاقًا | ممتاز — اختبار نصي ثابت + حالة في التقييم الذهبي | صفر على البقية؛ يُضاف داخل الإطار الموجود |

### التوصية المعمارية (لا تنفيذ الآن)

1. **الخيار C فورًا** (مع خطوة 2.1 من Phase 4): تعديل نصي واحد في `DOMAIN_DIRECTIVE_FRAME` + سطر الحسم خارج المجال. يقلل احتمال الرفض جذريًا بصفر تكلفة وصفر كشف جديد.
2. **الخيار B لاحقًا** كطبقة حماية ثانية بوابة محافظة (نفس فلسفة «الشك ⇒ لا تفعيل»)، مع قبول صراحة أنه لن يلتقط كل الحالات بدون LLM — لا يُبنى على keyword matching ساذج.
3. لا يُعد الخيار A مقبولًا وحده: الرفض المثبت مستخدم-مواجه.

---

## F. Test Results

الأوامر المنفذة في هذا الـ Audit (كلها قراءة فقط — لم تُعد تشغيل أي تقييمات API):

| الأمر | النتيجة |
|---|---|
| `npx tsc --noEmit` | ✅ exit 0 — لا أخطاء |
| `npx eslint` على (teaching-domains، prompt-architecture، understanding، magicly-ai، unified-ai route، chat route، + الاختبارات الثلاثة) | ✅ exit 0 — لا أخطاء |
| `npx vitest run` (كاملة) | ✅ **3,728 passed / 36 skipped** (294 ملفًا، ~30s) |
| فحص `scripts/eval/results/adaptive-364.json` | ✅ 12 سجلًا، 41,284/8,059 توكن، latency 1290–3656ms، maxTokens 2048 |
| فحص تلوث ملفات المستخدم (`git diff` على onboarding/AssessmentFlow/UnifiedChat) | ✅ 97 سطرًا متغيرًا، **0** مطابقات لرموز Phase 3 |

**التمييز بين أنواع الاختبارات:**

- **Unit tests**: كل الاختبارات الـ 3,728 تشتغل على mocks (بدون providers حقيقيين ولا قاعدة بيانات). تشمل اختبارات بنية ثابتة (تقرأ الكود كنص وتتحقق من الحواجز).
- **Integration tests حقيقية**: **غير موجودة في هذه العينة** — لا يوجد اختبار ينادي provider حقيقي أو Supabase فعليًا. نجاح الـ mocks **لا يثبت** سلوك الموديل الحقيقي (راجع B#21) ولا جودة التدريس.
- **التقييم الذهبي (adaptive-364)**: هو الدليل الوحيد على السلوك الحقيقي — 12 حالة، عينة صغيرة جدًا. لم يُعاد تشغيله (تكلفة API — ممنوع بموجب قواعد الـ Audit).

**ما لم يُختبر**: سلوك streaming الفعلي مع التوجيهات، سلوك DORA مع موديل حقيقي، حدود TPM/413 الفعلية بعد التغييرات، جودة الإجابات على مستوى "هل فهم الطالب فعلًا".

---

## G. Cost & Performance

الأرقام من `adaptive-364.json` (مثبتة بالحساب المباشر):

- **41,284 prompt tokens / 8,059 completion tokens** عبر 12 نداءً ⇒ متوسط ≈ 3,440 prompt / 672 completion لكل نداء.
- **Latency**: 1.3–3.7 ثانية لكل نداء.
- **حجم العينة وحدود الثقة**: 12 نداءً فقط، موديل واحد، maxTokens 2048، بيانات اصطناعية، يوم واحد. **هذه الأرقام لا تمثل متوسط الإنتاج ولا تصلح لاستنتاج توزيعي** — صالحة كمؤشر اتجاه فقط.
- **تكلفة Adaptive Architecture الإضافية**: صفر LLM calls إضافية في المسار السائد (regex فقط). النداء الوحيد المحتمل هو تصعيد الفهم عبر بوابة `shouldEscalateToLlm` الضيقة (رسائل قصيرة ≤200 حرف + anaphora + تاريخ فعلي) — القياس الفعلي موجود في `getUnderstandingStats()` (في الذاكرة، غير مقروء في هذا الـ Audit لأنه يتطلب تشغيل حي).
- **توجيهات إضافية**: ≤ ~700 حرف أسوأ حالة — أثر توكنز غير محسوم لكنه ضئيل مقابل حجم الـ system الكامل.
- **حسابات غير ضرورية**: `getCompiledRegistry` lazy ومرة واحدة ✅؛ regexes مُجمّعة مسبقًا ✅. لم أجد regex ثقيلًا في المسار الساخن. لا فرصة توفير واضحة دون فقد دقة.

---

## H. Commit Scope

ملاحظة مهمة: **الملفات المعدلة في الـ working tree كلها uncommitted على HEAD = `ca466d83` (Phase 2)** — أي أن دمج ملفات خارج النطاق سيخلط Phase 2 الملتصقة (غير المزالة) بـ Phase 3. القائمة أدناه مبنية على `git diff` وسجل الملفات الفعلي، وليس على ملكية مفترضة.

### يدخل الـ Commit (Phase 3 — كود + اختبارات فقط)

| الملف | الحالة |
|---|---|
| `lib/ai/teaching-domains.ts` | جديد (3.6.1) |
| `lib/ai/understanding.ts` | معدل (3.2/3.6.3/3.6.4) |
| `lib/ai/prompt-architecture.ts` | معدل (3.2/3.3/3.6.2/3.6.3) |
| `lib/magicly-ai.ts` | معدل (3.6.2/3.6.4) |
| `lib/unified-ai/types.ts` | معدل |
| `lib/unified-ai/unified-ai.ts` | معدل |
| `app/api/unified-ai/route.ts` | معدل |
| `app/api/chat/route.ts` | معدل |
| `lib/ai/__tests__/teaching-domains.test.ts` | جديد |
| `lib/ai/__tests__/phase3-teaching-strategy.test.ts` | جديد |
| `lib/ai/__tests__/prompt-architecture.test.ts` | معدل |
| `lib/ai/__tests__/prompt-wiring-v2.test.ts` | معدل |
| `tests/chat-system-instruction.test.ts` | معدل |

### يُستبعد من الـ Commit

| الملف | السبب |
|---|---|
| `app/onboarding/page.tsx` | تعديلات المستخدم — **مثبت بالفحص: 0 محتوى Phase 3** |
| `components/assessment/AssessmentFlow.tsx` | تعديلات المستخدم — مثبت بالفحص |
| `components/unified-ai/UnifiedChat.tsx` | تعديلات المستخدم — مثبت بالفحص |
| `MAGICLY_AI_V2_ARCHITECTURE.md` | قرار سابق: التوثيق خارج الـ commit الكودي |
| `scripts/eval-teaching-quality.mjs` + `scripts/eval/` | قرار المستخدم: «لا تضع نتائج التقييم في Commit Phase 3 تلقائيًا» |
| `PHASE_3_FULL_AUDIT_REPORT.md` | هذا التقرير |
| `.worktrees/*` (submodule dirty) | ضجيج غير مرتبط — لا يُلمس |

⚠️ يتطلب partial staging: ملفات `lib/ai/prompt-architecture.ts` و`understanding.ts` الخ قد تحتوي أيضًا تغييرات Phase 2 غير المزالة على HEAD الحالي — راجع الـ diff عند الـ staging.

---

## I. Remaining Risks

### لا تمنع الـ Commit (بعد إصلاح F1 الصغير)
1. **F2–F7**: كلها تحسينات جودة جيدة التحديد — مؤجلة لـ Phase 4 بموافقتك.
2. سلوك DORA وسلوك الموديل مع التوجيهات موثق بالوحدات والحواجز الثابتة، لكن الدليل الحقيقي الوحيد هو التقييم الذهبي بعينته الصغيرة.
3. الـ Adaptive Stats in-memory — تُفقد عند إعادة التشغيل (تصميم مقصود، بلا كتابة DB).

### تمنع الـ Commit كما هو الآن
1. **F1**: توجيه المجال يسبب رفضًا صريحًا لأسئلة مشروعة خارج مجال الدرس — regression من هذه المرحلة بمثال مثبت في نتائج التقييم نفسها.

---

## J. Final Recommendation

**القرار**: Phase 3 **جاهزة للـ Commit بعد إصلاح واحد صغير** (الخيار C — تعديل نصي في `DOMAIN_DIRECTIVE_FRAME` وحارس السؤال خارج المجال، ~10 أسطر + حالتي اختبار)، ثم Commit واحد للملفات البرمجية والاختبارات في القسم H.

**الخطوة التالية المقترحة**:
1. موافقتك على إصلاح F1 (الخيار C) — تنفيذ + اختباران (توجيه يحوي «لو السؤال خارج مجال الدرس» + اختبار نصي ثابت).
2. إعادة `vitest run` سريعة للملفات المتأثرة.
3. ثم Commit منفصل بعنوان مقترح: `feat(ai): phase 3 adaptive teaching intelligence` — بالملفات الثلاثة عشر فقط، مع الحفاظ على تعديلات المستخدم الملتصقة.

**التوقف هنا**: لم يُنفَّذ أي إصلاح، ولا commit، ولا push — بانتظار مراجعتك وموافقتك.
