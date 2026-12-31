# تقييم معماري نظام السبورة (الـ Whiteboard)

ملف واحد يجمّع: البيئة الحالية، النظام المبني حالياً، نقاط القوة، نقاط الضعف، والاقتراحات والتطوير.

> آخر تحديث: بعد تطبيق إصلاحات الجلسة السابقة (كشف حد التوليد عن الكاش، وdefault موديل Groq العربي في `lib/voice/synthesize.ts`، وربط فشل تشغيل ملف صوت السبورة بصوت المتصفح بدل صمت).

---

## ١. البيئة الحالية (الهيكل)

### مجلدات المصدر
| المجلد | الملفات الرئيسية | الوظيفة |
|---|---|---|
| `components/lesson/whiteboard/` | `Whiteboard.tsx` (~90KB), `WhiteboardSection.tsx` (~95KB), `useWhiteboardAudio.ts` | الواجهة الكاملة: سبورة SVG تفاعلية + منطقة التوليد/التحكم |
| `lib/lesson/whiteboard/` | `types.ts`, `timeline.ts`, `layout.ts`, `adaptive.ts`, `stages.ts`, `chapters.ts`, `edit.ts`, `commands.ts`, `sources.ts`, `feedback.ts`, `ai-image.ts`, `ask.ts`, `icons.ts`, `ruled.ts`, `rough-paths.ts`, `versions.ts`, `stage-token.ts`, `export-whiteboard.ts`, `export-whiteboard-video.ts`, `token-budget.ts`, `vision-handling.ts` (vision-handwriting.ts) | منطق البيانات، التخطيط الزمني، التحكم في الطلبات، التصدير، إدارة الإصدارات والتذاكر |
| `app/api/lesson/whiteboard/` | `route.ts` (~62KB — مسار التوليد الرئيسي), `audio/route.ts`, `ai-image/route.ts`, `ask/route.ts`, `feedback/route.ts`, `versions/route.ts` | الـ API routes (auth + rate limit + credits + RLS عبر requireUser/checkRateLimit) |
| `app/api/voice/speak/route.ts` و `app/api/lesson/whiteboard/audio/route.ts` | | مسار TTS موحّد: ElevenLabs أساسي + Groq Orpheus احتياطي، مع تزوير مقاطع WAV |
| `lib/voice/` | `synthesize.ts`, `eleven-keys.ts`, `voices.ts`, `clean.ts` | ElevenLabs (تدوير المفاتيح، تدوير الأصوات) + Groq TTS |
| `tests/whiteboard-audio-fallback.test.ts` | | اختبارات حارسة للإصلاحات الأخيرة (default موديل Groq العربي، سلسلة fallback، الكاش قبل الحد) |

### إعدادات البيئة (`.env.example`)
- مفاتيح ElevenLabs: `ELEVEN_LABS1`, `ELEVEN_LABS2`, `ELEVENLABS_API_KEY`, `ELEVENLABS_TTS_VOICE_ID(S)` (غير مضبوطة حالياً — الصوت الافتراضي Adam يُستخدم)
- Groq: `GROQ_API_KEY` (+ نماذج `GROQ_TTS_ARABIC_MODEL` اختياري)
- `WHITEBOARD_STAGE_SECRET` (إلزامي لـ stage tokens)
- Supabase keys، billing/credits

### عدد الاختبارات
- ~20 ملف اختبار في `lib/lesson/whiteboard/__tests__/` و`components/lesson/whiteboard/__tests__/` (types, timeline, stages, stage-token, versions, adaptive, edit-annotations, feedback, images-quiz, token-budget, ask, sources, chapters, commands, icons, ruled, vision-handling, ai-image, export).

---

## ٢. النظام المبني حالياً (مسار كامل)

### توليد الدرس (من المصدر إلى الحقل)
`WhiteboardSection` → مصدر (lesson / lecture / file / text / ai) → `Pending` (voiceRequest + steering) → POST `/api/lesson/whiteboard` → توليد مراحل (stages) بـ stage tokens (تذاكر استكمال مرقّقة بسمع HMAC، سر `WHITEBOARD_STAGE_SECRET`) → حفظ الدرس في Supabase (`lesson_content`) → إرجاع `WhiteboardLesson` → واجهة `Whiteboard`.

