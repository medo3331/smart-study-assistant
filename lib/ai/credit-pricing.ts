// Centralized AI credit pricing (cost per operation).
// Server is the only authority for cost; client must never send cost.

export const CREDIT_COSTS = {
  chat: 1,
  explain: 1,
  tutor: 1,
  summarize: 1,
  quiz: 1,
  flashcards: 1,
  "generate-plan": 5,
  "generate-slides": 5,
  "generate-day": 2,
  "add-day": 2,
  diagram: 2,
  mindmap: 2,
  /**
   * السبورة التعليمية (Visual Whiteboard Tutor) — توليد الدرس المرئي
   * JSON كامل (فصول + عناصر رسم + cues) = أغلى من شرح نصي عادي.
   * التشغيل والصوت بعدها: التشغيل مجاني (محلي)، وصوت الفصول بيتحاسب
   * منفصل عبر ttsCreditCost (لكل 500 حرف) في /api/lesson/whiteboard/audio.
   */
  whiteboard: 3,
  /**
   * 🎬 نمط «الشرح المفصّل» — فيديو شرح ~5 دقايق: narration أغنى (3-4 جمل
   * لكل مقطع)، رسم أكثف، خطوات وأمثلة، وحقل التركيز يستهدف جزء بعينه
   * من المحاضرة. السعر يغطي أي مصدر (حتى الذكاء الاصطناعي — نداء الكتابة
   * داخل نفس الحجز). التشغيل والصوت بعده بنفس نظام السبورة العادية.
   */
  "whiteboard-deep": 12,
  /**
   * السبورة بمصدر 🤖 «شرح بالذكاء الاصطناعي» — نداء إضافي يكتب شرح المدرّس
   * للموضوع أولًا ثم يحوّله لدرس مرئي (نداءان في نفس الحجز). أغلى من
   * whiteboard العادي لأن التوليد هنا من الصفر بلا مادة مرفوعة.
   */
  "whiteboard-ai": 5,
  /**
   * 🩺 تصحيح كتابة الطالب على السبورة (فهم خط اليد / صحّح حلي / وضع الامتحان)
   * — نداء واحد قصير على كتابة الطالب بعلامات ورسوم توضيحية. أرخص من توليد
   * السبورة لأن المخرجات علامات مش درس كامل. الفشل ⇒ استرجاع تلقائي.
   */
  "whiteboard-feedback": 1,
  /**
   * ❓ سؤال الطالب عن الرسم نفسه على السبورة (P6) — نداء واحد قصير
   * (نصي أو vision لو صورة السبورة موجودة) بيرد بإجابة مصرية قصيرة.
   * نفس حماية الكريدت والـ rate limit بتاعة feedback route.
   */
  "whiteboard-ask": 1,
  "image-gen": 1,
  "image-gen-sd": 3,
  "image-gen-premium": 5,
  /**
   * Phase 7 (V6) — توليد صورة عبر أداة الـ magic-action داخل الشات
   * (lib/agent/action-runner.ts runImage). الثابت مسعّر هنا وموثق؛
   * الخصم الفعلي يعمل عبر guardAiAccessAndReserve (نمط /api/ai/image-gen)
   * فقط عند وجود منفذ الكريدت في سياق الـ agent (تسجيل محلي — لا دفع/نشر).
   * 2 كريدت: أعلى من "image-gen" (1) لأن الصورة داخل محادثة مدفوعة أصلًا
   * بأقل من المسار المستقل، وأقل من "image-gen-sd" (3).
   */
  "image-gen-chat": 2,
  "file-generate": 2,
  "file-analysis": 2,
  "image-analysis": 2,
  "exam-plan": 3,
  "generate-game-questions": 2,
  "agents-generate": 3,
  "unified-ai": 1,
  /** أساس تسعير Curriculum Builder — التكلفة النهائية حسب عدد الدروس. */
  "curriculum-generate": 1,
  /**
   * Phase 6 — البحث العميق (deep research: حتى 3 استعلامات Tavily).
   * ثابت توثيقي فقط هذه الجولة: الخصم الفعلي يتبع الأنماط الموجودة
   * (ai-credit-guard: reserve/refund + unified-ai-billing idempotency)
   * ويُوصَل عند دمج S5 في unified-ai route — لا خصم إلا عند استخدام
   * فعلي في تطبيق محلي. البحث basic ضمن "unified-ai" بلا خصم إضافي،
   * وcache-hit (web_search_cache) صفر تكلفة إطلاقًا.
   */
  "web-research": 2,
  /**
   * Phase 8 Coding Lab — تشغيل كود معزول واحد (كل اختبارات التمرين في نفس
   * التشغيل = كريدت واحد، نمط refId الموحد). المسار: app/api/lab/run عبر
   * guardAiAccessAndReserve({ cost: getCreditCost("lab-run") }).
   * في هذه الجولة مزود التنفيذ mock فقط — الخصم يعمل عند الاستخدام الفعلي
   * في تطبيق محلي، ولا دفع ولا نشر.
   */
  "lab-run": 1,
  /**
   * Phase 8 — تلميح عبر LLM fallback بعد نفاد القوالب المخزنة (مسار مؤجل
   * وموثق). تلميحات القوالب من lab_exercises.hints **مجانية** — الراوت
   * الحالي لا يخصم شيئًا؛ الثابت محجوز لمسار LLM عند تفعيله.
   */
  "lab-hint": 1,
  /**
   * Phase 8 — توليد تمرين جديد بالـ LLM عند فشل القوالب/البنك (مسار مؤجل —
   * test cases الناتجة تُخزَّن سيرفر-فقط لحظة التوليد، نمط lesson_quiz_attempts).
   */
  "lab-exercise-generate": 2,
  /**
   * TTS — ElevenLabs (المزود المدفوع الوحيد في /api/voice/speak).
   * ⚠️ تسعير مقترح (PROPOSED): لا يوجد سعر ElevenLabs موثق داخل المشروع،
   * لذلك الوحدة = 1 كريدت لكل 500 حرف (انظر ttsCreditCost أدناه).
   * Groq Orpheus (الاحتياطي) مجاني ⇒ لا يُحاسب — الاسترجاع يحدث تلقائيًا
   * عند fallback أو فشل المزود. Cache hit ⇒ بلا حجز أصلًا.
   */
  "tts-elevenlabs": 1,
  /**
   * STT — تفريغ المحاضرات عبر ElevenLabs (/api/lecture-transcription/transcribe).
   * المصدر: OPERATION_CATALOG.audio_transcription (pricing-config.ts) =
   * perUnit دقائق × 0.5 كريدت، سقف 50. الوحدة هنا = 1 كريدت لكل دقيقتين.
   * /api/voice/transcribe (Whisper عبر Groq) مجاني ولا يُحاسب.
   */
  "stt-transcribe": 1,
  /**
   * OCR — ocr.space عبر /api/analyze-file (حتى 6 نداءات OCR لكل ملف —
   * MAX_OCR_PDF_PAGES في lib/extract-text.ts). تسعير مقترح (PROPOSED):
   * كريدت واحد لكل طلب تحليل — استخراج النص نفسه هو الاستهلاك.
   */
  "ocr-analyze": 1,
  /**
   * Phase 5 — Language Academy: تصحيح كتابة الطالب بالإنجليزية عبر الراوتر
   * الموحّد (/api/language-academy/writing). نداء chat واحد بنص الطالب
   * (غير موثوق، داخل untrustedEnvelope). الفشل ⇒ استرجاع تلقائي
   * (refundAiCreditIfNeeded). التمارين الحتمية (قواعد/قراءة/استماع/تحدث)
   * والمفردات (Leitner) **مجانة** — لا كريدت عليها.
   */
  "language-writing-correction": 1,
  /**
   * Phase 2 — استخراج الذاكرة الدائمة بعد رد الشات (learning memory extraction).
   * نداء LLM إضافي في الخلفية عبر `after()` لاستخراج حقائق دائمة عن الطالب
   * من رسالة المستخدم ورد المساعد. الحجز مستقل عن حجز الشات الأساسي:
   * لو الرصيد لا يكفي ⇒ يتخطى الاستخراج بصمت بدون تأخير رد الطالب،
   * ولو الاستخراج فشل ⇒ استرجاع الحجز (refundAiCreditIfNeeded).
   */
  "learning-memory": 1,
} as const;

