/**
 * Magicly AI v2 — Phase 1: Understanding Engine.
 *
 * القاعدة الذهبية (قرار المستخدم 2026-11): **الفهم بالسياق أولًا — الـ LLM آخر حل.**
 * - طبقة 1: regex صفري التكلفة (يغلّف classifyChatIntent + أنماط متابعة قصيرة).
 * - طبقة 2: نداء LLM اقتصادي واحد فقط للرسائل الغامضة فعليًا، بمهلة قصيرة،
 *   وأي فشل/مهلة/JSON غير صالح ⇒ رجوع لنتيجة الـ regex بدون تعطيل الشات.
 *
 * الحقول كلها nullable: النظام لا يخترع موضوعًا أو سياقًا غير موجود.
 * المصدر الوحيد للحقيقة في المصادر هو السيرفر — أي sourceId من العميل مجرد إشارة.
 */

import { classifyChatIntent, type ChatIntent, type ChatIntentContext } from "@/lib/ai/chat-intent";

// ═══════════════════════════ اللغة ═══════════════════════════

export type MessageLanguage = "ar" | "en" | "mixed";
export type LanguageSource = "explicit" | "message" | "history" | "default";

const AR_CHAR_RE = /[\u0600-\u06FF]/g;
const LATIN_CHAR_RE = /[A-Za-z]/g;

/** أقل عدد حروف نعتبر به الرسالة دالة على اللغة — أقل من كده نرث لغة المحادثة. */
const MIN_LANGUAGE_LETTERS = 3;

/** رسالة «قصيرة جدًا» (متابعة) — لغتها مش دليل كافٍ، بنرث لغة المحادثة أولًا. */
const SHORT_MESSAGE_LETTERS = 10;

/**
 * يكتشف لغة الرسالة من نطاقات Unicode (عربي/لاتيني/مختلط).
 * يرجع null لو الرسالة مش كافية لتحديد اللغة (حروف أقل من الحد أو بدون حروف).
 */
export function detectMessageLanguage(text: string): MessageLanguage | null {
  const t = (text ?? "").trim();
  if (!t) return null;
  const arCount = (t.match(AR_CHAR_RE) ?? []).length;
  const latCount = (t.match(LATIN_CHAR_RE) ?? []).length;
  const letters = arCount + latCount;
  if (letters < MIN_LANGUAGE_LETTERS) return null;  const arRatio = arCount / letters;
  if (arRatio >= 0.7) return "ar";
  if (arRatio <= 0.3) return "en";
  return "mixed";
}

export interface ResolvedLanguage {
  lang: "ar" | "en" | "mixed";
  source: LanguageSource;
}

function normalizeExplicitLanguage(value: unknown): "ar" | "en" | null {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  if (!v) return null;
  if (v.startsWith("ar")) return "ar";
  if (v.startsWith("en")) return "en";
  return null;
}

function languageLetterCount(text: string): number {
  const t = text ?? "";
  return (t.match(AR_CHAR_RE) ?? []).length + (t.match(LATIN_CHAR_RE) ?? []).length;
}

/**
 * أولوية اللغة (قرار المستخدم #3):
 * 1. التفضيل الصريح للطالب (إعداد الواجهة) — الأعلى دايمًا.
 * 2. لغة الرسالة الحالية لو واضحة بما يكفي.
 * 3. لغة المحادثة السابقة للمتابعات القصيرة جدًا («ليه؟» بعد شرح إنجليزي ⇒ إنجليزي).
 * 4. الافتراضي (ar — نفس سلوك النظام القديم).
 */
export function resolveLanguage(opts: {
  explicit?: unknown;
  message: string;
  historyLanguage?: MessageLanguage | null;
}): ResolvedLanguage {
  const explicit = normalizeExplicitLanguage(opts.explicit);
  if (explicit) return { lang: explicit, source: "explicit" };

  // متابعة قصيرة جدًا: لغة المحادثة أولاً (لو موجودة) — ثم لغة الرسالة كاحتياط.
  const messageLetters = languageLetterCount(opts.message);
  if (messageLetters >= SHORT_MESSAGE_LETTERS) {
    const messageLang = detectMessageLanguage(opts.message);
    if (messageLang) return { lang: messageLang, source: "message" };
  }
  if (opts.historyLanguage) return { lang: opts.historyLanguage, source: "history" };

  const messageLang = detectMessageLanguage(opts.message);
  if (messageLang) return { lang: messageLang, source: "message" };

  return { lang: "ar", source: "default" };
}

