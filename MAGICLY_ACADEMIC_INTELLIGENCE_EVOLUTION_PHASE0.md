# MAGICLY — Academic Intelligence Evolution
## Phase 0: Full Production Architecture Audit & Upgrade Blueprint

**التاريخ:** ديسمبر 2025 · **النوع:** تدقيق + خطة فقط — لم يُعدَّل أي كود أو قاعدة بيانات أو نشر.
**المستودع:** `C:/Desktop/smart-study-assistant` · **الإنتاج:** `https://www.magiclly.com`

---

## 0) التحقق من البيئة (Environment Verification)

| البند | القيمة المؤكدة |
|---|---|
| الفرع المحلي | `feat/community-c1-discovery` @ `6e36816c` (إصلاح رفع الملفات) |
| الإنتاج (origin/main) | **`b609c2cf`** — «fix(files): رفع المستندات الكبيرة» — مؤكد أنه يعمل فعليًا (chunk الرفع المباشر يُخدم من www.magiclly.com) |
| working tree | 5 ملفات معدّلة محفوظة (`library-sync.ts`, `workspace-source-context.ts`, 3 ملفات اختبار) + ملفات scratch ووثائق غير متتبعة — **كلها محفوظة ولم تُمس** |
| worktrees | ~85 worktree قائمة — لم يُنشأ أو يُحذف أي منها |
| Supabase Production | `lgaqgkihhmedtdzcgpnc` (مؤكد عبر سلسلة الاتصال) |
| ملف الاختبار المرفق (78 صفحة) | **لم يُعثر عليه محليًا** في code-attachments أو Desktop/Downloads — خطة الاختبار أدناه مبنية على خصائصه الموصوفة (عربي، علامة مائية قطرية، صفحات مزدحمة، أسئلة امتحانات) ويجب توفيره لمرحلة التنفيذ |

**لا يوجد عمل متزامن غير معروف حاليًا** — لكن ملاحظة تشغيلية: أثناء الإصدار السابق بادر طرف متزامن بتغيير الفرع والـ staging؛ أي مرحلة تنفيذ لاحقة يجب أن تعيد فحص `git status` قبل كل commit.

---

## 1) خريطة البنية الحالية (Current Architecture Map)

```
رفع الملف
  workspace: upload-ticket → PUT مباشر → files/complete ─┐
  /api/documents (مسار قديم ≤8MB، خارج الاستخدام الآن)   │
                                                         ▼
الاستخراج                      المعالجة الموحّدة (document-pipeline.ts)
  extract-text.ts                checksum dedupe (sha256)
  ├─ PDF: unpdf نص/صفحة          ├─ documents row (status/partial/unread_pages)
  │   └─ صفحات فارغة → رندرة     ├─ classification (موضوع/لغة/نوع + confidence
  │     @napi-rs/canvas → OCR     │   و needsConfirmation، تصحيح الطالب محمي)
  │     (ocr.space، سقف 6 صفحات) ├─ فهرسة صفحة-بصفحة → knowledge_base
  ├─ DOCX: mammoth→HTML→regex    │   (source_page + chunk_index + RLS مالك)
  ├─ PPTX: XML <a:t>             └─ processing_error صريح عند الفشل الجزئي
  └─ صور: OCR فقط
                                                         │
الاسترجاع المركزي ▼                                      ▼
  retrieval.ts (كلمي مرتّب + دلالي اختياري MAGICLY_EMBEDDINGS)  summarize.ts (هرمي: دفعات 8 صفحات → دمج)
  student-retrieval.ts (adapter في شات المحاضرات)               /api/documents/[id]/summary (كريدتس)
  workspace-source-context (سياق مصطّح بلا صفحات للشات)          DeckPanel (/documents/[id]/slides — عرض AI من الصفحات)

مزوّدو AI (lib/ai/routing.ts + lib/ai/models.ts — MODEL_REGISTRY)
  نص: Groq (gpt-oss-120b/20b) ⟷ NVIDIA (nemotron-3.5-lightning/3-ultra-550b)
  رؤية: OpenRouter (nemotron-3.5-super-vl:free, dots-3-note) — Gemini **مفعّل في السجل لكن مفتاحه باطل**
  صور: OpenRouter flux.2-pro → Pollinations → DALL-E → …
  fallback ثلاثي الطبقات + streaming NDJSON (نص فقط)
  كريدتس: reserve/refund idempotent بـ refId + settle (pending_reconcile)
```

