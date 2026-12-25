# Magicly — Shadow Metering Production Release Report

**Date:** 7 Dec 2026 · **Production:** www.magiclly.com (Vercel project `smart-study-assistant`)
**Owner approvals on record:** نشر Production كامل + إصدار موحّد كامل (قياس + حجز TTS/STT/Studio + بوابات P0-2) + Push إلى origin/main.

---

## 1. ما نُشر فعلًا

| البند | القيمة |
|---|---|
| **Production deployment** | `https://smart-study-assistant-ctatbv2ph-…vercel.app` — **● Ready** (Production، بناء 3m) |
| **origin/main** | `7562ac0c` (سابقًا `822a50a9`) |
| **Commit الإصدار المعزول** | `837570d2` على فرع `release/shadow-metering-credit-accounting` — مرجع الإصدار واختباره المعزول |

### ملحوظة جوهرية عن تاريخ الـcommits (شفافية كاملة)
أثناء تجهيز فرع الإصدار، **جلسة متزامنة** (Academic Intelligence/168) وضعت commit `822a50a9` على الفرع المفحوص مشتركًا، فالتقطت ملفات الإصدار الـ51 المُstage-ة مع ملفاتها الـ19، **ثم دفعته إلى origin/main** قبل دفعتك لي. النتيجة:
- كود الإصدار كاملًا وصل main عبر `822a50a9` (نفس المحتوى الذي تحققت منه).
- أنشأت commit تكميليًا `7562ac0c` فوقه: تصحيح `ai-content-services.test.ts` (سجل 8 خدمات) — ملف واحد فقط.
- أعدت commit الجلسة المتزامنة إلى فرعها `feat/community-c1-discovery` (fast-forward) وشغّلت الـcheckout عليه — **صفر تغيير في working tree، عملها محفوظ بالكامل**.
- `837570d2` (فصل نظيف: 51 ملف إصدار فقط) محفوظ كمرجع معزول — لم يُدفع لتجنب إعادة كتابة main.

## 2. ملفات الإصدار (52)

**Core:** `lib/ai/shadow-meter.ts` (سجل أسعار 13 مدخلًا + estimateCostUsd + recordShadowUsage) · `lib/admin/ai-usage.ts` (تقرير Actual/Estimated/Unknown/No-evidence)

**المسارات المربوطة (قياس + حجز معتمد):** `/api/voice/speak` (TTS: ElevenLabs حجز + Groq مجاني بلا حجز) · `/api/lecture-transcription` + `/transcribe` (STT) · `/api/ai/image` (Studio) · `/api/ai/image-gen` · `/api/ai` (بوابة الوسائط P0-2) · `/api/ai/generate` (Chat حجز 1 كريدت) · `/api/unified-ai` (P0-1) · `/api/analyze-file` (OCR) · محاضرات/دروس/مساعد المنصة · `action-runner` (Web Research + بوابات) · `ai/route.ts` · `ai/usage/route.ts`

**Libs:** `ai-credit-guard` (P0-1: interpretReserveResult — `success=false` يمنع المزود) · `credit-pricing` (tts/stt/ocr/studio — PROPOSED) · `rate-limit` (fail-closed) · `service-registry` (+magic_assistant) · `web-research-server` (503 degraded) · `image-generator` · `transcription` · `web-search` · `media/ocr` · `media/types` · `media/image-understanding` · `extract-text`

**اختبارات (13 ملفًا):** 31 اختبار قياس مظلي + عقد الحجز + fail-closed + idempotency + wiring + media gate + billing lifecycle · **harness PostgreSQL فعلي** (`scripts/db/test-shadow-cost-actual-embedded.cjs` — 8/8)

**توثيق:** تقارير Phase A/A.1/A.3 + Final Review + Image Gen Fix + Image Studio Plan

## 3. قاعدة البيانات — لا Migration مطلوبة

- `ai_usage_events` **موجود في Production** بكامل الأعمدة (idempotency + metadata jsonb) — تم التحقق بالاتصال المباشر (قراءة فقط).
- `ai_credit_ledger` موجود (أعمدة: delta/reason/ref_id — الرصيد محسوب لا مخزّن).
- صفر shadow events قبل النشر ⇒ لا أحداث تاريخية تحت إصلاح.
- **لم يُنفَّذ أي SQL تغييري إطلاقًا.**

## 4. التحقق قبل النشر