/** لغة آخر رسالة مستخدم في المحادثة — للوراثة في المتابعات القصيرة. */
export function detectHistoryLanguage(history?: Array<{ role: string; content: string }>): MessageLanguage | null {
  if (!Array.isArray(history)) return null;
  for (let i = history.length - 1; i >= 0; i--) {
    const turn = history[i];
    if (turn?.role !== "user" || typeof turn.content !== "string") continue;
    const lang = detectMessageLanguage(turn.content);
    if (lang) return lang;
  }
  return null;
}

// ═══════════════════════ المتابعة القصيرة ═══════════════════════

/**
 * متابعة محتوى صريحة: الطالب عايز كمال لنفس المصدر/الشرح.
 * ملاحظة: الـ regex مُرسّاة (^…$) — «كمّل شرح المحاضرة السابقة» متتأثرش.
 */
const BARE_CONTINUATION_RE =
  /^(كمّ?ل|أكم?ل|اكم?ل|كمّ?لني|أكم?لني|كمّ?ل من عند|أكم?ل من عند|اكم?ل من عند|كمّ?ل من هنا|أكم?ل من هنا|اكم?ل من هنا|من عند آخر نقطة|من آخر نقطة|كمّ?ل على نفس|نفس الموضوع|نفس المحاضرة|نفس الملف|أكتر|اكتر|مزيد|continue|go on|more please)[\s!؟?.]*$/i;

/**
 * سؤال متابعة محادثة (مش طلب مصدر): «ليه؟» / «مش فاهم» / «مثال؟» —
 * بتتكفل من سياق المحادثة نفسها بدون أي استرجاع ملفات.
 */
const QUESTION_FOLLOWUP_RE =
  /^(طب\s*)?(ليه|ليش|إزاي|ازاي|إمتى|امتي|فين|مين|إيه|ايه|هو إيه|هي إيه|how|why|what|when|who|where)[\s?؟!]*$|^(مش فاهم|مش فاهمة|مش واضح|لسه مش فاهم|لسه مش فاهمة|مثال|مثال؟|مثال عملي|طب مثال|example|تبسيط|بسّطها|بسطها|وضّح|وضح اكتر|وضح أكثر|النقطة الأخيرة|آخر نقطة|اخر نقطة)[\s!؟?.]*$/i;

// ═══════════════ نية المهمة (Phase 3.2 — regex صفري التكلفة) ═══════════════
//
// الهدف: توصيل الطلب للاستراتيجية التعليمية الصحيحة (problem_solving /
// code_analysis / comparison / direct_answer) بدون أي نداء LLM إضافي.
// الأولوية داخل الكشف: مقارنة > كود > مسألة > شرح > سؤال مباشر —
// والوضع الصريح للطالب يغلب كل ده (شوف selectStrategy في prompt-architecture).

export type TaskHint = "teaching" | "solving" | "code" | "comparison" | "direct" | null;

/** عبارات المقارنة الصريحة. */
const COMPARISON_RE = /(الفرق بين|إيه الفرق|ايه الفرق|قارن|مقارنة|مقارنه|قارنى|compare|difference|versus|\bvs\.?\b)/i;

