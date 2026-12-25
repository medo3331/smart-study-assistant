/**
 * Exam Quality Gates — Phase 1 من منظومة Assessment Intelligence
 * ═══════════════════════════════════════════════════════════════════════
 * الوثيقة المرجعية: MAGICLY_ASSESSMENT_INTELLIGENCE_ARCHITECTURE_V1.md §6
 *
 * المبدأ الحاكم: **مش كل سؤال له اقتباس يبقى سؤالاً صحيحاً** — الوجود
 * منفصل عن الصحة. لذلك ثلاث بوابات متسلسلة لا يظهر سؤال إلا بعد اجتيازها:
 *
 *   G2 — تمركز المصدر (حتمي، بلا AI): الاقتباس الحرفي للسؤال موجود فعلاً
 *        في نص المصدر بعد التطبيع (تشكيل/مسافات/ترقيم). يمنع «الاقتباس
 *        المخترع» 100% لأنه مطابقة نصية على السيرفر.
 *   G3/G4 — دعم الإجابة والمشتتات (نداء تحقق واحد لكل عنصر): حكم AI صارم
 *        على «هل الاقتباس يدعم السؤال والإجابة فعلاً» + «هل الإجابة الصحيحة
 *        غير محل شك والمشتتات خاطئة بوضوح». فشل النداء ⇒ fail-open (لا
 *        نعاقب الطالب على عطل المزوّد) — يُسجَّل في gate_stats.
 *
 * ⚠️ **سياسة أمان الورقة (نفس فلسفة بنك الامتحانات الرسمي)**: مفتاح
 *    الإجابة **لا يُسحب من القاعدة أصلاً** لمسار الحل — الإسقاط
 *    (`stripExamQuestionForClient`) يُبنى الورقة الآمنة منه. القاعدة
 *    الذهبية في `app/api/exam-bank/questions/route.ts`: «never fetched,
 *    not filtered».
 *
 * ⚠️ **قرار معلن للمقالي**: `modelAnswer` و`rubric` يبقيان في نسخة الحل
 *    الآمنة — لأن التصحيح الذاتي (تصميم Phase 2 المعتمد) **يتطلب** إظهار
 *    الإجابة النموذجية للطالب بعد كتابة إجابته ليقيّم نفسه. المقالي بلا
 *    مفتاح موضوعي يحميه السيرفر، ودرجته ذاتية بالتصميم — فالتسريب هنا
 *    ضرورة UX لا ثغرة عدالة (آلي: MCQ/صح-خطأ مفاتيحهم لا تغادر السيرفر
 *    إطلاقاً).
 * ═══════════════════════════════════════════════════════════════════════
 */

import {
  expectArray,
  expectNumber,
  expectObject,
  rejectUnknownKeys,
} from "./structured";
import type { AiChatMessage } from "./types";
import type { ExamQuestion } from "./exam-review";

/* ═══════════════════ التطبيع ومطابقة الاقتباس (G2) ═══════════════════ */

/** أدنى طول (بعد التطبيع) لاقتباس يُعتبر استشهاداً ذا معنى. */
export const MIN_QUOTE_CHARS = 12;

/**
 * مفتاح مطابقة موحّد: حروف وأرقام ومسافات فقط — التشكيل والتطويل والترقيم
 * وأنواع المسافات تُمحى. نفس عائلة التطبيع المستخدمة في `dedupeQuestions`.
 */
export function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u0640\u064B-\u0652]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * G2 — هل الاقتباس موجود **حرفياً** في نص المصدر؟
 *
 * • يقبل اقتباساً مركّباً بعلامة «…»/«...» — كل جزء يجب أن يظهر بالترتيب.
 * • اقتباس أقصر من `MIN_QUOTE_CHARS` بعد التطبيع مرفوض (استشهاد بلا معنى).
 * • حتمي بالكامل — بلا أي نداء AI.
 */
export function quoteVerbatimInSource(quote: string, source: string): boolean {
  const cleanedQuote = normalizeForMatch(quote);
  if (cleanedQuote.length < MIN_QUOTE_CHARS) return false;
  const cleanedSource = normalizeForMatch(source);
  if (cleanedSource.length === 0) return false;

  // اقتباس مركّب: الأجزاء مفصولة بعلامة حذف (… أو ...).
  // ⚠️ التقسيم على النص **الخام** — التطبيع يمحو «…» نفسها (ليست حرفاً)،
  //    فلو قسّمنا بعد التطبيع لضاعت علامة الفصل واندمجت الأجزاء.
  const parts = quote
    .split(/\u2026|\.\.\./)
    .map((part) => normalizeForMatch(part))
    .filter((part) => part.length > 0);
  if (parts.length === 0) return false;

  let searchFrom = 0;
  for (const part of parts) {
    const found = cleanedSource.indexOf(part, searchFrom);
    if (found < 0) return false;
    searchFrom = found + part.length;
  }
  return true;
}