### التشغيل (playback)
- يبني `WhiteboardTimeline` من كل فصل/مقطع (narration + draws).
- الساعة (rAF) بتنتقل بين الفصول حسب الزمن؛ كل عنصر بظهوره وفق cueه.
- الصوت مزامن: `/api/lesson/whiteboard/audio` بولّد/يخزّن صوت كل فصل (ElevenLabs مدفوع بالكريدت → Groq مجاني كـ fallback)، و`useWhiteboardAudio.ts` بقيّم مدة كل ملف من metadata ويوكّبها للـ timeline.
- لو ElevenLabs/Groq فشل → الـ client بيتنقل لصوت المتصفح (speechSynthesis) كـ fallback — وهذا مربوط بأحدث التعديلات (النزول لصوت المتصفح مش صمت تام).

### التصدير والاسترجاع
- `exportWhiteboardPng`, `exportWhiteboardPdf` (من SVG المستقل عن الـ DOM), `downloadWhiteboardVideo`، `shareWhiteboardVideo`.
- versions API: حفظ نسخ (POST {dayId, label, lesson})، قائمة (GET), تفاصيل (GET ?id=), حذف.

### النظام المشترك المستخدم
- نظام credits (guardAiAccessAndReserve + refund على الفشل) لكل مسار مدفوع.
- Rate limits منفصلة لكل route (Redis أو in-memory).
- Quiz/feedback/ask/adaptive داخل الدرس (ChapterQuiz بتحقق، feedback لكل خطوة، adaptive توليد متداخل).

---

## ٣. نقاط القوة (مع الأدلة)

1. **هيكل نظامي وواضح:** كل منطق في ملفات مستقلة (timeline, layout, stages, edit, versions, export) مع ~20 ملف اختبار — سهولة الصيانة والتوسع.
2. **تسلسل زمني مدمج مع الرسم:** العناصر والفصول بتباين ظهورها وفق cues؛ القلم متابَع أثناء التشغيل (`PenCursor` بتحرك على نهاية النقطة). ميزة مميزة قياسية في بيئات الشرح التفاعلي.
3. **إدارة تكلفة وإصدارات مرهقة:** stage tokens بسمع HMAC بسر إلزامي، نسخ إصدارات، undo/redo، caching للصوت (zero-cost على الكاش).
4. **أمان سليم:** auth + RLS، stage token مربوط بمستخدم/درس/hash المصدر، قياس usage، refund على الفشل، تحقق صارم لبيانات الدرس (types.ts parse).
5. **تصدير مستقل عن حالة العرض (DOM-independent):** الـ SVG للتصدير مبني من بيانات الدرس نفسها (PRINT_SCHEME ثابتة) — الملف يطلع صح خارج الصفحة.
6. **إصلاحات هيكلية حديثة نجحت:** كشف حد التوليد عن الكاش (إعادة فتح الدرس ما تقفل الصوت)، default موديل Groq العربي في `synthesizeGroqSpeech` (كان بيحوّل بصمت)، ونزول فشل ملف صوت السبورة لصوت المتصفح بدل صمت.

## ٤. نقاط الضعف (مُرقّمة)

### P1 — أعلى أولوية
1. **لا تعاون/مشاركة مباشرة:** لوحة SVG في React state؛ مفيش realtime/Supabase realtime/CRDT. التعاون الحقيقي غائب تماماً.
2. **لا دعم أوفلاين (offline-first):** البيانات على السيرفر؛ فقط موضع التشغيل (localStorage) ونسخ الإصدارات عند الطلب.

