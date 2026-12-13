# Magicly Cost & Dependencies — الوثيقة 7 من 10
## التكلفة والاعتماديات (Read-Only Audit)

---

## 1. الاعتماديات الخارجية — Dependency Map

### AI Providers (كما تُستخدم فعليًا)

| المزود | الحزمة | مواضع الاستخدام | ملاحظات |
|---|---|---|---|
| Groq | `groq-sdk ^1.3.0` | `app/api/demo`, `exam-plan`, `generate-game-questions`, `generate-plan/add-day` — بينما `lib/unified-ai/unified-ai.ts:33` يستدعي Groq بـ **fetch مباشر** | ازدواجية نمط وصول (SDK vs fetch) — سياسات retry/أخطاء غير موحدة |
| OpenAI | `openai ^7.39.0` | `lib/ai/routing.ts` فقط | — |
| Gemini | `@google/genai ^2.12.0` | `lib/ai/gemini.ts`, `streaming.ts` | — |
| `@google/generative-ai ^0.24.1` | قديمة | **لا استخدام في app/lib** (grep صفري) | مرشح حذف |
| Tavily | عبر `TAVILY_API_KEY` | `web-research-server` + كاش (`web_search_cache` مصمم لتقليل الكلفة) | كاش غير مطبق على القاعدة بعد |
| Transcription | ASSEMBLYAI / DEEPGRAM / ELEVENLABS | `lecture-transcription/*`, `recordings` | مكلفة لكل دقيقة صوت |
| Images | REPLICATE / STABILITY / POLLINATIONS + OpenRouter flux | `lib/ai/image-generator.ts:1-16,28-34` | **لا cache ولا تخزين** — كل توليد دفع جديد؛ روابط Pollinations تنتهي |
| OCR | OCR_SPACE (+ `NEXT_PUBLIC_OCR_SPACE_API_KEY` ⚠️ مكشوف) | `lib/ai` | يجب نقله سيرفرًا |

### البنية

| الحزمة | الدور | ملاحظة |
|---|---|---|
| `@supabase/ssr` + `supabase-js` | كل طبقة البيانات | — |
| `mermaid ^12` | الرسوم (8 أنواع) — client-side | لا SVG سيرفري = تكلفة صفر للرسم |
| `recharts`, `framer-motion` | رسوم إحصائية/حركة | أدمن وداشبورد |
| `jspdf`/`html2pdf`/`@react-pdf/renderer`, `pptxgenjs`/`docx`/`xlsx` | بناء ملفات | موحد في `file-generator`/`slides-generator` |
| `pdf-parse`/`unpdf`/`mammoth` | استخراج نص | — |
| `web-push` | إشعارات | crons |
| **`drizzle-orm` + `pg`** | **شذوذ** — راوتات التذاكر فقط في مشروع Supabase | طبقة وصول بيانات ثانية — NEEDS VERIFICATION (قرار أو إزالة) |

## 2. بنية التكلفة الحالية — أين تُصرف النقود فعليًا

### التسعير المركزي (يعمل جزئيًا فقط)
`lib/ai/credit-pricing.ts` — ~30 عملية، «السيرفر هو المرجع الوحيد للسعر؛ العميل لا يرسل cost» (سطر 2). **لكن التطبيق الفعلي متفاوت (اكتشاف Audit F §10):**

| العملية | السعر الموثق | المنفذ فعليًا | الفجوة |
|---|---|---|---|
| بحث عميق (cache-miss) | 2 | 2 (عبر unified-ai) | الكاش غير مطبق على القاعدة — كل استعلام = Tavily مدفوع |
| صورة داخل الشات | 2 (`image-gen-chat`) | **2** — المسار الوحيد الملتزم | ✅ |
| صورة (زر مستقل) | — | **1** (reserve بلا cost ⇒ افتراضي) | تفاوت مع الشات |
| diagram | 2 (`CREDIT_COSTS["diagram"]`) | **1** رغم الثابت الموثق | خلاف المبدأ المعلن |
| صورة الاستوديو | quota فقط | **0 كريدت** (حصة باقة فقط، الكلفة على مفتاح المزود) | — |
| lab-run | 1 | 1 لكن **لا يعمل** (503 + refund) | — |
| KB retrieval + تلميحات | مجاني | مجاني ✅ | — |