## 2) جرد الميزات الموجودة (Existing Features Inventory)

**موجود ويعمل:**
- فهرسة صفحة-بصفحة مع مرجع أصلي (`source_page`) و`unread_pages` وحالة `partial` — صفحة فاشلة لا تُسقط المستند (إلا استثناء ③ أدناه).
- تصنيف أكاديمي (مجال/لغة/نوع/موضوع) بثقة و`needsConfirmation` + تصحيح الطالب المحمي من إعادة المعالجة.
- استرجاع هجين مركزي مع استشهاد `source_name · source_page`.
- تلخيص هرمي بدفعات (8 صفحات) مع برومبت «لا تخترع».
- Deck AI: عرض تقديمي مولّد من الصفحات مع تحقق اقتباس ضد الاختراع (`DeckPanel.tsx:24-38`).
- شات: streaming حقيقي، مرفقات بصور (vision إلزامي + OCR احتياط)، حدود وكيل/موديل، كريدتس موحّدة.

## 3) القدرات الناقصة وأسبابها الجذرية (Missing Capabilities & Root Causes)

| # | الفجوة | السبب الجذري | الدليل |
|---|---|---|---|
| 1 | **التحقق من تغطية التلخيص ميت** — `complete: true` دائمًا | `extractCoveredPages` تُستدعى ونتيجتها تُرمى (`void covered`) ثم يُحسب التغطية من صفحات الدفعات نفسها | `summarize.ts:122-124,137,145` |
| 2 | **قوائم DOCX تُفقد بصمت** (`<li>` لا يلتقطها regex) + جداول DOCX/PDF تُستوى | `docxHtmlToText` يلتقط `<h1-6>/<p>` فقط | `extract-text.ts:517-522` |
| 3 | **فشل OCR لصفحة (timeout/auth) يُسقط المستند كله** + رمز `OCR_QUOTA_EXCEEDED` غير مطابق أبدًا (استنفاد الكوتة يستمر بالنداء) | re-throw عند رموز محددة لا تطابق الرمز الفعلي المُرمى | `extract-text.ts:694-703` مقابل `:261-265` |
| 4 | **لا معالجة للعلامات المائية ولا كشف للنص المشوّه** (garbled/CID/ترتيب معكوس) — عتبة الاكتشاف الوحيدة 12 حرفًا | لا يوجد أي quality layer | `extract-text.ts:69` |
| 5 | **لا page-level confidence** — ثنائي empty فقط؛ مؤشر الصورة الوحيد قائم على الطول | — | `image-understanding.ts:66-68` |
| 6 | **سقف OCR = 6 صفحات** لمسح ضوئي كامل (tech-debt N-013) | تكلفة/زمن ocr.space لكل صفحة | `extract-text.ts:78-84` |
| 7 | **لا فصول (chapters)** — العنوان يُكتشف لكن حدود الفصل لا تُبنى؛ «الفصل» نفسه مستبعد كضوضاء | التصنيف على مستوى المستند فقط | `classification.ts:129-134` |
| 8 | **لا عارض PDF حقيقي** (لا react-pdf/pdfjs) — نص مستخرج + thumbnail لأول صفحة؛ أقرب عارض حصري لـ Lesson Studio | لم تُثبّت مكتبة عرض client | `package.json`, `UnitSlideExplorer.tsx:170-175` |
| 9 | **لا سؤال عن صفحة محددة في الشات** — لا parsing لـ«صفحة N»، والسياق المحقون مسطّح بلا فواصل صفحات، وردود الشات بلا citations منظمة | سياق المساعد يمر عبر `workspace-source-context` القديم لا عبر المحرك المركزي | `workspace-source-context.ts:121-124`, `chat/route.ts:229-244` |
| 10 | **PPTX مرفوض ضمنيًا في الواجهات** (`accept` لا يضمّن `.pptx` رغم دعم السيرفر) | قوائم accept قديمة | `workspace/page.tsx:~775`, `Aichat.tsx:621` |
| 11 | **لا كاش لمخرجات AI** — كل شرح صفحة = نداء + حجز جديد | `processing_version` غير موجود في الكود النشط | gemini-audit §6 |
| 12 | **Gemini معطّل فعليًا** — مفتاح باطل، مُستبعد من fallback، لكنه حصري لمهام `file_analysis`/`image_analysis`/`image_generation` | قرار تجميد موثّق بانتظار مفتاح صالح (TODO B4.0.3) | `gemini.ts:40-46`, `routing.ts:447-459`, `image-gen/route.ts:16-17` |
| 13 | **ازدواجية حدود الرفع** (مساعد 10MB مقابل مساحة عمل 100MB) وتفاوت جودة حالات الفشل | مساران تاريخيان | `Aichat.tsx:208-217` |

