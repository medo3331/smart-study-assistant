# MAGICLY — Provider Cost Inventory (Audit)

**التاريخ:** 2026-12-06 — تدقيق قراءة فقط (لا تعديل كود ولا أسعار).
**مصدر كل بند:** الكود (`lib/ai/*`، `app/api/*`) + الاستعلامات المجمعة على `ai_usage_events` و`ai_credit_ledger` (قراءة فقط) + قوائم الأسعار المنشورة للمزودين.

> ⚠️ **قاعدة الأدلة:** لا توجد أي تكلفة مزود مُقاسة من فواتير داخل المشروع — `PROVIDER_COST_RATES` في `lib/ai/pricing-config.ts:48` كل قيمها `null` بنص التعليق "MUST be populated from actual provider billing before pricing". كل الأسعار هنا **قوائم منشورة** بمستوى ثقة معلَم، وليست تكاليف فعلية.

**سعر الصرف المرجعي:** 1 USD = **50 EGP** (باراميتر قابل للتغيير — غير مثبت في أي كود، هذا المستند تحليلي فقط).

---

## 1. الوضع الحالي: كل الـAI يعمل على طبقات مجانية

`lib/ai/models.ts` (MODEL_REGISTRY): **كل الموديلات المسجلة `freeEndpoint: true`** — Groq (طبقة مجانية)، OpenRouter `:free`، Gemini free tier، NVIDIA NIM credits مجانية. **فاتورة API الفعلية اليوم ≈ صفر دولار** — لكنها غير مضمونة تعاقديًا على النطاق (rate limits وتمديدات مجانية قابلة للسحب). النموذج الاقتصادي إذًا يُبنى على **أسعار الطبقة المدفوعة المنشورة** كحد أقصى واقعي.

## 2. جدول الجرد الكامل

| الخدمة | Provider الأساسي | Model | مسار التنفيذ | Fallback | مجاني اليوم؟ | أسعار منشورة (1M tokens/وحدة) | الثقة |
|---|---|---|---|---|---|---|---|
| Chat/Teaching/Reasoning | **Groq** | `openai/gpt-oss-120b` (advanced)، `openai/gpt-oss-20b` (fast) | `lib/ai/groq.ts` → aiRouter | OpenRouter `nemotron:free`، Gemini، NVIDIA (`lib/ai/router.ts`) | ✅ free tier | 120b: $0.15/$0.75 — 20b: $0.10/$0.50 | منشور — **NEEDS VERIFY** لوحة Groq |
| Quiz/Structured | Groq | `qwen/qwen3.8-27b` | groq.ts | نفس السلسلة | ✅ | غير منشورة لدينا — استُخدم سعر 20b كـproxy | LOW |
| Vision (chat بالصور) | Groq | `llama-3.2-11b-vision-preview` | groq.ts | OpenRouter `nemotron-3.5-super-vl:free` | ✅ | — | NEEDS VERIFY |
| Analysis | Gemini | `gemini-3.6-flash` | `lib/ai/gemini.ts` | بعد Groq في الراوتر | ✅ free tier | غير منشورة لدينا | NEEDS VERIFY |
| Image Generation | **OpenRouter** | `black-forest-labs/flux.2-pro` (افتراضي)، `bytedance-seed/seedream-4.5` | `lib/ai/image-generator.ts` + `openrouter-image.ts` | pollinations (مجاني)، SDXL، Gemini image (`gemini-3.1-flash-image`) | ✅ (free tiers) | flux.2-pro ≈ $0.04/صورة — seedream ≈ $0.03 | NEEDS VERIFY |
| Image (Studio) | نفس السلسلة + pollinations | حسب اختيار المستخدم | `/api/ai/image` | — | ✅ | نفس الأعلى | NEEDS VERIFY |
| STT (محاضرات/تسجيلات) | **ElevenLabs أصلًا** ثم **Groq** | `scribe_v2` / `whisper-large-v3-turbo` | `lib/ai/transcription.ts:208-226` (ترتيب: elevenlabs→groq→assemblyai→deepgram) | AssemblyAI، Deepgram `nova-2` | ✅ free tiers | whisper-turbo: **$0.04/ساعة** (منشور) — scribe_v2 ≈ $0.40/ساعة | scribe: NEEDS VERIFY |
| TTS (قراءة صوتية) | **ElevenLabs أصلًا** ثم **Groq** | eleven_multilingual / playai-tts | `app/api/voice/speak/route.ts` (ElevenLabs إن وُجد المفتاح، وإلا Groq؛ الـcache hit بلا محاسبة) | Groq | ✅ (free tiers) | ElevenLabs ≈ **$0.22/1k حرف** (Creator $22/100k) — Groq playai-tts مجاني حاليًا | NEEDS VERIFY |
| OCR | **ocr.space** | `OCREngine=2`, `language=ara` | `lib/extract-text.ts:198-215` — نداء لكل صفحة، timeout 25s، **سقف 6 صفحات PDF** | unpdf text-layer (مجاني محليًا) قبل OCR | ✅ free tier | Free 25k/شهر؛ PRO ≈ $30/شهر | NEEDS VERIFY |
| PDF/DOCX/PPTX extraction | **unpdf/pdfjs محلي** | — | `lib/extract-text.ts` | — | ✅ **مجاني بالكامل** (حزمة محلية) | $0 | مؤكد من الكود |
| Web Search | **Tavily** | basic/advanced | `lib/ai/web-search.ts` + `lib/agent/actions.ts` | — | ✅ free tier (1k/شهر تقديري) | PAYG ≈ $8/1k بحث أساسي | NEEDS VERIFY |
| Embeddings/Rerank | NVIDIA NIM | `nemotron-3.5-embed-1b` | `lib/ai/nvidia.ts:110` | — | ✅ مجاني | مُعرَّفة بالكود لكن **لا يوجد مستدعي فعلي** (`grep .embed(` ⇒ لا نداءات إنتاج) | مؤكد: غير مستخدم |
| Email (غير AI) | Resend | — | — | — | مجاني محدود | — | خارج النطاق |
| File Processing (slides/word/excel) | Groq LLM + مكتبات محلية | gpt-oss | `slides-generator.tsx` إلخ | — | ✅ | كتكلفة نص | محسوبة ضمن النص |