export type CreditAction = keyof typeof CREDIT_COSTS;

export function getCreditCost(action: string): number {
  const cost = (CREDIT_COSTS as Record<string, number>)[action];
  return typeof cost === "number" && cost > 0 ? cost : 1;
}

/* --------------------------------------------------------------------------
   Image Studio — سعر الحجز حسب الموديل المختار (خادم-side فقط).
   الموديلات المجانية (pollinations) تحاسب الحد الأدنى؛ المدفوعة عبر
   OpenRouter/DALL-E تسعّر أعلى — نفس الثوابت الموثقة أعلاه بلا تكرار.
   -------------------------------------------------------------------------- */

export const IMAGE_STUDIO_COST_BY_MODEL: Record<string, CreditAction> = {
  pollinations: "image-gen",            // 1 — مزود مجاني، الحد الأدنى للمحاسبة
  "stable-diffusion-xl": "image-gen-sd", // 3
  "dall-e-3": "image-gen-premium",       // 5
  "flux-pro": "image-gen-premium",       // 5
  "openrouter-flux": "image-gen-premium",        // 5 (flux.2-pro)
  "openrouter-seedream": "image-gen-premium",    // 5 (seedream-4.5)
};

export function imageStudioCreditCost(model: string): number {
  return getCreditCost(IMAGE_STUDIO_COST_BY_MODEL[model] ?? "image-gen-premium");
}

