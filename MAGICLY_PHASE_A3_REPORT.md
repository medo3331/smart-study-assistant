# Magicly — Phase A.3 Report: Actual Cost Reporting + Image Studio Shadow Metering

**Date:** 6 Dec 2026 · **Repo:** `feat/community-c1-discovery` @ `dc8cf94a` (لم يتغير أثناء المهمة)
**الوضع:** تنفيذ محلي فقط — لا SQL على أي قاعدة فعلية، لا Commit/Push/Deploy، لا تعديل أرصدة أو حصص أو أسعار.

---

## 1. الملفات المعدلة وأسباب كل تعديل

| الملف | التغيير | السبب |
|---|---|---|
| `lib/admin/ai-usage.ts` | إضافة `costUsdActual` إلى `ShadowCostRow` و`totals` + عمود SQL `cost_actual` (FILTER على وجود المفتاح فقط) | Step 1 — تجميع التكلفة الفعلية منفصلًا تمامًا عن Estimated |
| `app/api/ai/image/route.ts` | تمرير `metering: { userId, operationId: null, idempotencyKey: guard.refId }` إلى `generateEducationalImage` | Step 2 — ربط Image Studio بالقياس؛ هوية الطلب = مفتاح الحجز نفسه |
| `lib/admin/__tests__/shadow-cost-summary.test.ts` | **جديد** — 10 اختبارات لتجميع Actual/Estimated/Unknown/No-evidence | Step 1 اختبارات إلزامية |
| `app/api/ai/__tests__/full-coverage-credit-wiring.test.ts` | اختباران جديدان لهوية قياس Image Studio | Step 2 اختبارات إلزامية |
| `scripts/db/test-shadow-cost-actual-embedded.cjs` | **جديد** — harness PostgreSQL فعلي (embedded-postgres) يثبت تجميع SQL التقرير الحرفي | إثبات سلوك PostgreSQL لا الكود فقط |

**ملفات لم تُلمس:** كل شيء آخر — بما فيها `lib/ai/ingest/`، نظام الحجز (`ai-credit-guard.ts`)، `shadow-meter.ts`، `usage-accounting.ts`، والعمل المتزامن (116 مدخلًا dirty محفوظًا كما هو).

## 2. المسارات الفعلية المتبعة (Image Studio)

```
POST /api/ai/image
  → requireUser → resolveServiceTier (403 مجاني) → checkRateLimit (3/دقيقة)
  → consumeServiceQuota (402 حصة يومية)
  → guardAiAccessAndReserve  ← 💳 الحجز الذري (سعر imageStudioCreditCost حسب الموديل)
  → generateEducationalImage  ← 🧾 القياس المظلي (A.3) بهوية guard.refId
       ├─ openrouter-flux        attempt 0 (سعر رسمي $0.0315 + usage.cost فعلي)
       ├─ openrouter-seedream    attempt 1 (سعر مجهول ⇒ unknown)
       ├─ pollinations           attempt 2 (مُدعّم ⇒ unknown؛ صفر فعلي مؤكد يُحترم)
       ├─ dall-e-3 / flux-pro / sdxl  (حسب المفاتيح المتاحة)
       └─ كل فشل ⇒ حدث no-evidence بلا تكلفة
  → فشل شامل ⇒ refund مرة واحدة (الموجود سابقًا — لم يتغير)
```

- **كل محاولة لها attemptNo** يولّده المولّد داخليًا (`ordered.indexOf(gen)`) — نفس تصميم `/api/ai/image-gen` حرفيًا، بلا أي منطق قياس مكرر في المسار.
- **الهوية ثابتة للطلب المنطقي:** `guard.refId` يُحسب مرة واحدة قبل الاستدعاء؛ كل محاولات السلسلة تتشاركه وتتمايز بـattemptNo.
- **عدم ازدواج القياس:** حدث الفشل الشامل يُسجَّل داخل المولّد قبل الـthrow؛ الـcatch في المسار يعمل refund فقط — لا حدث ثانٍ ولا refund مضاعف (مثبت باختبار wiring).
- **بلا أي خصم/حجز/تسوية جديدة:** القياس fire-and-forget عبر `recordAiUsage` — صفر RPC في كل الاختبارات.
- **الاستجابة وتجربة المستخدم وترتيب fallback:** لم تتغير (الـdiff يحصر التغيير في تمرير `metering`).

## 3. جدول تغطية المزوّدين والمحاولات (Image Studio بعد الربط)

| المزوّد/الموديل | المحاولة | قياس النجاح | قياس الفشل | تكلفة فعلية | تقدير |
|---|---|---|---|---|---|
| openrouter-flux | 0 | ✅ images=1 | ✅ no-evidence | ✅ `usage.cost` إن وُجد | ✅ $0.0315/صورة |
| openrouter-seedream | 1 | ✅ | ✅ | إن أعاده المزوّد | ⚠️ مجهول ⇒ unknown |
| pollinations | 2 | ✅ | ✅ | صفر مؤكد يُحترم | ⚠️ مُدعّم ⇒ unknown |
| dall-e-3 | 3 | ✅ | ✅ | إن أعاده المزوّد | إن أُضيف للسجل |
| flux-pro (Replicate) | 4 | ✅ | ✅ | إن أعاده المزوّد | إن أُضيف للسجل |
| stable-diffusion-xl | 5 | ✅ | ✅ | إن أعاده المزوّد | إن أُضيف للسجل |

جميع المسارات المقيّسة سابقًا (Chat/STT/TTS/OCR/Web/image-gen) كما هي — لم يُزاح قياسها.

## 4. إثبات فصل Actual / Estimated / Unknown / No-evidence

