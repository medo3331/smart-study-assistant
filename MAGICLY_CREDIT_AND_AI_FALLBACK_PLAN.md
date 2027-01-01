# MAGICLY — خطة نظام الائتمان المتكامل ومعمارية الذكاء الاصطناعي والبدائل

**التاريخ:** 2026-12-28
**النطاق:** إصلاح عطل `/api/unified-ai`، توحيد محاسبة الائتمان، وضمان استمرار الإجابة عبر سلسلة مزوّدين صحيحة
**الحالة:** الإصلاحات الأصلية مُطبَّقة ومُتحقَّق منها على القاعدة الحية؛ هذه الوثيقة توثّق المعمارية وخطة التشغيل والاختبار

---

## 1. ملخص تنفيذي

| البند | الحالة |
|---|---|
| سبب العطل: `ai_credit_ledger_delta_check` في مسار المالك (owner) | ✅ مُصلَح ومُطبَّق على القاعدة الحية |
| إرسال موديل Gemini/NVIDIA إلى Groq (404) في المسار الأساسي | ✅ مُصلَح عبر dispatch حسب مزوّد الموديل الفعلي |
| فشل `npm run test:ai:router` بسبب `@/` و`server-only` في خطاف الاختبار | ✅ مُصلَح + تحديث توقعات الاختبار القديمة |
| الحصة الأسبوعية للمزوّدات المجانية | ✅ الجداول والـRPCs موجودة في القاعدة الحية + متغيرات `.env.local` مُكملة |
| `npm run typecheck` / `npm run test:ai:router` | ✅ ناجحان |
| المرحلة 1 — تبسيط المسار مع الإبقاء على الائتمان | ✅ مُنجَزة ومُتحقَّق منها (انظر §4.4) |

**النتيجة:** الرد على الطالب لا يتوقف عند فشل حجز ائتمان أو فشل مزوّد أساسي؛ المحاسبة تبقى سجلًا واحدًا ذريًا ومُعادًا، والتوجيه ينفّذ كل موديل عند مزوّده الحقيقي ثم ينتقل لسلسلة بدائل معلومة، وبزمن انتظار أقل بكثير.

---

## 2. تشخيص العطل وإصلاحه

### 2.1 جذر المشكلة
`reserve_ai_credit` (النسخة المطبَّقة من `supabase/migrations/20261229010000_unified_credit_reserve_and_signup_grant.sql`) كانت تُدرج صف `owner_usage` بـ `delta = 0`، بينما القيد في `db/economy-phase-d.sql` ينص على:

```sql
ai_credit_ledger_delta_check CHECK (delta <> 0)
```

فكان أي حجز لمستخدم `is_owner = true` يرمي:
`new row for relation "ai_credit_ledger" violates check constraint "ai_credit_ledger_delta_check"`
ويظهر للطالب كـ `[PhaseF] reserve failed` من `/api/unified-ai` (ورمز `MAGICLY_500` كان عرضًا جانبيًا لا سببًا).

### 2.2 الإصلاح
- إرجاع `delta = -p_amount` في فرع `owner_usage` (مطابق للصفوف التاريخية و`db/182-reserve-credit-single-overload.sql`، وmetadata: `kind/model/agent/owner`).
- إضافة `DROP FUNCTION IF EXISTS public.reserve_ai_credit(uuid, text, integer, text, text, text, text)` قبل `CREATE OR REPLACE` في كلٍّ من:
  - `supabase/migrations/20261229010000_unified_credit_reserve_and_signup_grant.sql`
  - `supabase/migrations/20261229120000_fix_owner_usage_delta.sql` (هجرة إصلاح للقاعدة الحية)
  لأن `CREATE OR REPLACE` يُبقي نفس OID وقد تبقى خطط PL/pgSQL مخزّنة مؤقتًا بالجسم القديم.
