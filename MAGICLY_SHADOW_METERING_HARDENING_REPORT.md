# Magicly — Phase A.1: Shadow Metering Hardening Report

**Version:** 1.0 · **Date:** 5 Dec 2026 · **Status:** Hardened locally — awaiting owner review before deploy request
**Scope:** تدقيق ملفات Phase A الـ16 ومعالجة فجوات دقة القياس المالي — بدون أي تأثير مالي أو قاعدة بيانات.

---

## 1. حالة المستودع (قبل وبعد)

| | قبل | بعد |
|---|---|---|
| Branch / HEAD | `feat/community-c1-discovery` / `dc8cf94a` | نفس الشيء — لم يتغير |
| git status | 109 مدخلًا (تغييرات متزامنة من جلسات أخرى) | نفس التغييرات محفوظة + تعديلاتي فقط |
| Worktrees | 84 | 84 — لم تُلمس |

## 2. الملفات المعدّلة في هذا التصلّب (بالضبط)

| الملف | التغيير |
|---|---|
| `lib/ai/shadow-meter.ts` | تصنيف ثلاثي جديد: `units_status` (measured/unmeasured/failed) + `cost_status` (estimated/unknown/no-evidence) في `CostEstimate` وفي metadata كل حدث |
| `app/api/voice/speak/route.ts` | فشل ElevenLabs: `units` صفر (بدل الحروف) + `attempted_chars` كدليل تشخيصي منفصل |
| `lib/ai/image-generator.ts` | التكلفة الفعلية من المزوّد (`usage.cost` من OpenRouter) تُسجَّل كـ`cost_usd_actual` منفصلة عن التقدير |
| `lib/admin/ai-usage.ts` | `fetchShadowCostSummary`: تفكيك إلى costEstimated / costUnknown / costNoEvidence، والجمع للـestimated فقط |
| `lib/ai/__tests__/shadow-meter-wiring.test.ts` | **جديد** — 10 اختبارات سيناريوهات بشبكة مزيفة |

## 3. الفجوات المكتشفة وإصلاحها

| # | الفجوة | الإصلاح | الدليل |
|---|---|---|---|
| F1 | **فشل المزوّد كان يُسجَّل بوحدات العمل** (TTS failure بـ`units=text.length`) ⇒ التقدير كان سيحسب تكلفة لمزوّد لم يعالج شيئًا | الفشل دائمًا `units=0` + `cost_status=no-evidence`؛ الحروف المُحاولة في `attempted_chars` للتشخيص | اختبار wiring: failed provider ⇒ `cost_usd_est` غائب، `units_status=failed` |
| F2 | **غياب المدة يظهر كصفر**: STT ناجح بلا duration من المزوّد كان يُسجَّل units=0 بلا تمييز عن "تكلفة صفر مؤكدة" | `units_status=unmeasured` + `cost_status=unknown` — الغياب ليس دليلًا على صفر | اختبار: completed units=0 ⇒ unmeasured/unknown |
| F3 | **actual مختلط بـestimated**: OpenRouter يرجّع `usage.cost` الفعلية وكانت تُهمل | `cost_usd_actual` منفصلة عن `cost_usd_est` في الحدث الناجح | اختبار: estimated 0.0315 + actual منفصلان |
| F4 | **تقارير التكلفة كانت تجمع كل cost_usd_est بما فيها فئات مختلفة** | التقسيم الثلاثي في `fetchShadowCostSummary` مع توافق خلفي للأحداث الأقدم (استنتاج من وجود cost_usd_est) | SQL FILTER بالتصنيف |
| F5 | تدقيق محاولات الفشل في المسارات: تأكيد أن **كل** محاولة فعلية (ناجحة/فاشلة) تُسجَّل — flux وseedream وpollinations في السلسلة الواحدة | مثبت بدل الإصلاح: 3 أحداث لأول طلب (خطأ، خطأ، نجاح) | اختبار wiring |

## 4. حالات الاستخدام التي لا يمكن قياس تكلفتها بدقة (موثّقة، ليست صفرًا)

1. **الطبقة المجانية المُدعّمة** (Groq whisper/Orpheus، Pollinations): تكلفة `unknown` مع `rate_basis=subsidized-free-tier` — لا نملك فاتورة مزوّد تثبت الصفر.
2. **OCR.space**: سعر الصفحة مجهول (plan-only pricing) — يبقى `unknown` حتى تُفحص فاتورة الحساب.
3. **المحاولات الفاشلة**: مزوّد قد يفوتر جزئيًا حسب سياسته (نادرًا) — نسجّل `no-evidence` ونثبت من الفواتير لاحقًا.
4. **الزوار (user_id = null)**: في Postgres `NULL != NULL` فلا ضمان dedup كامل لإعادة إدراج السيرفر — مبالغة قصوى = صفوف مكررة لنفس المحاولة (تحت-عد لا مضاعفة تكلفة).
5. **إعادة تفريغ نفس التذكرة بعد موت الدالة** (lease 12 دقيقة): نفس `idempotencyKey` ⇒ المحاولة الثانية تُكتم بهدوء — تحت-قياس مقصود لضمان عدم المضاعفة؛ يظهر عند مراجعة age الأحداث.
6. **كاش TTS hit**: لا نداء مزوّد ⇒ لا حدث (صحيح ماليًا) — لا يمكن تمييزه في التقارير عن "لا استخدام".