/** كلمات برمجية — قائمة محافظة لتقليل الإيجابيات الكاذبة. */
const CODE_RE = /(كود|برمج|debug|كومبايل|compile|runtime|syntax|exception|stack ?trace|بايثون|python|java(script)?|typescript|c\+\+|c#|php|sql|react|node\.?js|html|css|خوارزم)/i;

/** مسائل — «حل» منفردة فقط (مش جوه كلمة زي «تحليل») + أسماء المسائل + «أحلها». */
const SOLVING_RE =
  /((?<![\u0600-\u06FF])حل(?![\u0600-\u06FF])|أحل(?![\u0600-\u06FF])|أحلها|احلها|أحلهاش|مسألة|مساله|مسئلة|معادلة|تكامل|مشتقة|تمرين|رياضيات|احسب|إحسب|اثبت|إثبت|solve|solution|equation|integral|derivative|calculate)/i;

/** طلبات الشرح — الافتراضي التعليمي (يغلب الإجابة المباشرة). */
const TEACHING_HINT_RE =
  /(اشرح|إشرح|فهّمني|فهمني|افهمني|وضّح|وضح|عايز أفهم|عايز افهم|عايزة أفهم|مش عارف أفهم|ليه بنستخدم|explain|teach me|how does|why does|what is|what are)/i;

/** أدوات استفهام — لسؤال مباشر قصير (إجابة مباشرة بدون محاضرة). */
const QUESTION_MARK_RE = /[?؟]/;
const DIRECT_START_RE = /^(إيه|ايه|إمتى|امتى|فين|مين|كام|هل|what|when|where|which|who|how many|how much)\b/i;
/** أقصى طول يعتبر فيه السؤال «مباشر» — الأطول يستحق شرحًا. */
const DIRECT_MAX_CHARS = 80;

/**
 * يكتشف نية المهمة من نص الرسالة — صفر تكلفة، يشتغل على كل رسالة.
 * يرجع null لو مافيش إشارة (الاستراتيجية تتحدد من السياق/الوضع الصريح).
 * «كمّل» ومتابعات الكمال مش نية مهمة — بتترجع null عشان تكمل في مسارها العادي.
 */
export function detectTaskHint(message: string): TaskHint {
  const text = (message ?? "").trim();
  if (!text) return null;
  if (BARE_CONTINUATION_RE.test(text)) return null;

  if (COMPARISON_RE.test(text)) return "comparison";
  if (CODE_RE.test(text)) return "code";
  if (SOLVING_RE.test(text)) return "solving";
  if (TEACHING_HINT_RE.test(text)) return "teaching";

  // سؤال مباشر قصير بدون أي طلب شرح — إجابة مباشرة بدل محاضرة.
  if (text.length <= DIRECT_MAX_CHARS && (QUESTION_MARK_RE.test(text) || DIRECT_START_RE.test(text))) {
    return "direct";
  }
  return null;
}

/**
 * طلب إعادة شرح (الطالب لم يفهم الشرح السابق) — يختلف عن المتابعة العادية
 * («كمّل» = كمال الشرح) وعن سؤال توضيح («ليه؟»). هنا Magicly يغيّر طريقة
 * الشرح نفسها: مثال أبسط أو تشبيه، مش نفس الكلام تاني.
 */
const RE_EXPLAIN_RE =
  /(مش فاهم|مش فاهمة|لسه مش واضح|لسه مش واضحة|مش واضحة|ما فهمتش|مفهمتش|مش مفهوم|مش واضح|اشرح بطريقة تانية|بطريقة تانية|بصيغة تانية|بسّط|بسط اكتر|بسط أكتر|ممكن تبسط|ابسطها|ابسطها|تبسيط|i don'?t understand|still (don'?t|not) (get|understand)|explain (it )?(differently|again|another way)|simpler|rephrase|not clear)/i;

/** هل الرسالة طلب إعادة شرح؟ (search وليست anchored — تظهر جمل أطول أيضًا). */
export function isReExplainRequest(message: string): boolean {
  const text = (message ?? "").trim();
  if (!text) return false;
  if (BARE_CONTINUATION_RE.test(text)) return false; // «كمّل» ≠ إعادة شرح
  return RE_EXPLAIN_RE.test(text);
}

// ═══════════════ تأكيد الفهم والشكر (Phase 3.6.3 — regex صفري التكلفة) ═══════════════
//
// قاعدة المستخدم: اكتشاف UNDERSTOOD لا يوقف فهم بقية الرسالة — الطلب الجديد
// أو المشكلة التطبيقية أولوية على مجرد كلمة «فهمت» (شوف buildFeedbackDirective).
// نفي الفهم («ما فهمت»/«مفهمتش») مستثنى صراحة من UNDERSTOOD_RE.

/** شكر صريح — إقرار قصير، مش تصنيف سؤال جديد. */
const THANKS_RE = /(شكرا|شكرًا|شكراً|متشكر|تسلم|thanks|thank you)/i;

/** تأكيد فهم — مع استثناء النفي: «ما فهمت»/«مش فهمت»/«مفهمتش» ليست تأكيدًا. */
const UNDERSTOOD_RE =
  /((?<!ما )(?<!مش )(?<!ما)(?<!مش)فهمت(?!ش)|مفهوم|وضحت|واضحة? دلوقتي|got it|understood|makes sense)/i;

/** كلمة إكمال جوّه رسالة أطول («فهمت، كمّل») — للتفريق عن التأكيد المجرد. */
const CONTINUE_WORD_RE = /كمّ?ل|أكم?ل|اكم?ل|continue|go on/i;