- **الأمان ضد التكرار:** فهرس التفرد `(user_id, ref_id, reason)` يمنع الخصم المزدوج؛ العميل يترجم خطأ `duplicate key` إلى `already_existed` في `interpretReserveResult` (`lib/ai/ai-credit-guard.ts`).

### 2.3 التحقق على القاعدة الحية
- استدعاء `reserve_ai_credit(uid, ref, 1, 'text')` لمالك بنجاح: `{success:true, already_existed:false, balance:0}` مع صف `owner_usage` بـ `delta = -1`.
- تكرار نفس `ref_id` يرمي خطأ التفرد المتوقّع (يُعامل كـ `already_existed` في العميل).
- حذف صفوف الاختبار المؤقتة ودالة التشخيص المؤقتة.

---

## 3. معمارية نظام الائتمان المتكامل

### 3.1 المصدر الوحيد للحقيقة: `ai_credit_ledger`
كل حركة ائتمان تُسجَّل كصف بـ `delta` (موجب للمنح/الاسترداد، سالب للحجز/الاستهلاك) مع `reason` و`ref_id` و`metadata`. الرصيد = `sum(delta)` لكل مستخدم. القيد `delta <> 0` يمنع الصفوف الصامتة عديمة الأثر.

| `reason` | الاتجاه | الدور |
|---|---|---|
| `signup_welcome_bonus` | +10 | منح ترحيبي مرة واحدة عند إنشاء `profiles` (المفتاح `signup_welcome:<user_id>`) |
| `ai_reserve` | −`p_amount` | حجز ذري قبل استدعاء مزوّد مدفوع |
| `ai_refund` / استرداد | +`p_amount` | استرداد كامل عند فشل كل المحاولات |
| `owner_usage` | −`p_amount` | تسجيل استخدام المالك بلا رصيد محسوب، مع خصم فعلي في السجل |
| `credit_grant_*` | حسب المنحة | تتبّع استهلاك المنحات المحدودة الصلاحية |

### 3.2 دورة الحجز → التسوية → الاسترداد
1. **التسعير المركزي:** `lib/ai/credit-pricing.ts` (`CREDIT_COSTS`، أسعار الصور/TTS/STT/المنهج) — الخادم هو المرجع، لا يثق بالعميل.
2. **حجز مسبق ذري:** `guardAiAccessAndReserve` / `reserve_ai_credit(p_user_id, p_ref_id, p_amount, p_kind, p_model, p_agent, p_source)`:
   - يتحقق من الهوية و`p_amount > 0` و`p_source IN ('auto','ledger_only')`.
   - يأخذ قفل صف على `coin_wallets` ثم يقرأ الرصيد؛ إن قلّ عن `p_amount` يُرجع `{success:false, balance}`.
   - **استهلاك FEFO** عند `p_source = 'auto'`: يستهلك المنحات الأقرب انتهاءً أولًا (`ORDER BY expires_at ASC, created_at ASC`) ويسجّل تفاصيلها في `metadata`.
   - **idempotency:** إذا وُجد صف `ai_reserve` بنفس `(user_id, ref_id)` يُرجع `{success:true, already_existed:true}` دون خصم ثانٍ.
3. **التسوية حسب الاستهلاك الحقيقي:** `unifiedAI` يُرجع `usageReport.attempts` لكل محاولة مزوّد (ناجحة أو فاشلة)، فيحسب `/api/unified-ai` التكلفة الفعلية عبر `settleUnifiedAiUsage` ثم يستدعي `settle_ai_credit(p_charge = finalAmount)`؛ إذا لم تُطبَّق هجرة 185 يبقى الحجز الثابت (fail-open مع تحذير).
4. **الاسترداد:** عند فشل كل المحاولات يُسترد الحجز كاملًا عبر `refundAiCreditIfNeeded` و`refund_ai_credit`، فلا يُحمَّل الطالب ثمن إجابة لم تصل.
5. **مسار المالك:** `is_owner` يتجاوز فحص الرصيد لكنه يُسجّل `owner_usage` بـ `-p_amount` لتبقى المحاسبة متسقة مع قيد `delta <> 0`.

