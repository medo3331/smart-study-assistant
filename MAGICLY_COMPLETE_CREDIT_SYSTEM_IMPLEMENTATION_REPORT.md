# MAGICLY — Complete Credit System Implementation Report

**التاريخ:** 2026-12-06
**النطاق:** إغلاق محاسبة نظام AI Credits في المشروع الأساسي — تنفيذ محلي فقط
**التوقف عند:** لا SQL على قواعد فعلية، لا تفعيل خصومات في Production، لا تعديل أرصدة، لا Commit/Push/Deploy.

---

## 1. ملخص تنفيذي

| البند | الحالة |
|---|---|
| Migration 167 (أجسام حية + حرس ملكية + حرس PUBLIC) | ✅ جاهزة ومُثبتة 29/29 على PostgreSQL حقيقي — **بانتظار موافقة التطبيق** |
| Image Studio `/api/ai/image` | ✅ **مربوط بالـLedger** (حجز حسب الموديل قبل المزود + refund عند الفشل) |
| TTS ElevenLabs `/api/voice/speak` | ✅ **مربوط** (حجز حسب الأحرف — الحجز فقط عند استخدام المزود المدفوع) |
| STT المحاضرات `/api/lecture-transcription/transcribe` | ✅ **مربوط** (حجز حسب مدة التسجيل المقدرة من الحجم) |
| OCR `/api/analyze-file` (ocr.space) | ✅ **مربوط** (حجز 1 قبل الاستخراج) |
| مسارات aiRouter الأربعة بلا حجز | ✅ **مربوطة** (generate، lectures chat، lesson-content، magic-assistant بحد يومي) |
| Web Research / Slides / Unified AI / Agents / Diagrams / Lab | ✅ كانت محاسَبة مسبقًا (أعيد التحقق) |
| تسعير مركزي موحد | ✅ `lib/ai/credit-pricing.ts` — مصدر واحد، الخادم هو المرجع |
| تقرير الـReconciliation التفصيلي | ✅ `MAGICLY_RECONCILIATION_PENDING_OPERATIONS.csv` (649 صفًا من القاعدة الحية — قراءة فقط) |
| الاختبارات | ✅ **1485/1485** + tsc 0 + eslint 0 + harness 29/29 |

**النتيجة:** كل مسار مزود مدفوع في المشروع يمر الآن بحجز ذري قبل النداء، مع refund عند الفشل وidempotency عبر `ref_id`. لا نظام محاسبة موازٍ — كل الربط على `guardAiAccessAndReserve` / `consumeServiceQuota` الموجودين.

---

## 2. الملفات المعدلة (هذه الجولة)

| الملف | التغيير |
|---|---|
| `lib/ai/credit-pricing.ts` | +ثوابت `tts-elevenlabs`/`stt-transcribe`/`ocr-analyze` + `IMAGE_STUDIO_COST_BY_MODEL` + `ttsCreditCost()` + `sttCreditCost()` (بمصادر موثقة) |
| `app/api/ai/image/route.ts` | حجز Credits قبل `generateEducationalImage` بسعر الموديل + refund عند فشل المزود. البوابات الثلاث (premium gate / Redis limit / daily quota) كما هي |
| `app/api/voice/speak/route.ts` | حجز قبل نداء ElevenLabs فقط (الكاش وGroq مجانيان بلا محاسبة) + refund عند الـfallback لـGroq أو فشل الشبكة |
| `app/api/lecture-transcription/transcribe/route.ts` | حجز بعد التحقق من الحجم الحقيقي وقبل النداء المدفوع (للمستخدمين المسجلين؛ الزائر بلا Ledger — حدّه التذكرة+IP+الميزانية) + refund عند فشل التفريغ |
| `app/api/ai/generate/route.ts` | حجز `chat` (1) قبل `aiRouter.completeChat` + refund عند الفشل |
| `app/api/lectures/[id]/chat/route.ts` | نفس النمط |
| `app/api/lesson-content/route.ts` | حجز في فرعي `explain_unit` (summary/detail — مرجع واحد للطلب) + `checkpoints` + refund عند الفشل وحتى عند رد غير صالح |
| `app/api/magic-assistant/chat/route.ts` | حد يومي من الخادم عبر `consume_service_quota` (خدمة جديدة `magic_assistant` — مشمول بالاشتراك بلا خصم Credits، مطابق للكاتالوج) |
| `lib/ai/service-registry.ts` | +خدمة `magic_assistant` {free:0, pro:50, ultra:50} — من الكاتالوج |
| `app/api/analyze-file/route.ts` | حجز `ocr-analyze` (1) قبل `extractTextFromFile` + refund عند الفشل |
| `lib/ai/__tests__/ai-content-services.test.ts` | تحديث جرد الخدمات (ثمانٍ الآن) |
| `app/api/ai/__tests__/full-coverage-credit-wiring.test.ts` | **جديد — 11 اختبارًا** |
| `MAGICLY_RECONCILIATION_PENDING_OPERATIONS.csv` | **جديد — 649 صفًا** من القاعدة الحية (قراءة فقط، user_id مقصوص لأول 8 محارف) |