**على PostgreSQL فعلي (embedded، 8/8 ناجحة):**
- حدث Actual-only يساهم في `cost_actual` ولا يسريب أبدًا في `cost_known` (A.3-1).
- حدث Estimated-only يترك `cost_actual` صفرًا (A.3-2).
- الفعلان في نفس الحدث: قيمتان مستقلتان (0.0315 ≠ 0.04) تُجمَعان كلٌّ في عمودها (A.3-3).
- Unknown وNo-evidence **عدّادات أحداث** — لا تتحول لمبالغ (A.3-4).
- حدث قديم بلا `cost_status` يُستنتج من وجود `cost_usd_est` (A.3-5).
- الصفر الفعلي المؤكد (`usage.cost=0`) يُحتسب 0 ولا يختفي (A.3-6).
- تكرار حدث زائر (NULL≠NULL) يُجمع شفافًا بلا تصحيح صامت (A.3-7).
- الفشل لا يضيف تكلفة لأي فئة (A.3-8).

**على مستوى الدالة (vitest، 10 اختبارات):** SQL يحوي FILTER صريحًا على `metadata->>'cost_usd_actual' IS NOT NULL`، والمجاميع مستقلة عبر الصفوف، وschema المفقود يرجع `unavailable` دون اختراع أرقام.

## 5. نتائج الاختبارات

| الفحص | الأمر | النتيجة |
|---|---|---|
| الاختبارات المستهدفة | `npx vitest run lib/admin/__tests__/shadow-cost-summary.test.ts app/api/ai/__tests__/full-coverage-credit-wiring.test.ts` | ✅ 23/23 |
| PostgreSQL فعلي | `node scripts/db/test-shadow-cost-actual-embedded.cjs` (بعد `npm i embedded-postgres pg` في مجلد مؤقت خارج المستودع) | ✅ 8/8 |
| TypeScript | `npx tsc --noEmit` | ✅ exit 0 — صفر أخطاء |
| ESLint (الملفات المعدلة) | `npx eslint …` | ✅ 0 أخطاء / 0 تحذيرات |
| المجموعة الكاملة | `npx vitest run` | ✅ **4240 passed / 0 failed** (341 ملفًا؛ كان 4219 + 21 جديدًا) |

## 6. ⚠️ اكتشاف خارج النطاق يتطلب موافقة منفصلة

**P1 — أحداث القياس المظلي في `/api/ai/image-gen` تُسقط على الأغلب في الإنتاج:**
`app/api/ai/image-gen/route.ts:66` يمرر `operationId: guard.refId` حيث `guard.refId = "ai_req:<uuid>"` (ai-credit-guard.ts:316). عمود `operation_id` من نوع **uuid** (db/16-ai-usage-events.sql:32) — قيمة غير-uuid ترجع خطأ 22P02، و`recordAiUsage` fire-safe يبتلعه بصمت (warn فقط). النمط الصحيح المستخدم في TTS/STT/chat هو `operationId: null` + المفتاح النصي في `idempotencyKey`.

- **الأثر:** أحداث قياس الصور من image-gen (المسار الأساسي) قد تكون مفقودة من `ai_usage_events` — فجوة رؤية مالية، لا أثر مالي (القياس لا يمس الأرصدة).
- **الإصلاح المقترح (سطر واحد):** `operationId: null` في image-gen/route.ts — **لم أنفذه**: الملف خارج نطاق A.3 المصرح به. يحتاج تحققًا من جدول الإنتاج (هل وُجدت أحداث image_gen فعليًا؟) + موافقة.
- Image Studio (المربوط اليوم) يستخدم النمط الصحيح من أول يوم: `operationId: null` — مثبت باختبار يفشل لو تغيّر.

## 7. حالات غير قابلة للقياس / مخاطر متبقية

1. **image-gen drop (فوق)** — P1، خارج النطاق.
2. **تكلفة seedream/dall-e/flux-pro/sdxl الفعلية** تعتمد على إرجاع المزوّد `usage.cost` — OpenRouter فقط يرجعها حاليًا؛ البقية تبقى unknown حتى إضافة قراءة التكلفة لمزوّديها (خطة قائمة من Phase A).
3. **dedup الزوار** (NULL≠NULL) كما هو — migration مستقبلية (P2، معروف من A.2).
4. **claimId في STT** يفترض uuid — يبدو صحيحًا (تذاكر DB)، لم يُتحقق منه على الإنتاج ضمن هذه المهمة.

## 8. إقرار الحدود

✅ لا SQL على أي قاعدة فعلية (الـharness على PostgreSQL مؤقت محلي ببيانات اصطناعية حُذفت بعد الاختبار) · ✅ لا Production/Staging · ✅ لا تعديل reserve/settle/refund أو نظام الحجز · ✅ لا تفعيل أسعار أو حصص · ✅ لا Commit/Push/Merge/Deploy · ✅ لم يُلمس `lib/ai/ingest/` ولا أي ملف خارج النطاق · ✅ كل العمل المتزامن والمحفوظ كما هو · ✅ لا أسرار أو بيانات مستخدمين في هذا التقرير.

## 9. القرار

### ✅ Ready للمرحلة التالية — بشرط واحد

تجميع Actual وربط Image Studio مكتملان ومثبتان على PostgreSQL فعلي ومجموعة الاختبارات الكاملة خضراء. **الشرط:** معالجة اكتشاف §6 (إصلاح سطر image-gen + تحقق من الإنتاج) قبل الاعتماد على بيانات قياس الصور في أي قرار تسعير — بيانات Image Studio الجديدة سليمة، أما بيانات image-gen التاريخية فمشكوك في وجودها أصلًا.