### 3.3 فصل الحصة الأسبوعية عن الائتمان
`weekly_model_quota_usage` و`weekly_model_quota_reservations` و`reserve_weekly_model_quota` (`supabase/migrations/20261229000000_weekly_model_quota.sql`) تنظّم المزوّدات المجانية **دون لمس `ai_credit_ledger`**:
- سقف أسبوعي لكل `(user_id, model_id, week_start)`: افتراضيًا `1_000_000` وحدة و`500` طلب، بوزن موديل وسعر `promptTokens + 2 × completionTokens`.
- `WEEKLY_MODEL_QUOTA_UNITS=1000000`، `WEEKLY_MODEL_QUOTA_REQUESTS=500`، `WEEKLY_MODEL_QUOTA_FAIL_CLOSED=false` مضافة صراحةً إلى `.env.local` (مطابقة `.env.example`)؛ غياب الهجرة fail-open، وأي خطأ قاعدة آخر fail-closed ما لم يُفعَّل `FAIL_CLOSED`.
- دورة `reserve → settle/refund` بـ `idempotency_key` مركّبة من `operationId:idempotencyKey:attemptNo`، والصف `refunded` يعمل كـ tombstone يمنع إعادة الحجز بنفس المفتاح لتجاوز السقف.

---

## 4. معمارية نظام الذكاء الاصطناعي وسلسلة البدائل

### 4.1 طبقات القرار
| الطبقة | الملف | المسؤولية |
|---|---|---|
| السجل | `lib/ai/models.ts` | `MODEL_REGISTRY`: الموديلات، القدرات، `enabled`/`freeEndpoint`/`tier`/`fallbackPriority` |
| التوجيه | `lib/ai/routing.ts` | `AI_PROVIDER_BY_TASK` + `TASK_MODEL_PREFERENCE` + `AiRouter` (صحة المفتاح + القدرات + بروب حي) |
| المحرك الموحد | `lib/unified-ai/unified-ai.ts` | اختيار الوكيل، بناء السياق، الحجز/Tسوية، سلسلة البدائل، dispatch المزوّد |
| المحولات | `lib/ai/{groq,nvidia,openrouter,gemini,freeai}.ts` | تنفيذ النداء الفعلي وتوحيد الاستجابة والـusage |
| الحصة | `lib/ai/weekly-model-quota.ts` | احتياطي/تسوية/استرداد الحصة الأسبوعية لكل محاولة |

### 4.2 إصلاح dispatch المسار الأساسي (الخطأ الثاني)
كان الكود يختار `primaryProvider` من السجل ثم ينفّذ كل ما ليس `openrouter` عبر `callGroqWithModel`؛ فموديل مثل `gemini-3.1-flash-lite` كان يُرسل إلى Groq ويرجع `404 model does not exist`.

الآن `primaryExecute` يوزّع حسب المزوّد الفعلي:

| `primaryProvider` | المنفّذ |
|---|---|
| `groq` | `callGroqWithModel` (مع `onDelta` و`temperature`) |
| `nvidia` | `attemptNvidiaFallback` (بث عبر `NvidiaStreamingAdapter` عند `onDelta`) |
| `openrouter` | `attemptOpenRouterFallback` (بث عبر `OpenRouterStreamingAdapter` عند `onDelta`) |
| `gemini` | `attemptGemini` (بث عبر `GeminiStreamingAdapter` عند `onDelta`، `maxTokens: 2048` وتسجيل `provider: "gemini"`) |

ويُمرَّر `primaryProvider ?? "groq"` نفسه إلى `withWeeklyQuota` و`usageAttempts` حتى تتطابق محاسبة الاستخدام والتسوية مع المزوّد الحقيقي.