/* --------------------------------------------------------------------------
   TTS — ElevenLabs يتحاسب بالحرف. الوحدة: 1 كريدت لكل 500 حرف (PROPOSED).
   -------------------------------------------------------------------------- */

export const TTS_CHARS_PER_CREDIT = 500;

export function ttsCreditCost(charCount: number): number {
  const chars = Number.isFinite(charCount) ? Math.max(0, Math.floor(charCount)) : 0;
  return Math.max(1, Math.ceil(chars / TTS_CHARS_PER_CREDIT));
}

/* --------------------------------------------------------------------------
   STT — تفريغ المحاضرات. المصدر: OPERATION_CATALOG.audio_transcription
   (perUnit دقائق × 0.5، سقف 50). المدخلات الوحيدة المتاحة قبل التفريغ =
   حجم الملف ⇒ تقدير ~1MB لكل دقيقة صوت (mp3/m4a معدل بتقريبي موثق).
   -------------------------------------------------------------------------- */

export const STT_CREDITS_PER_MINUTE = 0.5;
export const STT_MAX_CREDITS = 50;
/** تقدير تقريبي: ميجابايت واحد ≈ دقيقة صوت مضغوط. */
export const STT_BYTES_PER_MINUTE = 1024 * 1024;

export function sttCreditCost(audioBytes: number): number {
  const bytes = Number.isFinite(audioBytes) ? Math.max(0, Math.floor(audioBytes)) : 0;
  const minutes = bytes / STT_BYTES_PER_MINUTE;
  const credits = Math.ceil(minutes * STT_CREDITS_PER_MINUTE);
  return Math.min(STT_MAX_CREDITS, Math.max(1, credits));
}

/* --------------------------------------------------------------------------
   تسعير منشئ المناهج

   التكلفة = سعر الوحدة × عدد الدفعات، وكل دفعة 10 دروس:
     10 دروس = 1 كريدت، 11–20 = 2، 21–30 = 3، 31–40 = 4، 41–50 = 5.

   ⚠️ الحد الأدنى كريدت واحد حتى لو العدد صفر — الطلب نفسه بيتحاسب.
   الحساب هنا مش في الكلاينت: السيرفر هو مصدر التكلفة الوحيد.
   -------------------------------------------------------------------------- */

export const CURRICULUM_LESSONS_PER_CREDIT = 10;

export function curriculumCreditCost(lessonCount: number): number {
  const lessons = Number.isFinite(lessonCount) ? Math.max(0, Math.floor(lessonCount)) : 0;
  const batches = Math.max(1, Math.ceil(lessons / CURRICULUM_LESSONS_PER_CREDIT));
  return batches * getCreditCost("curriculum-generate");
}