## 3. القياس الفعلي الموجود (B) — من `ai_usage_events` (قراءة فقط)

**موجود فعليًا ويُعتبر تكلفة قابلة للقياس:**
- **النص:** `prompt_tokens`/`completion_tokens`/`latency_ms`/`provider`/`model`/`attempt_no` لكل حدث — تغطية 1372/1646 حدثًا (83%). إجمالي مقاس: **2.31M token داخلي + 1.22M خارجي** على Groq منذ 2026-10-01، لـ119 مستخدمًا (85 نشط في آخر 30 يومًا).
- متوسطات حقيقية لكل عملية (أساس نموذج التكلفة): chat = 1621د/554خ، exam_review = 1413د/1466خ، curriculum = 756د/1221خ، quiz = 120د/139خ، slides = 802د/2347خ.
- إعادة المحاولة: attempt_no=1 في 106 أحداث، =2 في 44 (معدل retry ≈ 9%).
- فشل: 274/1646 (17%) — `failed_no_response` 245.

**غير موجود — يحتاج قياسًا منفصلًا (لا يعتبر تكلفة فعلية):**
- **TTS/STT/OCR/الصور/بحث الويب لا تسجل أي `ai_usage_events`** (grep مؤكد) — عدد الأحرف والدقائق والصفحات والصور **غير مقاس إطلاقًا**؛ الـunits المرصودة تخص النص فقط.
- تكلفة دولارية: لا يوجد أي حقل تكلفة في القاعدة؛ `CREDIT_CONVERSION` كل معاملاته `null`.
- الـLedger (`ai_credit_ledger`) يقيس الكريدت فقط: 730 حجزًا (−750)، 81 استرجاعًا (+99)، 123 منحًا شهريًا (+34,000)، 94 admin_grant، 561 owner_usage.

## 4. تحقيق OCR (C) — الفصل مؤكد من الكود

| المرحلة | التنفيذ | التكلفة |
|---|---|---|
| **PDF نصي** (text layer) | `unpdf`/pdfjs محلي (`renderPageAsImage` + `extractText`) | **$0** — مجاني بالكامل |
| **OCR للصور وPDF المصور** | ocr.space لكل صفحة (`OCREngine 1→3` retry داخلي)، سقف **6 صفحات/PDF** (MAX_OCR_PDF_PAGES، `lib/extract-text.ts:78`)، timeout 25s/صفحة؛ الباقي يُعلَم `empty: true` بصراحة للطالب | ocr.space free tier الآن؛ PRO ≈ $30/شهر عند التوسع |
| **AI document understanding** | Vision عبر Groq `llama-3.2-11b-vision` أو OpenRouter VL — عند تحليل محتوى الصفحات كصور | كتكلفة tokens نصية |
| **تلخيص/تحليل بعد الاستخراج** | Groq gpt-oss (نص) — نفس مسار chat | كتكلفة tokens نصية |

**ملاحظة تقنية مسجلة في الكود:** `docs/TECH_DEBT.md N-013` — الحل الدائم المقصود: OCR محلي بـtesseract.js (تكلفة $0، حاليًا مؤجل لأداء Vercel).

## 5. النواقص المطلوب قياسها قبل اعتماد أي تسعير نهائي

1. **فواتير فعلية** من لوحات Groq/ElevenLabs/ocr.space/Tavily/OpenRouter — الشرط الوحيد لرفع الثقة إلى مؤكدة.
2. **تسجيل usage events لـTTS (حروف)، STT (دقائق)، OCR (صفحات)، الصور (عدد)، بحث الويب (طلبات)** — حاليًا غير موجودة إطلاقًا.
3. تعبئة `PROVIDER_COST_RATES` و`CREDIT_CONVERSION` من الفواتير (مصممة لهذا الغرض ومهملة).
4. قياس حجم الردود الصوتية الفعلي (حروف) بدل افتراض 600 حرف/عملية.
