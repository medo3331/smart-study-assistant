# Magicly — Phase A: Shadow Metering Implementation Report

**Version:** 1.0 · **Date:** 5 Dec 2026 · **Status:** Implemented locally (shadow only) — awaiting owner review
**Authorization:** قرار المالك — المرحلة A فقط، Shadow Metering حصرًا، تنفيذ محلي في المستودع الأساسي
**Boundary:** لا SQL على أي قاعدة، لا تفعيل أسعار، لا تغيير حصص أو اشتراكات، لا Commit/Push/Deploy.

---

## 1. ملخص تنفيذي

نُفِّذت المرحلة A كاملة كنظام **قياس مظلي**: كل محاولة مزوّد مدفوع (أساسية أو fallback) تُسجَّل في `ai_usage_events` مع لقطة تكلفة (`pricing_version` + `cost_usd_est` + أساس السعر) — **دون أي خصم أو حجز أو استرداد أو تغيير رصيد**. الأسعار المقترحة تظل غير مفعّلة؛ القياس يوفر البيانات الفعلية المطلوبة لاعتمادها لاحقًا.

**النتائج:** TypeScript ✅ 0 أخطاء · ESLint ✅ 0 أخطاء · الاختبارات ✅ 4155 ناجح (منها 21 اختبارًا جديدًا للقياس المظلي) — لا اختبارات فُقدت.

---

## 2. الملفات

### جديد (2)
| الملف | الدور |
|---|---|
| `lib/ai/shadow-meter.ts` | السجل الموحد للمزودين (سعر + مصدر + تاريخ سريان) + `estimateCostUsd` + `recordShadowUsage` |
| `lib/ai/__tests__/shadow-meter.test.ts` | 21 اختبارًا (قبل/بعد، سلامة، تعقيم، idempotency) |

### معدّل (14)
| الملف | التغيير |
|---|---|
| `lib/ai/transcription.ts` | قياس STT: حدث لكل محاولة مزوّد (ElevenLabs→Groq→AssemblyAI→Deepgram) بوحدة `audio_seconds` الفعلية من المدة المرجعة |
| `app/api/lecture-transcription/transcribe/route.ts` | تمرير سياق القياس (هوية الطلب = التذكرة `stt:{claimId}`) |
| `app/api/lecture-transcription/route.ts` | قياس مسار الزوار (UUID لكل طلب، userId = null) |
| `app/api/voice/speak/route.ts` | قياس TTS: ElevenLabs (حروف فعالية) + fallback Groq Orpheus (مُدعّم ⇒ تكلفة null)؛ **كاش hit = لا حدث** (لا نداء مزوّد) |
| `lib/ai/image-generator.ts` | قياس سلسلة الصور: flux→seedream→pollinations→dall-e→flux-pro→sdxl، صورة لكل محاولة ناجحة |
| `app/api/ai/image-gen/route.ts` | تمرير سياق القياس (مفتاح الحجز نفسه = هوية الطلب) |
| `lib/ai/media/ocr.ts` | قياس OCR: صفحة لكل نداء ocr.space (engine 1/3) |
| `lib/ai/media/image-understanding.ts` + `types.ts` | تمرير `metering` اختياري عبر `options` |
| `lib/extract-text.ts` | قياس OCR في pipeline المستندات: كل صفحة PDF = مفتاح مستقل (`:p{N}`) |
| `app/api/analyze-file/route.ts` | تمرير سياق القياس (مفتاح الحجز) |
| `lib/ai/web-search.ts` | قياس Tavily: basic=1 / advanced=2 كريدت (سعر موثّق $0.008) |
| `lib/agent/action-runner.ts` | تمرير سياق الأدوات (هوية المستخدم) لنداء البحث |
| `lib/admin/ai-usage.ts` | Observability: `fetchShadowCostSummary` — تجميع تكلفة الظل بالميزة/المزوّد، المجهول بعدّاد منفصل (**لا يُحسب صفرًا**) |

**Chat:** كان مقاسًا مسبقًا (tokens في `ai_usage_events` عبر `routing.ts` مع fallback tracking موجود) — لم يُلمس؛ تكلفته تُحتسب offline من التوكنات بالسجل.

---

## 3. قرارات التصميم