export function isThanksMessage(message: string): boolean {
  const text = (message ?? "").trim();
  return Boolean(text) && THANKS_RE.test(text);
}

export function isUnderstoodMessage(message: string): boolean {
  const text = (message ?? "").trim();
  if (!text) return false;
  // النفي («ما فهمت»/«مش فاهم») ليس تأكيدًا — RE_EXPLAIN_RE يلتقطه كإعادة شرح.
  if (RE_EXPLAIN_RE.test(text)) return false;
  return UNDERSTOOD_RE.test(text);
}

/** F4 — هل الرسالة طلب استكمال مجرد («كمّل»/«continue») — إشارة استكمال لا فهم. */
export function isBareContinuationMessage(message: string): boolean {
  const text = (message ?? "").trim();
  return Boolean(text) && BARE_CONTINUATION_RE.test(text);
}

export interface Understanding {
  intent: ChatIntent;
  /** متابعة على سياق المحادثة الحالي (مش طلب مصدر جديد). */
  isFollowUp: boolean;
  /** نية المهمة المكتشفة بالـ regex (Phase 3.2) — null = مافيش إشارة. */
  taskHint: TaskHint;
  /** الطالب طلب إعادة شرح بطريقة مختلفة (Phase 3.2). */
  isReExplain: boolean;
  /** الطالب شكر («شكرًا») — إقرار قصير، مش سؤال جديد (Phase 3.6.3). */
  thanks: boolean;
  /** الطالب أكد فهمه («فهمت») — النفي مستثنى (Phase 3.6.3). */
  understood: boolean;
  /**
   * طلب استكمال مجرد («كمّل»/«continue» — رسالة الاستكمال الصرفة فقط،
   * F4 بعد Golden Evaluation): إشارة استكمال لا تأكيد فهم — لا تُصنّف
   * «كمّل» وحدها كفهم مثبت، وتُفعل فقط مع شرح سابق (يحدده المستدعي).
   */
  wantsContinue: boolean;
  /** هل الإجابة محتاجة استرجاع من ملفات الطالب؟ null = مش متأكد. */
  needsRetrieval: boolean | null;
  /** هل محتاجين توضيح من الطالب؟ null = مش متأكد. */
  needsClarification: boolean | null;
  /** موضوع مستنتج من نص الرسالة فقط — null لو مش مكتوب صراحة. */
  topic: string | null;
  /** مصدر القرار — للقياس والتتبع. */
  source: "regex" | "llm" | "fallback";
}

/**
 * طبقة الفهم السريعة — صفر تكلفة إضافية، بتشتغل على كل رسالة.
 * تغلّف classifyChatIntent وتضيف فهم المتابعات القصيرة اللي الـ regex
 * القديم كان بيسقوط فيها لـ GENERAL_CHAT حتى مع مصدر نشط.
 */
export function fastUnderstand(message: string, ctx: ChatIntentContext = {}): Understanding {
  const text = (message ?? "").trim();
  const taskHint = detectTaskHint(text);
  const reExplain = isReExplainRequest(text);
  // التأكيد والشكر إشارات إضافية مستقلة — لا توقفان فهم بقية الرسالة.
  const thanks = isThanksMessage(text);
  const understood = isUnderstoodMessage(text);
  // F4 — «كمّل» وحدها إشارة استكمال مجردة (رسالة الاستكمال الصرفة فقط) —
  // لا تأكيد فهم ولا إعادة شرح؛ التفعيل النهائي بشرط شرح سابق في buildFeedbackDirective.
  const wantsContinue = BARE_CONTINUATION_RE.test(text);

  if (BARE_CONTINUATION_RE.test(text)) {
    if (ctx.activeSourceId) {
      return { intent: "WORKSPACE_SEARCH", isFollowUp: true, taskHint, isReExplain: reExplain, thanks, understood, wantsContinue, needsRetrieval: true, needsClarification: false, topic: null, source: "regex" };
    }
    // «كمّل» بدون مصدر نشط = كمال الشرح السابق من سياق المحادثة.
    return { intent: "GENERAL_CHAT", isFollowUp: true, taskHint, isReExplain: reExplain, thanks, understood, wantsContinue, needsRetrieval: false, needsClarification: false, topic: null, source: "regex" };
  }

  if (QUESTION_FOLLOWUP_RE.test(text)) {
    // سؤال متابعة — حتى مع مصدر نشط، مش محتاجين نرجّع الملف تاني.
    // «مش فاهم» هنا = إعادة شرح؛ «ليه؟»/«مثال؟» = متابعة عادية.
    return { intent: "GENERAL_CHAT", isFollowUp: true, taskHint, isReExplain: reExplain, thanks, understood, wantsContinue, needsRetrieval: false, needsClarification: false, topic: null, source: "regex" };
  }

  const base = classifyChatIntent(message, ctx);
  return {
    intent: base.intent,
    isFollowUp: Boolean(ctx.activeSourceId) && base.reason.includes("follow-up"),
    taskHint,
    isReExplain: reExplain,
    thanks,
    understood,
    wantsContinue,
    needsRetrieval: base.intent === "WORKSPACE_SEARCH" || base.intent === "RECORDED_LECTURES_SEARCH" ? true : base.intent === "CLARIFICATION" ? null : false,
    needsClarification: base.intent === "CLARIFICATION" ? true : false,
    topic: null,
    source: "regex",
  };
}