### P2
3. **قيود في الأدوات:** undo/redo محدود 30 خطوة ولا granular undo لكل عنصر؛ لا طبقات/تجميع عناصر.
4. **quiz:** موجودة لكل فصل (تحقق في parse) لكن التقييم/attempts غير مربوط بنظام lesson_quiz_attempts.
5. **أداء الدروس الكبيرة:** ~10.7k سطر + rAF يُعيد رسم كل العناصر كل إطار؛ الحدود الحالية (8 فصول/فصل، 8 مقاطع/فصل، 12 رسمة/مقطع) بتعمل، لكن ما في virtualization أو تقسيم rendering.
6. **إمكانيات التحرير محدودة:** نصوص/أشكال موجودة لا تُعدَّل في الواجهة بسهولة (edit.ts موجود لكن محدود).

### P3
7. **إتاحة الوصول:** اختصارات لوحة محدودة (Space، ArrowRight/Left) بلا announcements للـAT.
8. **إعدادات المتاحة:** أصوات ElevenLabs المصرية غير مضبوطة (`ELEVENLABS_TTS_VOICE_ID(S)` مفقودة) — الصوت الافتراضي Adam أمريكي يُستخدم.

---

## ٥. الاقتراحات والتطوير (مرتبة بالأولوية)

### الأولية (P1)
1. **تعاون realtime** (أعلى أثر):
   - استخدم Supabase Realtime أو WebSocket مع CRDT/OT (لوحة SVG بتحولها لـ model حتمي).
   - حفظ كل تعديل كخريطة (debounce 1s) بدل undo stack فقط.
   - اختبار: مشاركة لوحة بين مستخدمين، حذف تعديل مشترك.
2. **Offline-first**:
   - IndexedDB لحفظ الدرس كامل (localStorage حالياً يحفظ بس توقيت التشغيل).
   - خدمة worker لتصدير PNG/PDF offline.
3. **تصحيح "صوت يعطل فجأة"** (من إصلاحات هذا الجلسة — مضمّن أعلاه، لكن أُضيف له حارس):
   - أضف اختبار حارس: الكاش قبل حد التوليد في كل المسارين (موجود في `tests/whiteboard-audio-fallback.test.ts`).

### الثانية (P2)
4. **undo/redo محسّن:**
   - زيادة حد الـ undo (مثلاً 100) أو undo لكل عنصر (per-element undo stack).
5. **quiz في السبورة كاملة:**
   - ربطها بـ lesson_quiz_attempts (attempts، نتائج، درجات) بدل التحقق بس.
6. **تقسيم rendering للدروس الكبيرة:**
   - virtualization للعناصر خارج نافذة العرض حسب `t` (مثل مبدأ timeline).
7. **تحرير النص/الأشكال الموجودة:**
   - أدوات تعديل مباشرة في الواجهة (مش مجرد edit.ts server-side).

### الثالثة (P3)
8. **تحسين إتاحة الوصول:** shortcuts لل أدوات الرسم، aria-live لرسائل التحكم.
9. **إعدادات أصوات مصرية:** ضبط `ELEVENLABS_TTS_VOICE_ID(S)` على Vercel (يحتاج خطة مدفوعة لأن free tier يمنع أصوات المكتبة).

---

## ملخص أولويات التطوير

| الأولوية | الموضوع | ملاحظة |
|---|---|---|
| P1 | تعاون realtime | الأعلى أثراً وقيمة |
| P1 | Offline-first | يغيّر نمط الاستخدام |
| P2 | undo/redo محسّن | تصحيح سريع نسبياً |
| P2 | quiz مربوط بنظام attempts | يكمل التقييم |
| P2 | rendering للدروس الكبيرة | أداء |
| P3 | إعدادات الأصوات المصرية | بيئة فقط |
| P3 | تحسين AT | معايير 접근 |

ملاحظة أخيرة: النظام الحالي يمر بنجاح الاختبارات المتعلقة بمساره (typecheck + اختبارات الصوت/السبورة/credit-wiring)، بينما بقيت 21 فشل في اختبارات أخرى (chess، conversation-summary، chat-message-limits، plans) **موجودة قبل هذه التعديلات** وغير متعلقة بالسبورة.