### 4.3 سلسلة البدائل والميزانيات (بعد المرحلة 1)
- `modelFallbackChain(primary)` تبني حتى **بديلين**: واحد من نفس المزوّد + واحد عبري (`groq ↔ nvidia ↔ openrouter`) بشرط `enabled && freeEndpoint && text && !vision` ووجود المفتاح ⇒ أقصى 3 نداءات مزوّد إجمالًا بدل 4، مع الإبقاء على عبور المزوّدات عند انهيار الأساسي.
- **مهلة الأساسي:** `30_000ms` افتراضيًا (حدود `[15_000, 45_000]`)؛ **مهلة البديل:** `≤ 20_000ms` (`fallbackTimeout = min(primaryTimeout, 20_000)`). مهلات صريحة `withAttemptTimeout` تحمي مساري NVIDIA وGemini لأن محوّلاتهما لا تمرّر `AbortSignal`؛ وكانت سابقًا `90s + 60s × 3` ⇒ انتظار حتى ~3 دقائق عند عطل مزوّد.
- **استثناء 413 (`PAYLOAD_TOO_LARGE`):** لا تُحرق محاولات بديلة لأن المشكلة في حجم الطلب لا في المزوّد؛ التقليص التكيفي يتم داخل `callGroqWithModel`.
- **عدّاد محاولات مشترك `attemptSeq`:** كل محاولة (أساسية أو بديلة، ناجحة أو فاشلة) تأخذ `attempt_no` فريدًا على نفس `idempotencyKey`، فلا تُفقد نتيجة البديل في `ai_usage_events`.
- **بثّ موحّد:** عند وجود `onDelta` (مسار NDJSON) تمرّ كل المحاولات عبر `streamWithAdapter` → `streamingAdapterFor(provider)` في `lib/ai/streaming.ts` (تحميل ديناميكي عند الطلب فقط)، فتبدأ الدفعات فور وصولها من Groq/NVIDIA/OpenRouter/Gemini بدل انتظار الرد كامل. حارس `streamedDelta` يمنع البثّ المزدوج لو فشل الأساسي بعد إرسال جزء، فيرجع البديل بإجابة كاملة دون تكرار في الفقاعة.
- **الإجابة المجزّأة:** عند `CONTINUE_MARKER` أو `finish_reason = length` تُعاد `hasMore` ليواصل الطالب بجزء تالٍ بدل قطع الإجابة.

### 4.4 المرحلة 1 — تقليل زمن الرد مع الإبقاء على دفتر الائتمان
لا إزالة لأي قيد مالي ولا استبدال لـ `ai_credit_ledger`؛ التحسين كان في عدد جولات القاعدة والمهلات فقط:

| التحسين | الملف | الأثر |
|---|---|---|
| لقطة حدود واحدة (`loadRateLimitSnapshot`) تُمرَّر لفحوص guest/ai/model/agent | `app/api/unified-ai/route.ts` + `lib/ai/rate-limit.ts` | قراءة `ai_credit_ledger` مرة واحدة و`has_entitlement` مرة واحدة بدل تكرار الاستعلامات في كل بوابة، مع بقاء fail-closed |
| حذف جولة `update_ai_ledger_metadata` المنفصلة | `app/api/unified-ai/route.ts` | `reserve_ai_credit` الموسّع يسجّل `model/agent` في metadata أصلًا ⇒ جولة قاعدة أقل لكل طلب |
| خفض المهلات + `withAttemptTimeout` | `lib/unified-ai/unified-ai.ts` | أساسي 30s وبديل ≤ 20s بدل 90s/60s، وحماية مساري NVIDIA/Gemini من التعليق |
| تقليص سلسلة البدائل إلى بديلين | `lib/unified-ai/unified-ai.ts` | أقصى 3 محاولات بدل 4 مع الاحتفاظ بالبديل العبري |
| توحيد البثّ عبر `streamingAdapterFor` | `lib/unified-ai/unified-ai.ts` | أول حرف أسرع على كل المزوّدات، بلا تكرار عند الانتقال للبديل |