---

## 3. التسعير — الأسعار ومصادرها

### مأخوذ من توثيق المشروع القائم (لا اختراع)

| الخدمة | السعر | المصدر |
|---|---:|---|
| Chat/Explain/Tutor/Summarize/Quiz/Flashcards | 1 | `CREDIT_COSTS` القائم (موثق منذ Phase 3.2) |
| Image Generation (standard/SD/Premium) | 1 / 3 / 5 | `CREDIT_COSTS["image-gen", "image-gen-sd", "image-gen-premium"]` — مستخدمة في `/api/ai/route.ts` media branch و`/api/ai/image-gen` |
| Slides / Plan / Diagram / File ops / Web Research / Lab | 5 / 5 / 2 / 2–3 / 2 / 1 | `CREDIT_COSTS` القائم |
| STT | 0.5 كريدت/دقيقة، سقف 50 | `OPERATION_CATALOG.audio_transcription` في `pricing-config.ts` (`perUnit minutes × 0.5, maxCost 50`) |

### Image Studio — ربط على الثوابت القائمة بلا أسعار جديدة

`IMAGE_STUDIO_COST_BY_MODEL`: pollinations → 1 (`image-gen`)، stable-diffusion-xl → 3 (`image-gen-sd`)، dall-e-3 / flux-pro / openrouter-flux / openrouter-seedream → 5 (`image-gen-premium`). أي موديل غير معروف → 5 (الأسوأ — لا ثغرة تسعير).

### تسعير مقترح (PROPOSED) — لا أسعار مزودين موثقة داخل المشروع

| الخدمة | المقترح | الأساس والهامش |
|---|---|---|
| TTS ElevenLabs | **1 كريدت / 500 حرف** (حد أدنى 1؛ نص الراوت ≤2400 حرف ⇒ ≤5) | ElevenLabs يتحاسب بالحرف؛ لا سعر موثق بالكود ⇒ وحدة تقديرية متحفظة. خصم فعلي فقط عند استخدام ElevenLabs (Groq مجاني يُسترجع) |
| STT (تنفيذ) | تقدير المدة من الحجم: **1MB ≈ دقيقة** ⇒ `ceil(min × 0.5)`, سقف 50 | مطابق للكاتالوج؛ التقدير مضبوط بـ`verifyUploadedObject` (الحجم الحقيقي) |
| OCR ocr.space | **1 كريدت / طلب تحليل** | الراوت ينفذ حتى 6 نداءات OCR للملف (`MAX_OCR_PDF_PAGES=6`) |

⚠️ **هذه الأسعار المقترحة لا تُفعَّل على المستخدمين حتى موافقتك** — التفعيل الفعلي يتطلب Deploy (ممنوع حاليًا). الاعتماد على حساب المزود الفعلي عند توفر فواتير ElevenLabs/ocr.space لتثبيت الوحدات النهائية.

---

## 4. خدمات ما زالت بلا خصم (قرار موثق — ليس سهوًا)

| الخدمة | السبب |
|---|---|
| `/api/voice/transcribe` (Whisper عبر Groq) | مجاني حاليًا — حد 10/دقيقة Redis. راقب تغير سياسة Groq |
| `magic-assistant/chat` (Credits) | كاتالوج المشروع يصنفه `SUBSCRIPTION_INCLUDED` بلا خصم — طُبّق حده اليومي 50 من الخادم بدلًا منه |
| `pollinations` في الاستوديو | يُحاسب الحد الأدنى 1 (محاسَب) |
| Cache hits (TTS/web_search_cache) | صفر تكلفة مزود — صفر محاسبة (مقصود) |