### ثغرات التكلفة المكتشفة (مرتبة بالأثر)

1. **الزوار يولّدون صورًا بلا بوابة كريدت** في الشات الموحد (`unified-ai/route.ts:1509-1513` يمرر `credits: undefined` للمجهول؛ `action-runner.ts:186-192` «السلوك القائم بلا بوابة») — الكلفة على مفاتيح المشروع (OpenRouter flux مدفوع). **HIGH — إما منع الأداة للزوار أو حد ضيوف.**
2. **صور بلا cache ولا تخزين**: عقد `visual_assets` (hash → إعادة استخدام) جاهز ومختبر و**غير موصول** — كل طلب لنفس الصورة = دفع مزود جديد + روابط مزود تنتهي. Med–High.
3. **كاش البحث غير مطبق**: جدول `web_search_cache` (161) مصمم لدعم الحد اليومي 20 بحثًا basic وتقليل كلفة Tavily — غير مطبق على القاعدة.
4. **حقن الأدوات كليًا في كل رسالة**: `AGENT_ACTION_INSTRUCTIONS` في كل طلب بمحرك الأدوات (`agentTools=true` دائمًا — `route.ts:1039`) — تكلفة توكنز ثابتة حتى لو لن تستخدم أداة.
5. **مفارقة توجيه unified-ai**: اختيار موديل NVIDIA يمر أولًا عبر Groq ⇒ فشل مضمون + استنزاف محاولة (NEEDS VERIFICATION سلوكيًا).
6. **5 مسارات دردشة حية** = 5 حزم prompts تُصان وتُطور وتُستنزف توكنزًا بشكل مختلف لكل مسار.

## 3. ضوابط التكلفة الموجودة وتعمل

- Rate limits مركزية عبر Upstash Redis (burst + لكل مهمة/موديل/وكيل/زائر) — «الفحص قبل reserve يمنع حرق كريدت عند 429».
- Credits: reserve/refund idempotent على مستوى القاعدة (فهرس جزئي فريد)؛ 6 نقاط refund في lab؛ فشل الطالب بلا refund (سياسة موثقة).
- Model routing اقتصادي: chat سريع 20b أولًا والقوي 120b احتياطي؛ الفهم بموديل رخيص؛ حرارة منخفضة للمهام الحسابية.
- Quotas: `consumeServiceQuota` للاستوديو؛ daily limits للمختبر (20/100)؛ حد 20KB للكود.

## 4. التوصيات الاقتصادية (بالأولوية)

| # | الإجراء | الأثر | الأولوية |
|---|---|---|---|
| 1 | إغلاق بوابة صور الزوار (منع أو حد ضيوف) | إغلاق أكبر تسريب تكلفة مفتوح | **High** |
| 2 | تطبيق migrations 161 (كاش) + ربط `visual_assets` بالتوليد | تقليل كلفة Tavily + الصور المكررة | **High** |
| 3 | توحيد تنفيذ الأسعار مع `CREDIT_COSTS` (diagram=2، توحيد image-gen) | اتساق إيرادات | Medium |
| 4 | حقن تعليمات الأدوات شرطيًا (فقط عند احتمال استخدام) | خفض توكنز كل رسالة | Medium |
| 5 | إصلاح مسار توجيه unified-ai | منع استنزاف محاولات فاشلة | Medium |
| 6 | حذف `@google/generative-ai` القديمة + تنظيف 3 ملفات `.quota_marked` | نظافة الحزمة | Low |
| 7 | حسم drizzle-orm (قرار أو إزالة) | طبقة وصول واحدة | Low |