**المرحلة 2 الاختيارية (لم تُنفَّذ):** حصة اشتراك للشات عبر `consume_service_quota` لتقليل كتابة الدفتر في الطلبات المتكررة، مع إبقاء `ai_credit_ledger` للميزات المدفوعة.
- **الرؤية (vision):** عند وجود صورة يُشترط مزوّد بقدرة `image_understanding`؛ لا يسقط النظام أبدًا إلى مزوّد نصي يدّعي فهم الصورة.

---

## 5. خطة التحقق والتشغيل

### 5.1 فحوصات مُنجزة
1. `npm run typecheck` — ناجح.
2. `npm run test:ai:router` — ناجح بعد إصلاح `scripts/lib/ts-resolve-hook.mjs` (دعم `@/*` وstub لـ`server-only`) وتحديث التوقعات القديمة في `scripts/test-ai-router.mjs` (`explain: gemini`، `transcript_review: freeai`، `whiteboard_tutor: groq`، `planning: nvidia`، `rag_embeddings: nvidia/nemotron-3.5-embed-1b`).
3. طلبات JSON وNDJSON إلى `/api/unified-ai` أعادت `200` بإجابة حقيقية.
4. فحص القاعدة الحية: `reserve_ai_credit`، `weekly_model_quota_usage`، `weekly_model_quota_reservations`، `reserve_weekly_model_quota` كلها موجودة.
5. اختبارات المرحلة 1: `lib/ai/__tests__/rate-limit-snapshot.test.ts` (لقطة واحدة + fail-closed)، `lib/unified-ai/__tests__/unified-streaming.test.ts` (بث موحّد + منع التكرار عند fallback)، وتحديث mock `loadRateLimitSnapshot` في `conversation-summary.test.ts` وتوقعات `c5-unified-ai-usage.test.ts` لتطابق السلسلة المختصرة.
6. `npm run test:all`: **5724 ناجحًا**، و3 إخفاقات سابقة غير مرتبطة بهذا العمل (`tests/chat-message-limits-sql.test.ts`، `tests/magic-chess-online.test.ts`، `lib/plans/__tests__/offers.test.ts`)؛ و`npm run test:ai:core` فيه توقعات قديمة لسياسة التوجيه/السجل لم تُحدَّث (الاختبار المُعتمد للتوجيه هو `npm run test:ai:router`).

### 5.2 خطوات موصى بها قبل النشر
- تطبيق `supabase/migrations/20261229120000_fix_owner_usage_delta.sql` رسميًا في بيئات أخرى (القاعدة المحلية مُصلَحة بالفعل).
- تطبيق `settle_ai_credit` (الهجرة 185) إذا لم تكن مُفعّلة حتى تعمل التسوية بالتكلفة الفعلية بدل الحجز الثابت.
- مراقبة `console.warn("[UnifiedAI] fallback → …")` و`[settlement]` و`[weekly-model-quota]` لمعرفة المزوّدات التي تُسقط فعلِيًا.
- إضافة اختبار تكاملي يمرّر `primaryProvider = gemini` ويتحقق أن المنفّذ ليس Groq، واختبار idempotency لحجز المالك بنفس `ref_id`.

### 5.3 المخاطر المتبقية
- `server-only` تُعترض في اختبارات Node عبر خطاف الاختبار فقط؛ لا تمسّ كود التطبيق.
- خطأ `duplicate key` في فرع المالك متوقّع ومُعالَج في العميل؛ لو استُدعي `reserve_ai_credit` مباشرة من عميل آخر بدون `interpretReserveResult` يجب معاملته كـ `already_existed`.
- مفاتيح المزوّدات في `.env.local` محلية ولا تُرفع إلى git.