1. **لا ledger موازٍ ولا تعديل على الموجود**: الكتابة عبر `recordAiUsage` الموجود (idempotent على `(user_id, idempotency_key, attempt_no)`، معقّم، fire-and-forget). الاختبار يثبت **صفر استدعاءات RPC** — لا reserve/settle/refund.
2. **السعر المجهول ≠ صفر**: `estimateCostUsd` يرجّع `null` + `rate_basis` (`unknown` / `subsidized-free-tier`). المُدعّم يُفرَّق عن المجهول في التقارير.
3. **Fallback tracking من الكود**: كل محاولة فعلية = حدث بنفس مفتاح الطلب و`attemptNo` متزايد (0=أساسي). المحاولات المُتخطّاة (لا مفتاح/كاش/كولداون) = لا حدث — القياس يقيس النداءات الفعلية فقط.
4. **Cost Snapshot**: كل حدث يحمل `pricing_version = "shadow-2026-12-05"` — تغيير الأسعار لاحقًا لا يفسد تفسير التكلفة التاريخية.
5. **هوية الطلب**: تأتي من حده الطلب (تذكرة/حجز/UUID) — الوحدة نفسها لا تولّد هوية (نفس عقد usage-accounting).
6. **فشل القياس لا يعطل الخدمة**: DB غير متاح/insert فاشل/عميل يرمي ⇒ يُتجاهل بهدوء (مثبت باختبارات مخصصة).

## 4. سجل الأسعار (مقترح — غير مفعّل للخصم)

| الخدمة | المزوّد/الموديل | السعر | الأساس |
|---|---|---|---|
| STT | AssemblyAI | $0.15/h | مؤكد |
| STT | Groq whisper-turbo | null | مُدعّم |
| STT | ElevenLabs scribe_v2 / Deepgram nova-2 | null | مجهول |
| TTS | ElevenLabs Multilingual v2/v3 | $0.08–0.10/1k (الحد الأدنى) | نطاق رسمي |
| TTS | ElevenLabs Flash/Turbo | $0.04/1k | مؤكد |
| TTS | Groq Orpheus | null | مُدعّم |
| صور | OpenRouter flux (المستدعى فعليًا) | $0.0315/صورة 1MP | مؤكد |
| صور | seedream | null | مجهول |
| OCR | ocr.space | null | مجهول (plan-only) |
| بحث | Tavily | $0.008/credit | مؤكد |

## 5. التحقق (قبل/بعد)

| الشرط | الدليل |
|---|---|
| لا خصم/حجز/refund إضافي | اختبار: صفر RPC؛ القياس لا يستورد أي وحدة محاسبة |
| عدم تكرار القياس | upsert + onConflict (اختبار 3 إرسالات = 3 upserts idempotent) |
| fallback لا يُفلت | حدثان مستقلان لنفس المفتاح (اختبار) |
| دقة الوحدات والتكلفة | 1000 حرف = $0.08؛ 90 ثانية = $0.00375 (اختبارات) |
| فشل القياس لا يعطل | 4 اختبارات درع (DB down/insert error/client throw/مفتاح فاضي) |
| لا محتوى حساس | اختبار تعقيم: transcript/نصوص تُحذف من metadata |
| 4155 اختبارًا كاملًا ناجحًا | Vitest (32.8s) |
| TypeScript 0 / ESLint 0 | tsc --noEmit + eslint على الملفات الـ16 المعدّلة |

## 6. لم يُتحقق منه + فجوات معلومة

- **القياس على بيانات حية**: يتطلب نشرًا — ممنوع في هذه المرحلة. الحاجة: Deploy ثم مراجعة `fetchShadowCostSummary` بعد ~أسبوع استخدام.
- **Image Studio `/api/ai/image`**: خارج هذه الدفعة عمدًا — له خطة ربط مستقلة (`MAGICLY_IMAGE_STUDIO_ACCOUNTING_PLAN.md`) تدمجه بالـLedger والقياس معًا.
- **Chat cost snapshot**: يُحتسب من التوكنات المخزّنة (بدون cost في metadata) — مقبول في الظل؛ يمكن إضافته لاحقًا في routing.ts.
- **OCR.plan PDF**: صفحات PDF المُحوَّرة محليًا (unpdf) مجانية ولا تُقاس — القياس لنداءات ocr.space فقط (متعمّد: المحلي مجاني فعليًا).
- **وحدات STT للتقدير**: عند فشل المزوّد لا توجد مدة — يُسجَّل 0 (تكلفة 0 فعلية).

## 7. الموافقة المطلوبة التالية

1. **نشر** هذا الكود (Deploy) ليبدأ القياس الفعلي على Production — يتطلب موافقة نشر منفصلة.
2. بعد جمع بيانات 1–2 أسبوع: مراجعة `fetchShadowCostSummary` ثم **اعتماد الأسعار النهائية والحصص** (المرحلة C/E من الخطة).
3. ربط Image Studio بالقياس والمحاسبة (خطة قائمة بانتظار المراجعة).

**لا Commit ولا Push ولا Deploy ولا SQL تم في هذه المهمة.** جميع التغييرات محلية في الـworktree الأساسي، والتغييرات المتزامنة الأخرى (88 مدخلًا في git status) لم تُلمس.