## 4) تدقيق تكامل Gemini (Gemini Integration Audit)

- **في السجل:** `gemini-3.6-flash` (نص+vision+file_analysis+structured_output، سياق 1M) و`gemini-3.1-flash-image` (توليد صور). المحوّل `lib/ai/gemini.ts` يدعم `completeChat`/`analyzeMedia` (inlineData)/`generateImage`.
- **فعليًا معطّل:** المفتاح في البيئة باطل (كان مفتاح NVIDIA في مكانه)، لذلك أُزيل Gemini من سلاسل fallback نهائيًا وكل مهام النصوص انتقلت لـ Groq/NVIDIA. مهام `file_analysis` و`image_analysis` و`image_generation` **تعمل حاليًا بلا مفتاح صالح** وتفشل بنظافة (Vision الفعلي يعمل عبر OpenRouter `nemotron-3.5-super-vl:free`).
- **الخلاصة للخطة:** البنية جاهزة لـ Gemini (registry + adapter + streaming adapter + vision path) — المطلوب أوله **مفتاح صالح**، ثم إعادة إدراجه في سلاسل fallback، ثم استخدامه اختياريًا في المهام متعددة الوسائط فقط. لا تُبنى أي ميزة جديدة بافتراض توافر Gemini قبل التحقق الحي من المفتاح.

## 5) البنية المستهدفة المقترحة (Target Architecture)

### 5-أ) محرك فهم المستندات متعدد المراحل (Quality-First Document Understanding)
يُبنى **داخل** `lib/ai/ingest/` كامتداد لـ `extract-text.ts` و`document-pipeline.ts` — لا نظام موازٍ:

```
extractDocument (موجود)
  → ‏(جديد) pageQualityAssessment: لكل صفحة مؤشرات {chars, arabicRatio, garbageScore,
      cidLikeRatio, watermarkHits, confidence ∈ confirmed|inferred|unreadable}
  → ‏(جديد) pagePlan: لكل صفحة غير confirmed → قرار معالجة:
      [نص يكفي جزئيًا → نص فقط] · [فارغ/مشوّه → رندرة+OCR] · [فارغ بعد OCR → Gemini Vision
      (لو المفتاح صالح) → وإلا تبقى unreadable صريحة]
  → ‏(جديد) watermark filtering: كشف السطر/النمط المتكرر عبر الصفحات (diagonal watermark)
      واستبعاده من النص الدراسي مع الاحتفاظ بالنص الأصلي خامًا
  → ‏(جديد) chapter segmentation: تجميع العناوين المعروفة (DOCX h1-h6 + أنماط
      «الفصل/الباب/الوحدة» + كبر الخط في رندرة) → فصول بنطاقات صفحات
  → document-pipeline (موجود): يخزّن الفصول والـ confidence لكل صفحة
      في classification/أعمدة جديدة (انظر §8) ويظل checksum/dedupe/فهرسة كما هي
  → summarize.ts: إصلاح التحقق (فصل #1) ليصبح complete حقيقيًا
```

قواعد ثابتة: فشل صفحة لا يُسقط المستند (إلغاء re-throw في `extract-text.ts:694-703` + مطابقة رمز الكوتة) · التمييز الصريح بين confirmed/inferred/unreadable في كل مخرجات الاسترجاع والتلخيص · ممنوع تقديم نتيجة فارغة — أفضل فهم مدعوم بالأدلة + حدود الثقة.