/**
 * توجيه الرد على تأكيد الفهم/الشكر (Phase 3.6.3) — نص Zone 1 أو null.
 * قاعدة المستخدم: الطلب الجديد أو المشكلة التطبيقية أولوية على مجرد «فهمت» —
 * لذا أي taskHint أو إعادة شرح ⇒ null (الاستراتيجية هي الحاكمة).
 * نقي وصفر تكلفة — لا يكتب أي شيء في الذاكرة الدائمة أبدًا.
 */
export function buildFeedbackDirective(
  u: Pick<Understanding, "taskHint" | "isReExplain" | "thanks" | "understood" | "wantsContinue">,
  message?: string,
  opts?: { hasPriorAssistant?: boolean },
): string | null {
  // 1) طلب جديد أو إعادة شرح ⇒ الأولوية له — لا توجيه شكر/تأكيد إطلاقًا.
  if (u.taskHint !== null || u.isReExplain) return null;
  // 1.5) F4 — استكمال مجرد («كمّل»): إشارة استكمال لا تأكيد فهم، وتُفعل فقط
  //      مع شرح سابق فعلي (hasPriorAssistant من المستدعي — الافتراضي true
  //      حفاظًا على الاتصالات القائمة). يمنع إعادة شرح المغطى ومنع البدء من الصفر.
  if (u.wantsContinue) {
    if (opts?.hasPriorAssistant === false) return null;
    return "↪️ الطالب يطلب الاستكمال: انتقل مباشرة إلى الخطوة/الجزء التالي من حيث توقف الشرح — لا تُعِد شرح ما تمت تغطيته ولا تبدأ من البداية.";
  }
  // 2) تأكيد فهم: كمّل ⇒ الانتقال للخطوة التالية؛ غير ده ⇒ تأكيد مختصر.
  if (u.understood) {
    if (message && CONTINUE_WORD_RE.test(message)) {
      return "↪️ الطالب أكد فهمه وطلب الإكمال: انتقل للخطوة/المستوى التالي مباشرة — لا تكرر ما فُهم ولا تُعِد شرح الجزء الذي تمت تغطيته.";
    }
    return "✅ الطالب أكد فهمه: اكتفِ بتأكيد مختصر (سطر واحد) مع الخطوة التالية المنطقية — لا تعِد الشرح.";
  }
  // 3) شكر فقط: إقرار قصير + دعوة للسؤال التالي، بدون شرح جديد.
  if (u.thanks) {
    return "🙏 الطالب شكرك: اكتفِ بإقرار قصير بالشكر وادعُه لطرح أي سؤال جديد — بدون شرح جديد.";
  }
  return null;
}

// ═══════════════════ بوابة تصعيد الـ LLM ═══════════════════

/** الضمائر والإشارات اللي معناها الرسالة بتحاور على حاجة اتقالت قبل كده. */
const ANAPHORA_RE = /(ده|دي|دول|اللي|الجزئية|الجزء|الكلام|النقطة|الفكرة|الموضوع ده|الموضوع دي|this|that|it\b|the part|the point)/i;

/**
 * قرار التصعيد — الضابط المضاد لـ «LLM لكل رسالة»:
 * نصعّد فقط لو الرسالة قصيرة، فيها إشارة لسياق سابق (ده/دي/الجزئية…)،
 * الـ regex صنّفها GENERAL_CHAT، وفيه تاريخ محادثة فعلي.
 * أي حالة تانية: نتيجة الـ regex تكفي (وهي الغالبية).
 */