/* ═══════════════════ إسقاط الورقة الآمنة (لا مفتاح للعميل) ═══════════ */

/**
 * شكل السؤال الذي يصل **للعميل أثناء الحل** — بلا `correctAnswer` ولا
 * `explanation`. المقالي يحتفظ بـ`modelAnswer`/`rubric` (قرار التصحيح
 * الذاتي الموثَّق أعلاه).
 */
export type SafeExamQuestion =
  | { type: "mcq"; question: string; options: string[]; topic?: string; source_quote?: string }
  | { type: "true_false"; question: string; topic?: string; source_quote?: string }
  | {
      type: "essay";
      question: string;
      modelAnswer: string;
      rubric: string[];
      maxScore: 5;
      topic?: string;
      source_quote?: string;
    };

/** يبني نسخة الحل الآمنة من سؤال كامل — الحقول الحساسة **لا تُنسخ أصلاً**. */
export function stripExamQuestionForClient(question: ExamQuestion): SafeExamQuestion {
  const sourceQuote = typeof question.source_quote === "string" ? question.source_quote : undefined;
  const topic = typeof question.topic === "string" ? question.topic : undefined;
  const shared = {
    ...(topic ? { topic } : {}),
    ...(sourceQuote ? { source_quote: sourceQuote } : {}),
  };

  switch (question.type) {
    case "mcq":
      return {
        type: "mcq",
        question: question.question,
        options: [...question.options],
        ...shared,
      };
    case "true_false":
      return { type: "true_false", question: question.question, ...shared };
    case "essay":
      return {
        type: "essay",
        question: question.question,
        modelAnswer: question.modelAnswer,
        rubric: [...question.rubric],
        maxScore: 5,
        ...shared,
      };
  }
}

/** يبني نسخة المراجعة (بعد التسليم فقط) — السؤال الكامل كما هو. */
export function fullExamQuestionForReview(question: ExamQuestion): ExamQuestion {
  return question;
}

/* ═══════════════════ G3/G4 — نداء التحقق من الدعم ═══════════════════ */

/** حكم واحد على سؤال واحد — `i` هو ترتيب السؤال كما أُرسل للمدقق. */
export type SupportVerdict = { i: number; ok: boolean; reason?: string };

/** مدخلات نداء التحقق — شكل مختصر لكل سؤال. */
function verifyEntry(question: ExamQuestion, index: number): Record<string, unknown> {
  const entry: Record<string, unknown> = {
    i: index,
    type: question.type,
    question: question.question,
  };
  if (question.type === "mcq") {
    entry.options = question.options;
    entry.correct = question.options[question.correctAnswer];
  } else if (question.type === "true_false") {
    entry.correct = question.correct ? "صح" : "خطأ";
  } else {
    entry.model_answer = question.modelAnswer;
  }
  if (typeof question.source_quote === "string") entry.source_quote = question.source_quote;
  return entry;
}

/**
 * برومبت التحقق (G3/G4) — نداء **واحد** لكل عنصر امتحان (مهما كان عدد
 * الأسئلة) التزاماً بميزانية الجلسة. الحكم صارم: الشك يرفض.
 */
export function buildSupportVerifyMessages(input: {
  questions: readonly ExamQuestion[];
}): AiChatMessage[] {
  const entries = input.questions.map((question, index) => verifyEntry(question, index));
  return [
    {
      role: "system",
      content: [
        "أنت مدقّق جودة أسئلة امتحان صارم. لكل سؤال ستحصل على: نصه، خياراته (إن وجدت)، الإجابة الصحيحة، واقتباس حرفي من مصدر الدرس.",
        "",
        "مهمتك لكل سؤال — ارفض السؤال إذا تحقق أي مما يلي:",
        "1) الاقتباس لا يدعم السؤال أو الإجابة الصحيحة فعلاً (استنتاج غير مدعوم أو إجابة تحتاج معرفة خارج الاقتباس).",
        "2) الإجابة الصحيحة محل شك أو يمكن الجدال حولها.",
        "3) أحد الخيارات الخاطئة صحيح أو صحيح جزئياً (مشتت غير واضح).",
        "4) السؤال ملتبس أو صياغته تسمح بأكثر من تفسير للإجابة.",
        "",
        'اكتب JSON فقط بالشكل: {"results":[{"i":0,"ok":true},{"i":1,"ok":false,"reason":"سبب قصير"}]}',
        "— i هو رقم السؤال كما أعطيت لك بالضبط، وok=true يعني السؤال سليم ويُقبل.",
        "ممنوع أي مفتاح غير results و i و ok و reason، وممنوع أي نص خارج الـJSON.",
      ].join("\n"),
    },
    { role: "user", content: JSON.stringify({ questions: entries }) },
  ];
}