### 5-ب) Assistant Document Workspace (الملف المفتوح داخل المساعد)
- عارض PDF client حقيقي (`react-pdf`/pdfjs) داخل المساعد مع thumbnails ونقل صفحات وتحديد نطاق صفحات — الصفحات تُخدم من نفس المصدر المفهرس (لا إعادة رفع: الملف موجود في `study-files`/`documents`).
- تحديد منطقة (region selection) → قص الصورة client-side → تمريرها لمسار الرؤية الموجود (`unifiedAI` vision).
- «اشرح الصفحة N» → `/api/documents/[id]/summary`-style مسار جديد `explain-page` يستهلك `getDocumentUnit` الموجود + للصفحات unreadable يعرض صورة الصفحة للموديل (vision) أو يصرّح بعدم القراءة.
- citations منظمة: كل إجابة شات عن ملف مفتوح ترجع `{page, quote}` مُتحقق منها ضد نص الصفحة (نفس نمط DeckPanel:24-38).
- إصلاحات صغيرة فورية: إضافة `.pptx` لقوائم `accept`، وتوحيد رسائل حدود الرفع.

### 5-ج) Academic Intelligence Center (تطور مركز القيادة الحالي — `workspace/page.tsx`)
Workflow مترابط من فهم الملف إلى الإتقان، مبني على طبقة الفهم الجديدة (الفصول/المفاهيم/confidence):
1. **فهم المحاضرة:** موضوع + فصول بنطاقات صفحات + مفاهيم وتعريفات + صفحات مهمة/غير واضحة — يُحسب مرة واحدة عند/بعد الفهرسة ويُخزّن (كاش عبر checksum، انظر §9).
2. **تحليل العلاقات:** خريطة مفاهيم + تبعيات + تكرار/تعارض مُصرّح به لا يُسوّى بصمت.
3. **تلخيص ذكي:** شامل/فصل/صفحات — يعيد استخدام الملخص الهرمي الموجود + إصلاح التحقق.
4. **امتحان:** استخراج الأسئلة الموجودة أصلًا في الملف (الملف الاختباري يحتوي أسئلة) **مميزة بصريًا** عن المولّدة، مع إجابات ومصادر.
5. **تعلم بصري:** خرائط ذهنية/جداول مقارنة — عبر مسارات diagram/mindmap الموجودة (كريدتسها جاهزة).
6. **تغذية راجعة:** ربط أخطاء الطالب بموضوعات/صفحات واقتراح مراجعة (يحتاج تتبع أداء — مرحلة لاحقة).
كل بطاقة عمل تستهلك المحرك المركزي نفسه (retrieval/getDocumentUnits) — ممنوع منطق قراءة ملفات موازٍ.

## 6) UX Blueprint (رحلة الطالب)

`Upload (خطوات معلنة موجودة) → فهم تدريجي (progress: نص ✓ → OCR للمشكوك → فهم/تصنيف) → لوحة فهم (موضوع/فصول/تغطية X/Y صفحة + شارة «N صفحة تحتاج مراجعة») → فتح في المساعد (viewer + thumbnails + اختيار صفحة/نطاق) → سؤال صفحة/منطقة (إجابة بـ citation صفحة قابل للنقر يفتح الصفحة) → ملخص/فصل/امتحان من مركز القيادة → مراجعة الضعف`.

حالات الفشل: فشل رندرة/OCR لصفحة ⇒ شارة `unreadable` على الصفحة في الـ viewer مع خيار «أرسل صورة أوضح» (تستخدم vision) · فشل المزوّد ⇒ استرجاع كريدتس تلقائي (موجود) + إعادة محاولة بلا إعادة رفع · عدم الثقة ⇒ محتوى `inferred` بخط/شارة مختلفة عن `confirmed`.

## 7) خارطة الطريق المرحلية (Phased Roadmap)