export function shouldEscalateToLlm(
  u: Understanding,
  opts: { message: string; historyTurns: number; hasActiveSource: boolean }
): boolean {
  if (u.source !== "regex") return false;
  if (u.intent !== "GENERAL_CHAT") return false;
  if (u.isFollowUp) return false; // مفهومة بالفعل من السياق
  const t = (opts.message ?? "").trim();
  if (t.length < 4 || t.length > 200) return false;
  if (opts.historyTurns <= 0) return false;
  if (!ANAPHORA_RE.test(t)) return false;
  // طلب استرجاع صريح؟ الـ regex أصلًا يلتقطه — مفيش غموض.
  if (/(ملف|مستند|محاضرة|lecture|file|document|ارفع|upload)/i.test(t)) return false;
  return true;
}

// ═══════════════════ طبقة الـ LLM ═══════════════════

export const UNDERSTANDING_TIMEOUT_MS = 6000;

export interface UnderstandingPrompt {
  system: string;
  user: string;
}

/** يبني برومبت التصنيف الصغير — بدون شخصية ولا كلام زائد (توفير توكنز). */
export function buildUnderstandingPrompt(opts: {
  message: string;
  recentTurns?: Array<{ role: string; content: string }>;
  hasActiveSource: boolean;
}): UnderstandingPrompt {
  const turns = (opts.recentTurns ?? [])
    .slice(-4)
    .map((t) => `${t.role === "assistant" ? "M" : "S"}: ${String(t.content ?? "").slice(0, 300)}`)
    .join("\n");
  const system = [
    "أنت مصنّف نوايا. تُخرج JSON فقط بدون أي نص آخر.",
    'الحقول: {"needsRetrieval": true|false|null, "needsClarification": true|false|null, "topic": string|null}',
    "null تعني غير متأكد — لا تخترع موضوعًا أو سياقًا غير موجود في الرسالة أو المحادثة.",
    "needsRetrieval=true فقط لو الإجابة تعتمد على ملفات/محاضرات الطالب نفسه.",
    "لو الطالب بيكمّل أو يسأل عن الكلام اللي فات، اعتمد على المحادثة (needsRetrieval=false).",
    opts.hasActiveSource ? "يوجد مصدر نشط مفتوح من المحادثة السابقة." : "",
  ]
    .filter(Boolean)
    .join("\n");
  const user = turns ? `${turns}\nS: ${opts.message}` : opts.message;
  return { system, user };
}

export interface LlmUnderstanding {
  needsRetrieval: boolean | null;
  needsClarification: boolean | null;
  topic: string | null;
}

const INTENT_FAMILIES: readonly ChatIntent[] = ["GENERAL_CHAT", "WORKSPACE_SEARCH", "RECORDED_LECTURES_SEARCH", "CLARIFICATION"];

/**
 * مدقّق JSON الموديل — بيانات غير موثوقة لحد ما تعدي هنا.
 * صارم: أي حقل غريب/نوع غلط ⇒ null للقيمة (وليس اختراع بديل).
 */
export function validateUnderstandingJson(raw: unknown): LlmUnderstanding | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;

  const nullableBool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
  const nullableTopic = (v: unknown): string | null => {
    if (typeof v !== "string") return null;
    const t = v.trim();
    // الـ topic وصف مختصر — نقصّه لـ 120 حرف بدل رفضه.
    return t.length > 0 ? t.slice(0, 120) : null;
  };

  const out: LlmUnderstanding = {
    needsRetrieval: nullableBool(r.needsRetrieval),
    needsClarification: nullableBool(r.needsClarification),
    topic: nullableTopic(r.topic),
  };
  // لو الموديل رجّع كل حاجة null مفيش فايدة من النداء — اعتبره فشل هادئ.
  if (out.needsRetrieval === null && out.needsClarification === null && out.topic === null) return null;
  return out;
}