| الفحص | النتيجة |
|---|---|
| الشجرة الكاملة (main working tree) | ✅ 4247 passed / tsc / ESLint نظيفة |
| **commit الإصدار معزولًا** (worktree مؤقت @ `837570d2`، npm ci نظيف) | ✅ tsc نظيف · **4169 passed** — فشلان timing-only في اختباري lifecycle (5s timeout تحت تحميل بارد) ينجحان 19/19 منفردًا وينجحان في البيئة الكاملة — ليسا عيب إصدار |
| فحص اعتماديات الاستيراد الآلي | ✅ كل الاستيرادات داخل الإصدار أو main |
| العزل | ✅ 19 ملف intelligence + كل العمل غير المرتبط (documents/ingest/eval/scratch) **خارج** commit الإصدار |

## 5. التحقق الحي بعد النشر

| الفحص | النتيجة |
|---|---|
| Deployment | ✅ Ready (Production) |
| `https://www.magiclly.com` | ✅ HTTP 200 |
| `/api/ai/usage` بدون auth | ✅ 401 (الحماية قائمة) |
| Schema الإنتاج | ✅ مطابق (لا حاجة migration) |
| **أحداث shadow حية** | ⚠️ **0 حتى الآن** — لا حركة مرور على مسارات القياس منذ النشر (~45 دقيقة، مساء). القياس fire-and-forget يلتقط الحركة العضوية؛ **لم أحاكِ طلبات مدفوعة** التزامًا بمنع استهلاك أرصدة حقيقية |
| Ledger آخر 60 دقيقة | ✅ لا أحداث (لا خصم happening — لا شواذ) |

### SQL المراقبة (للمالك — قراءة فقط)
```sql
-- وصول الأحداث لكل مسار + فصل الفئات
SELECT feature, provider, status, count(*),
  count(*) FILTER (WHERE metadata->>'cost_status'='estimated') AS estimated,
  count(*) FILTER (WHERE metadata->>'cost_status'='unknown')   AS unknown,
  count(*) FILTER (WHERE metadata->>'cost_status'='no-evidence') AS no_evidence,
  count(*) FILTER (WHERE metadata->>'cost_usd_actual' IS NOT NULL) AS actual_evidence
FROM ai_usage_events WHERE metadata->>'shadow'='true'
GROUP BY 1,2,3 ORDER BY count(*) DESC;
```

## 6. لم يمكن اختباره حيًا (بصراحة)

1. **وصول الأحداث الفعلية** لكل مسار — يحتاج حركة عضوية؛ راقب بـSQL الفوق بعد ساعات. أي غياب أحداث `image_gen` بعد ساعات = أثر لفجوة image-gen التاريخية (مُصلحة في هذا الإصدار).
2. **تفعيل الخصم الجديد** (TTS/STT/Studio/OCR) — لم يُنشأ مستخدم اختبار على الإنتاج (يتطلب service key mutations خارج التفويض). أول عمليات المستخدمين الحقيقية ستكون أول إثبات حي — راقب `ai_credit_ledger` (reason reserve/refund) في أول 24 ساعة.
3. اختبارات lifecycle في التشغيل الكامل البارد — timing flakiness موثق (تنجح منفردة/بالحمل الطبيعي).

## 7. Rollback

- **فوري:** Vercel → Deployments → إعادة تفعيل deployment `smart-study-assistant-826sksz13` (إصدار dc8cf94a السابق، عمره يوم) أو `64nff61z2` (822a50a9) — instant promote، لا DB rollback مطلوب (لا تغيير schema).
- **الكود:** `git push origin dc8cf94a:main --force-with-lease` (يتطلب موافقتك — force على main).
- **البيانات:** القياس لا يغير أرصدة؛ الحجز الجديد يعمل عبر RPC الحالية المختبرة (29/29 المطبقة سابقًا). لا بيانات تحتاج تراجعًا.

## 8. مخاطر متبقية

| المخاطرة | المستوى |
|---|---|
| تفعيل الخصم الجديد دون إثبات حي بعد — راقب أول 24h | P2 (مؤقت) |
| أسعار PROPOSED (tts/stt/ocr/studio) تقديرية — تُعاد المعايرة من بيانات القياس بعد 1-2 أسبوع (قرار المالك) | P2 |
| commit `822a50a9` على main مختلط (intelligence + credits) — التاريخ غير نظيف لكن المحتوى متحقق منه | P3 (توثيقي) |
| dedup الزوار NULL≠NULL — migration لاحقة معروفة | P3 |

## 9. إقرار الحدود

✅ لا SQL تغييري · ✅ لا تعديل أرصدة/اشتراكات/ledger تاريخي · ✅ لا حذف أحداث · ✅ لا تغيير env/مفاتيح مزودين · ✅ العمل المتزامن (intelligence + 64 مدخلًا) محفوظ ومُعاد لفرعه · ✅ Push واحد لـmain (fast-forward، بلا force) بموافقة المالك المسجلة.