| المرحلة | النطاق | السبب في الترتيب |
|---|---|---|
| **P1 — إصلاحات الفهم الحرجة** (أسبوع 1) | إلغاء إسقاط المستند عند فشل OCR + مطابقة رمز الكوتة · التقاط `<li>` في DOCX · إضافة `.pptx` لـ accept · رفع سقف OCR (6→حسب الحجم مع صف في الكوتة) · **إصلاح التحقق الميت في summarize** | أخطاء فعلية في الإنتاج تفسد فهم أي ملف ضعيف الجودة؛ بدونها أي طبقة أذكى فوقها مبنية على رمل |
| **P2 — طبقة جودة الصفحة + فصول** (أسبوعان) | pageQualityAssessment + watermark filtering + confidence ثلاثي + chapter segmentation + تخزينها (§8) + رفع سقف OCR بذكاء (صفحات المشكوك فقط) | صلب «الفهم قبل التلخيص» — يخدم الملف الاختباري مباشرة |
| **P3 — Gemini حيّ + رؤية الصفحات** (أسبوع) | مفتاح Gemini صالح → إعادة إدراج في fallback → مسار Vision لصفحات unreadable فقط (متطلب cost-first: OCR أولاً ثم vision عند الحاجة) + كاش نتائج الصفحات | بعد P2 نعرف **أي** الصفحات تستحق نداء vision — لا رؤية بلا داعٍ |
| **P4 — عارض PDF + شرح صفحة في المساعد** (أسبوعان) | react-pdf viewer + thumbnails + اختيار صفحة/منطقة + explain-page مع citations مُتحققة + فتح من المكتبة بلا إعادة رفع | يعتمد على P2/P3 ليشرح حتى الصفحات السيئة |
| **P5 — مركز القيادة** (أسبوعان) | لوحة الفهم + الفصول + خريطة المفاهيم + أسئلة مستخرجة/مولّدة مميزة + ملخصات فصل/نطاق + خرائط ذهنية | الواجهة فوق محرك مفهوم — آخر خطوة عمدًا |

## 8) تغييرات قاعدة البيانات/API المطلوبة

- **Migration 169 (مقترح، لا يُنفّذ الآن):** أعمدة على `documents`: `page_quality jsonb` (confidence/quality لكل صفحة) · `chapters jsonb` (نطاقات الفصول) · `concepts jsonb` (فهرس مفاهيمي) — أو جدول `document_chapters` إن احتاج الاسترجاع فهرسة سليمة. أعمدة `knowledge_base` الإضافية غير مطلوبة (الفهم على مستوى المستند).
- API جديدة: `POST /api/documents/[id]/explain-page` (صفحة/نطاق + اختياريًا صورة منطقة) · `GET /api/documents/[id]/understanding` (الفهم المخزّن). تعديل: حقن فواصل صفحات في سياق الشات (`workspace-source-context`) أو تمريره عبر المحرك المركزي.
- الترقية التدريجية: الكود يتدرّج بسلامة قبل/بعد الـ migration (نفس نمط 168: fallback رقيق).

## 9) الكريدتس والأثر التكلفي

- **نظام موحّد حصرًا:** كل ميزة جديدة تمر عبر `guardAiAccessAndReserve` + `refId` ثابت للعملية + `refundAiCreditIfNeeded` عند الفشل + pricing في `CREDIT_COSTS` (يُقترح: `explain_page`=1، `understanding`=2-5 حسب عدد الصفحات، `chapter_summary`=1-2). ممنوع أي wallet/تسعير موازٍ.
- **كشف تكلفة Gemini:** vision يُستدعى **فقط** لصفحات غير confirmed بعد OCR (P3) + كاش النتائج بمفتاح `(checksum, processing_version)` فلا نداء مكرر لنفس الصفحة — يدعم مبدأ «لا نرسل كل صفحة لكل طلب».
- تحذير حالي: `file_analysis`/`image_generation` معطّلة بمفتاح باطل — إصلاح المفتاح شرط لـ P3 وليس اختياريًا.

## 10) المخاطر الأمنية والخصوصية

1. فك re-throw في OCR يجب ألا يتحول لإخفاء أخطاء auth — `OCR_AUTH_FAILED` يبقى فشلًا صريحًا يُبلَّغ عنه.
2. تحديد منطقة صورة → رؤية: التحقق أن الصفحة المرسلة تملكها الجلسة (id المستند ملك الطالب، الصفحة تُرندر server-side من مصدره لا من ملف العميل).
3. citations مُتحققة ضد النص المصدر (نمط DeckPanel) لمنع الاستشهاد المزيف.
4. RLS الحالي (168) سليم — أي migration جديد يراجعه اختبار `migration-168.test.ts`-style قبل التنفيذ.
5. لا أسرار في الكود؛ مفتاح Gemini يُدار كمتغيّر بيئة فقط.

## 11) خطة التقييم والقبول (Evaluation & Acceptance)

على ملف التجارة الإلكترونية (78 صفحة، عربي، علامة مائية) + ملفات مرجعية (نصي نقي، ممسوح، جداول، PPTX):