/** يطبّق نتيجة الـ LLM على نتيجة الـ regex — الـ regex هو الأساس، الـ LLM يضيّق فقط. */
export function applyLlmUnderstanding(base: Understanding, llm: LlmUnderstanding): Understanding {
  const next: Understanding = { ...base, source: "llm" };
  if (llm.needsRetrieval === true && next.intent === "GENERAL_CHAT" && !next.isFollowUp) {
    next.intent = "WORKSPACE_SEARCH";
  }
  if (llm.needsRetrieval === false && next.intent === "WORKSPACE_SEARCH" && next.isFollowUp === false && !llm.topic) {
    next.intent = "GENERAL_CHAT";
  }
  if (llm.needsClarification === true) next.needsClarification = true;
  if (llm.needsClarification === false) next.needsClarification = false;
  next.topic = llm.topic;
  return next;
}

// ═══════════════════ القياس (تعديل المستخدم #1) ═══════════════════

export interface UnderstandingStats {
  total: number;
  regexOnly: number;
  llmAttempts: number;
  llmOk: number;
  llmFallback: number;
  llmPromptTokens: number;
  llmCompletionTokens: number;
}

const stats: UnderstandingStats = {
  total: 0,
  regexOnly: 0,
  llmAttempts: 0,
  llmOk: 0,
  llmFallback: 0,
  llmPromptTokens: 0,
  llmCompletionTokens: 0,
};

/** تُستدعى من الراوت لكل رسالة — قياس فعلي مش تقدير. */
export function recordUnderstandingOutcome(
  outcome: "regex_only" | "llm_ok" | "llm_fallback",
  tokens?: { prompt?: number; completion?: number }
): void {
  stats.total += 1;
  if (outcome === "regex_only") {
    stats.regexOnly += 1;
    return;
  }
  stats.llmAttempts += 1;
  if (outcome === "llm_ok") {
    stats.llmOk += 1;
  } else {
    stats.llmFallback += 1;
  }
  stats.llmPromptTokens += tokens?.prompt ?? 0;
  stats.llmCompletionTokens += tokens?.completion ?? 0;
}

export function getUnderstandingStats(): UnderstandingStats {
  return { ...stats };
}

export function resetUnderstandingStats(): void {
  stats.total = 0;
  stats.regexOnly = 0;
  stats.llmAttempts = 0;
  stats.llmOk = 0;
  stats.llmFallback = 0;
  stats.llmPromptTokens = 0;
  stats.llmCompletionTokens = 0;
}

// ═══════════════ عدادات التكييف التدريسي (Phase 3.6.4 — أرقام مجمعة فقط) ═══════════════
//
// 🚫 لا تُسجَّل هنا نصوص رسائل الطلاب أو أسماؤهم أو أي محتوى حساس —
//    معرفات مجالات وأرقام فقط. بلا كتابة في أي جدول جديد (in-memory).

export interface AdaptiveOutcome {
  /** معرف المجال المحسوم — null = تدريس عام. */
  domain: string | null;
  /** مصدر الحسم: explicit_subject / lesson_context / message_signals / none. */
  domainSource: string;
  /** هل فُعّل توجيه المستوى؟ */
  levelDirective: boolean;
  /** هل فُعّل توجيه الشكر/التأكيد؟ */
  feedbackDirective: boolean;
  /**
   * Phase 9 (S5) — نطاق الإتقان المحسوم للرسالة (basics/weak/reinforce/
   * challenge/unknown — معرف نطاق فقط، اختياري). لا يُسجَّل اسم موضوع ولا
   * أي محتوى — أرقام مجمعة فقط.
   */
  masteryBand?: string | null;
  /**
   * Phase 9 (S5) — نوع الدليل المقيَّد بالرسالة/الجلسة (diagnostic/exam/
   * lesson_quiz/chat_quiz/coding_exercise — معرف فقط، اختياري).
   * ⚠️ لا يوجد نوع «understood»: تأكيد الفهم («فهمت») ليس دليلًا إطلاقًا —
   * قرار isUnderstoodMessage (استثناء النفي) باقٍ ويظل خارج أي دليل.
   */
  evidenceType?: string | null;
}

export interface AdaptiveStats {
  total: number;
  domainResolved: number;
  domainNull: number;
  /** عدد الرسائل لكل مصدر حسم. */
  domainBySource: Record<string, number>;
  /** عدد مرات تفعيل كل مجال (بالمعرف — بلا أي محتوى رسائل). */
  domainActivations: Record<string, number>;
  levelDirectiveActive: number;
  feedbackDirectiveActive: number;
  /**
   * Phase 9 (S5) — توزيع الرسائل على نطاقات الإتقان (معرفات نطاقات وأرقام
   * فقط — بلا أسماء مواضيع ولا أي محتوى شخصي).
   */
  masteryBandCounts: Record<string, number>;
  /** Phase 9 (S5) — عدد الرسائل/الأدلة لكل evidence_type (معرفات فقط). */
  evidenceByType: Record<string, number>;
}