## 5. نتائج الاختبارات

| الأمر | النتيجة |
|---|---|
| `npx vitest run lib/ai/__tests__/shadow-meter-wiring.test.ts lib/ai/__tests__/shadow-meter.test.ts lib/ai/__tests__/usage-accounting.test.ts lib/ai/__tests__/routing-usage.test.ts` | **100/100 ✅** |
| `npx vitest run` (كاملة) | **4215 passed / 0 failed** (339 ملفًا) ✅ |
| `npx tsc --noEmit` | **0 أخطاء في ملفات هذه المهمة** ⚠️ (انظر ملاحظة أدناه) |
| `npx eslint` (الـ17 ملفًا) | **0 أخطاء / 0 تحذيرات** ✅ |

**ملاحظة TypeScript:** توجد أخطاء tsc في `lib/ai/ingest/` — **مجلد غير متتبَّع من جلسة متزامنة أخرى، لم ألمسه** (خارج النطاق الإلزامي "لا تمس تعديلات قائمة"). صفر أخطاء خارج ذلك المجلد.

### تغطية السيناريوهات المطلوبة
- ✅ فشل مزوّد مدفوع ثم fallback ناجح (OpenRouter 500 → Pollinations نجاح: 3 أحداث بأرقام محاولات صحيحة)
- ✅ فشل جميع المزوّدين (شبكة ساقطة: 3 أحداث فشل، بلا أي تكلفة، والاستثناء يصل كما كان)
- ✅ تكرار الطلب نفسه (نفس الهوية ⇒ dedup على مستوى القاعدة — لا مضاعفة)
- ✅ محاولات متزامنة مستقلة (4 طلبات متوازية، مفاتيح مستقلة، كلها مقاسة)
- ✅ guest requests (سلسلة fallback كاملة بـuser_id=null)
- ✅ unknown provider pricing (مزوّد غير مسجّل: measured + unknown)
- ✅ missing duration (unmeasured + unknown — ليس صفرًا)
- ✅ database failure (upsert يرمي أثناء توليد الصور ⇒ التوليد ينجح)
- ✅ cache hit: بلا نداء مزوّد ⇒ بلا حدث (بتصميم wiring — لا recordShadowUsage يُستدعى في فرع الكاش؛ موثّق لأن اختبار route كامل يتطلب محاكاة auth كاملة)
- ✅ عدم حدوث reserve/settle/refund: `afterEach` يفحص **صفر RPC + جدول ai_usage_events فقط** في كل اختبار

## 6. إقرار الحدود

**لم يُنفَّذ أي SQL أو تغيير قاعدة بيانات أو Deploy أو Commit أو Push.** لا تغيير في الأسعار أو Credits أو الاشتراكات أو الحصص. لا تغيير في الـLedger أو reserve/settle/refund — القياس لا يستورد أي وحدة محاسبة (مثبت باختبار: جدول واحد فقط، صفر RPC).

## 7. المخاطر المتبقية قبل النشر

| # | المخاطرة | الخطورة | المعالجة |
|---|---|---|---|
| R1 | أخطاء tsc في `lib/ai/ingest/` (جلسة متزامنة) قد تكسر البناء عند Deploy | متوسطة | يجب حسمها قبل أي نشر — ليست من نطاقي |
| R2 | تحت-قياس إعادة تفريغ التذكرة بعد موت الدالة | منخفضة | موثّق §4.5؛ مقبول ماليًا (لا مضاعفة) |
| R3 | أحداث الزوار بلا ضمان dedup كامل | منخفضة | تحليل التكلفة لا يعتمد على العد الدقيق للزوار |
| R4 | أسعار السجل ثابتة لنسخة `shadow-2026-12-05` — تحديثها يتطلب نسخة جديدة | منخفضة | كل حدث يحمل نسخته؛ التحديث جزء من المرحلة C |
| R5 | Image Studio `/api/ai/image` ما زال خارج القياس | متوسطة | خطة الربط المستقلة بانتظار المراجعة |

**معيار الإكمال محقق:** لا محاولات مدفوعة فعلية غير مرصودة في المسارات المغطاة، والتكاليف المجهولة لا تظهر صفرًا (تصنيف صريح في كل حدث وتقرير)، وتكرار الطلب لا يضاعف التكلفة المسجلة (dedup على مستوى القاعدة + هوية طلب واحدة).