/**
 * تحليل رد المدقق — متساهل في الشكل (Array مباشر أو ظرف results) وصارم
 * في القيم. يرجّع `null` إذا كان الرد غير قابل للتحليل (المُستدعي يعاملها
 * fail-open ويُسجّلها في gate_stats).
 */
export function parseSupportVerdicts(raw: string, expected: number): SupportVerdict[] | null {
  const trimmed = raw.trim();
  const fenced = /^```[a-zA-Z]*\n([\s\S]*?)\n?```$/.exec(trimmed);
  let parsed: unknown;
  try {
    parsed = JSON.parse((fenced ? fenced[1] : trimmed).trim());
  } catch {
    return null;
  }

  let list: unknown;
  if (Array.isArray(parsed)) {
    list = parsed;
  } else if (parsed && typeof parsed === "object") {
    try {
      const root = expectObject(parsed);
      rejectUnknownKeys(root, ["results"], "verify root");
      list = expectArray(root.results);
    } catch {
      return null;
    }
  } else {
    return null;
  }

  if (!Array.isArray(list)) return null;

  const verdicts: SupportVerdict[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const record = item as Record<string, unknown>;
    try {
      rejectUnknownKeys(record, ["i", "ok", "reason"], "verdict");
      const i = expectNumber(record.i, "i");
      if (!Number.isInteger(i) || i < 0 || i >= expected) return null;
      if (typeof record.ok !== "boolean") return null;
      const reason = typeof record.reason === "string" ? record.reason.slice(0, 200) : undefined;
      verdicts.push({ i, ok: record.ok, ...(reason ? { reason } : {}) });
    } catch {
      return null;
    }
  }
  return verdicts;
}

/**
 * تطبيق الأحكام: السؤال بلا حكم (المدقق تجاهله) يُقبل — fail-open جزئي.
 * المرفوض صراحةً فقط هو الذي يُسقط.
 */
export function applySupportVerdicts<T extends ExamQuestion>(
  items: readonly T[],
  verdicts: readonly SupportVerdict[]
): { kept: T[]; rejected: number } {
  const rejectedIndexes = new Set(
    verdicts.filter((verdict) => !verdict.ok).map((verdict) => verdict.i)
  );
  const kept = items.filter((_, index) => !rejectedIndexes.has(index));
  return { kept, rejected: rejectedIndexes.size };
}

/* ═══════════════════ إحصاءات الـGates (القياس) ═══════════════════ */

/**
 * إحصاءات البوابات لعنصر واحد — تُخزَّن في `result_json.gate_stats` وتُحفظ
 * مع كل سؤال في `question_bank_items.gate_stats`. منها يُقاس مؤشرا
 * `Source Support Rate` و`Answer Accuracy` (وثيقة المعمارية §9).
 */
export type ExamGateStats = {
  mode: "source" | "general";
  /** أسئلة فُحص اقتباسها في G2. */
  quotes_checked: number;
  /** أسئلة سقطت في G2 (اقتباس مبتور/غير موجود/قصير). */
  quotes_rejected: number;
  /** أسئلة أُرسلت لنداء التحقق G3/G4. */
  support_checked: number;
  /** أسئلة رفضها المدقق صراحةً. */
  support_rejected: number;
  /** true ⇒ نداء التحقق فشل (مزوّد/تحليل) والحكم كان fail-open. */
  verify_call_failed: boolean;
};

export function emptyGateStats(mode: "source" | "general"): ExamGateStats {
  return {
    mode,
    quotes_checked: 0,
    quotes_rejected: 0,
    support_checked: 0,
    support_rejected: 0,
    verify_call_failed: false,
  };
}

/* ═══════════════════ مفاتيح مستبعدة (واجهة المراجعة) ═════════════════ */

/**
 * قراءة `metadata.excluded_keys` من الجلسة — مفاتيح الأسئلة التي استبعد
 * الطالب ورقتها في شاشة المراجعة قبل الحل (`"<ordinal>:<index>"`).
 * قيم فاسدة تُتجاهل بدل ما تكسر القراءة.
 */
export function readExcludedKeys(metadata: unknown): Set<string> {
  const excluded = new Set<string>();
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return excluded;
  const raw = (metadata as { excluded_keys?: unknown }).excluded_keys;
  if (!Array.isArray(raw)) return excluded;
  for (const value of raw) {
    if (typeof value === "string" && /^\d+:\d+$/.test(value) && excluded.size < 100) {
      excluded.add(value);
    }
  }
  return excluded;
}