---

## 5. منع الازدواج بين نظامي الحصة والـCredits (Image Studio)

- **الحصة اليومية** (`consume_service_quota` → `ai_service_usage_daily`): تعدّ **عدد العمليات** يوميًا حسب الباقة — ذرية بـadvisory lock.
- **Credits** (`reserve_ai_credit` → `ai_credit_ledger`): تحاسب **التكلفة** بالكريدت.
- النظامان مستقلان: لا تضاعف الخصم داخل Credits (idempotency على `ref_id` يمنع التكرار)، وفشل الحجز يمنع المزود **قبل** أن تُحسب الخانة؟ لا — الخانة تُحسب قبل الحجز، وعند فشل المزود تُرجع Credits **ولا تُرجع** خانة الحصة (السياسة الموثقة في `refundServiceQuota`: الخدمات الغالية بلا استرجاع خانة). لو أردت عكس ذلك فهو قرار سياسة منفصل.
- فشل أي نظام لا يفتح تجاوزًا: فشل quota ⇒ fail-closed (موجود)، فشل حجز ⇒ لا مزود.

---

## 6. الاختبارات — النتائج الفعلية

### جديد: `full-coverage-credit-wiring.test.ts` (11/11 ✅)
1. تسعير Image Studio: mapping كامل + موديل غير معروف ⇒ premium (لا ثغرة).
2. TTS: 500 حرف/كريدت + الحدود (0، 501، 2400، NaN).
3. STT: 0.5/دقيقة + سقف 50 + NaN.
4. Image Studio: فشل الحجز ⇒ **المزود لا يُستدعى** والرد 402؛ السعر حسب الموديل.
5. Image Studio: نجاح ⇒ لا refund؛ فشل مزود ⇒ refund مرة واحدة.
6. TTS: بلا مفتاح ElevenLabs ⇒ بلا حجز أصلًا.
7. TTS: فشل الحجز ⇒ لا fetch للمزود.
8. TTS: fallback لـGroq ⇒ refund؛ نجاح ⇒ لا refund؛ فشل شبكة ⇒ refund.
9. `/api/ai/generate`: فشل الحجز ⇒ `completeChat` لا يُستدعى.
10. `/api/ai/generate`: فشل مزود ⇒ refund؛ نجاح بسعر chat=1.
11. OCR: فشل الحجز ⇒ لا استخراج؛ فشل استخراج ⇒ refund.

### الجولة الكاملة
- `vitest lib/ai lib/agent app/api` → **1485/1485** ✅ (شاملة: idempotency 12، fail-closed 15، billing lifecycle 19، guards، c4-usage)
- `tsc --noEmit` → 0 ✅
- `eslint` على كل الملفات المعدلة → نظيف ✅
- harness `scripts/db/test-quota-167-embedded.cjs` → **29/29** ✅

### ما يثبته الإجمالي (المطلوب §6 من التكليف)
- لا استخدام مدفوع بلا حجز — ✅ (اختبارات «المزود لا يُستدعى» لكل مسار جديد + السابقة).
- لا خصم مزدوج — ✅ (idempotency على `ref_id` مثبتة على PostgreSQL حقيقي في الـharness).
- لا refund مزدوج / بلا حجز — ✅ (`refundAiCreditIfNeeded` + اختبارات idempotency القائمة).
- فشل فحص الحد ⇒ لا مزود — ✅ (degraded ⇒ 503).
- الرصيد المعروض = Ledger — ✅ (`SUM(delta)`, `no-store`).
- تزامن الحجز الذري على قاعدة حقيقية — ✅ 29/29 (advisory lock)؛ **تزامن HTTP تحت ضغط على Staging يبقى للخطة C1–C7**.
- لا رصيد سالب — ✅ (harness: الحد اليومي الداخلي + reserve يرفض نقص الرصيد).
- أدوار RPC — ✅ (harness: anon/authenticated/service_role).

---

## 7. Reconciliation — العمليات القديمة