| الاختبار | معيار القبول القابل للقياس |
|---|---|
| اكتشاف الموضوع | الموضوع = «التجارة الإلكترونية» مع confidence ≥ 0.7 وأدلة من صفحات 2–17 |
| الفصول | فصول بنطاقات صفحات، تغطية ≥ 90% من الصفحات المقروءة، بلا فصول من صفحات unreadable |
| أنواع التجارة | B2B/B2C/C2B/B2A مستخرجة نصيًا من صفحاتها الفعلية (citation صحيح) |
| أسئلة الامتحان | أسئلة الملف مستخرجة ومميزة عن المولّدة، 100% من أسئلة «مستخرج» لها نص مصدر مطابق |
| تلخيص كامل | `complete=true` **بعد إصلاح التحقق**؛ التغطية محسوبة من مخرجات النموذج لا من الدفعات؛ أي صفحة غير مغطاة تُذكر |
| شرح صفحة محددة | «اشرح صفحة 8» يجيب من نص الصفحة 8 فقط + citation؛ الاقتباس موجود فعليًا في نص الصفحة |
| صفحة OCR ضعيفة | الحالة `unreadable/inferred` صريحة، لا نص مخترع (تحقق آلي: كل جملة «inferred» لها دليل في صورة/نص مجاور) |
| علامة مائية | نص العلامة لا يظهر في الملخص/التصنيف/الأسئلة (تطابق نمطي آلي) |
| فشل جزئي | قطع ocr.space بعد صفحة 3 لا يُسقط الرفع؛ المستند partial مع 75 صفحة مقروءة |
| كفاءة | ملف 78 صفحة: ≤ 6 نداءات vision (للمشكوك فقط)، ملخص مُعاد استخدام الكاش بلا نداءات |

## 12) الملفات المتوقعة التغيير لكل مرحلة

- **P1:** `lib/extract-text.ts` · `lib/ai/ingest/summarize.ts` · `lib/files/limits.ts` (لا) · `app/dashboard/workspace/page.tsx` (accept) · `Aichat.tsx` (accept) + اختباراتها.
- **P2:** `lib/ai/ingest/` (جديد: page-quality.ts, chapters.ts) · `document-pipeline.ts` · `classification.ts` · migration 169 · `retrieval.ts` (قراءة الفصول).
- **P3:** `lib/ai/gemini.ts` (تفعيل) · `routing.ts` (fallback) · `unified-ai.ts` (vision للصفحات) · كاش جديد `lib/ai/ingest/page-cache.ts`.
- **P4:** `package.json` (react-pdf) · مكوّن viewer جديد · `app/api/documents/[id]/explain-page/route.ts` · `Aichat.tsx` · `workspace-source-context.ts`.
- **P5:** `workspace/page.tsx` (لوحة الفهم) · `DeckPanel`-style مكوّنات · مسارات understanding/exam.

## 13) التبعيات ومخاطر النشر

- **تبعيات خارجية:** مفتاح Gemini صالح (شرط P3) · كوتة ocr.space للتوسيع (P1/P2) · react-pdf/pdfjs (P4) · ملف الاختبار المرفق لم يُعثر عليه محليًا — يجب توفيره قبل قبول P2.
- **مخاطر:** عمل متزامن في نفس الـ checkout (حدث فعليًا — إعادة فحص status إلزامية قبل كل commit) · استخراج صفحة PDF كصورة للـ vision يستهلك ذاكرة الدالة (maxDuration/ذاكرة موجودة في complete) · migration 169 تجريبي لا يُنفّذ دون موافقة المالك · تكلفة vision تُضبط بالكاش والصفحات المشكوك فقط.
- **لا كسر للموجود:** كل شيء امتداد داخل `lib/ai/ingest/` والمسارات الحالية — لا نظام موازٍ، لا تكرار للـ pipeline أو الكريدتس.

---
**خلاصة تنفيذية:** الأساس الصلب موجود (فهرسة صفحة-بصفحة، استرجاع مركزي بلا citation ميت، تلخيص هرمي، كريدتس موحّدة، vision path). ما يفصلنا عن «مدرس ذكي يفهم ملفًا سيئ الجودة» هو 3 إصلاحات أخطاء فعلية + طبقة جودة/فصول + مفتاح Gemini + عارض صفحات — بهذا الترتيب.