const adaptiveStats: AdaptiveStats = {
  total: 0,
  domainResolved: 0,
  domainNull: 0,
  domainBySource: {},
  domainActivations: {},
  levelDirectiveActive: 0,
  feedbackDirectiveActive: 0,
  masteryBandCounts: {},
  evidenceByType: {},
};

export function recordAdaptiveOutcome(outcome: AdaptiveOutcome): void {
  adaptiveStats.total += 1;
  if (outcome.domain) {
    adaptiveStats.domainResolved += 1;
    adaptiveStats.domainActivations[outcome.domain] =
      (adaptiveStats.domainActivations[outcome.domain] ?? 0) + 1;
  } else {
    adaptiveStats.domainNull += 1;
  }
  adaptiveStats.domainBySource[outcome.domainSource] =
    (adaptiveStats.domainBySource[outcome.domainSource] ?? 0) + 1;
  if (outcome.levelDirective) adaptiveStats.levelDirectiveActive += 1;
  if (outcome.feedbackDirective) adaptiveStats.feedbackDirectiveActive += 1;
  // Phase 9 (S5) — عدادات الإتقان والأدلة: معرفات وأرقام فقط. القيمة تُقبل
  // فقط إن كانت نصًا قصيرًا محصورًا بالحروف/الشرطة/الشرطة السفلية (معرف،
  // ليس محتوى) — أي شيء آخر يُتجاهل صمتًا.
  if (typeof outcome.masteryBand === "string" && /^[a-z_-]{1,20}$/.test(outcome.masteryBand)) {
    adaptiveStats.masteryBandCounts[outcome.masteryBand] =
      (adaptiveStats.masteryBandCounts[outcome.masteryBand] ?? 0) + 1;
  }
  if (typeof outcome.evidenceType === "string" && /^[a-z_]{1,24}$/.test(outcome.evidenceType)) {
    adaptiveStats.evidenceByType[outcome.evidenceType] =
      (adaptiveStats.evidenceByType[outcome.evidenceType] ?? 0) + 1;
  }
}

export function getAdaptiveStats(): AdaptiveStats {
  return {
    ...adaptiveStats,
    domainBySource: { ...adaptiveStats.domainBySource },
    domainActivations: { ...adaptiveStats.domainActivations },
    masteryBandCounts: { ...adaptiveStats.masteryBandCounts },
    evidenceByType: { ...adaptiveStats.evidenceByType },
  };
}

export function resetAdaptiveStats(): void {
  adaptiveStats.total = 0;
  adaptiveStats.domainResolved = 0;
  adaptiveStats.domainNull = 0;
  adaptiveStats.domainBySource = {};
  adaptiveStats.domainActivations = {};
  adaptiveStats.levelDirectiveActive = 0;
  adaptiveStats.feedbackDirectiveActive = 0;
  adaptiveStats.masteryBandCounts = {};
  adaptiveStats.evidenceByType = {};
}

// ═══════════════════ أمان إشارات المصدر ═══════════════════

/** صيغة UUID — إشارة المصدر من العميل لازم تعدّيها قبل ما تلمس قاعدة البيانات. */
const UUID_LIKE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * ينظّف إشارة المصدر القادمة من العميل (غير موثوقة):
 * sourceId لازم UUID — sourceFamily محصور بقيمتين — sourceTitle يُهمل تمامًا
 * (قرار المستخدم #2: لا نثق في أي بيانات مصدر قادمة من العميل).
 */
export function sanitizeActiveSourceHint(hint: {
  activeSourceId?: unknown;
  activeSourceFamily?: unknown;
}): { activeSourceId: string | null; activeSourceFamily: "lecture" | "material" | null } {
  const id = typeof hint.activeSourceId === "string" ? hint.activeSourceId.trim() : "";
  const family = hint.activeSourceFamily === "lecture" || hint.activeSourceFamily === "material" ? hint.activeSourceFamily : null;
  const validId = UUID_LIKE_RE.test(id) ? id : null;
  // العائلة بدون id صالح لا تُقبل — إشارة ناقصة مش إشارة.
  return { activeSourceId: validId && family ? validId : null, activeSourceFamily: validId && family ? family : null };
}

export { INTENT_FAMILIES };