**الملف:** `MAGICLY_RECONCILIATION_PENDING_OPERATIONS.csv` — 649 عملية معلقة من القاعدة الحية (استعلام قراءة فقط)، لكل صف: ledger_id، user_id (8 محارف)، ref_id، المبلغ، التاريخ، العمر بالأيام، النوع، الموديل، عدد أحداث الاستخدام الدالة، الفئة، التوصية.

**منهجية الدليل:** حدث استخدام لنفس المستخدم خلال 5 دقائق بعد `reserved_at` (نفس منهجية التدقيق السابق — أعادت إنتاج أرقامه).

| الفئة | العدد | التوصية |
|---|---:|---|
| A — لها دليل استخدام | **364** | لا استرجاع (استهلاك حقيقي) |
| B1 — بلا دليل، ≥30 يومًا | **280** | مراجعة بشرية (قائمة عينات للمالك) |
| B2 — بلا دليل، 2–30 يومًا | **5** | استرجاع آلي بعد موافقتك |
| B3 — بلا دليل، <48 ساعة | **0** | مؤجل |

(التقسيم في التدقيق السابق كان 362/287 — الفرق 364/285 ناتج عن تقدم الأيام بين الجولتين والنافذة نفسها.)

**لا تعديل أي رصيد** — التنفيذ يتطلب موافقتك على دفعات B2 ثم B1.

---

## 8. حالة Migration 167

- **جاهزة بالكامل** ولم تتغير هذه الجولة: أجسام حية + حرس ملكية + حرس PUBLIC + قفل جدول العدّادات.
- مطابقة حرفية للقطة الحية (اختبار دائم يمنع الانحراف) + 29/29 على PostgreSQL حقيقي.
- **الثغرتان ما زالتان مفتوحتان في الإنتاج حتى تطبيقها** (anon على دوال الحصص + `grant_monthly_credits` لأي authenticated) — التطبيق أولوية أولى عند موافقتك، يليه فحص `db/167-permission-tests.sql`.

---

## 9. المخاطر المتبقية

1. **الأسعار المقترحة (TTS/STT/OCR)** تحتاج تثبيتًا من فواتير المزودين — التقديرات متحفظة لكنها ليست أسعارًا مثبتة.
2. **حساب STT بالحجم** تقدير (1MB≈دقيقة) — ملفات WAV غير المضغوطة قد تضاعف التقدير؛ الحد الأقصى 50 يحد من الأثر.
3. **التزامن الفعلي بين instances** غير مختبر تحت ضغط HTTP — خطة C1–C7 جاهزة (`MAGICLY_STAGING_CONCURRENCY_PLAN.md`).
4. **حصص الزوار في STT** بلا Ledger (زائر بلا حساب) — الحماية: تذكرة الملكية + حد IP + ميزانية يومية عالمية.
5. `ai_usage_events.idempotency_key` لا يطابق `ref_id` — مطابقة الأدلة تعتمد نافذة زمنية؛ لو أضيف `ref_id` لأحداث الاستخدام مستقبلًا تصبح المطابقة قاطعة.

---

## 10. يحتاج موافقتك المنفصلة

1. **تطبيق `db/167` على Staging** ثم Production (يغلق الثغرتين الحيتين) + فحوص `db/167-permission-tests.sql`.
2. جولة التزامن C1–C7 على Staging.
3. **تثبيت أسعار TTS/STT/OCR** المقترحة (بتشغيل الخصومات فعليًا بعد Deploy — منفصل عن تطبيق 167).
4. قرار استرجاع خانة الحصة اليومية عند فشل مزود الصور (حاليًا: لا استرجاع — سياسة موثقة).
5. تنفيذ Reconciliation: عينات B1 للمراجعة البشرية + دفعة B2 الآلية (5 عمليات).
6. أي Commit/Push/Deploy.

---

## 11. الحكم النهائي

**نظام Credits الآن موثوق محاسبيًا:** كل مسار مزود مدفوع (بلا استثناء موثق في §4) يمر بحجز ذري ⇒ مزود ⇒ تسوية/استرجاع، عبر النظام المركزي القائم بلا ازدواج، ومثبت باختبارات تمنع رجوع الثغرات. **الإغلاق الكامل المعلن يتوقف على:** تطبيق 167 (ثغرتان حيتان في الإنتاج)، تنفيذ جولة التزامن على Staging، وتثبيت الأسعار المقترحة بقرارك.
