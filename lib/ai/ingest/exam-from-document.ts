/**
 * 📝 P5 — امتحان ذاتي من مستند الطالب بأدلة صفحات (Exam from Document).
 *
 * العقد:
 *   - كل سؤال **مولّد** (`origin: "generated"`) ولا بد يحمل `sourcePage`
 *     صفحة حقيقية من المستند — سؤال بلا مصدر صالح يُسقط، لا يُقبل.
 *   - الأسئلة من النص المفهرس فقط — لا اختراع خارج المحتوى.
 *   - التفريق بين «أسئلة مستخرجة من المحاضرة» و«مولّدة» يبدأ من هنا:
 *     كل سؤال يحمل origin — مسار الاستخراج الحرفي مرحلة لاحقة.
 *   - التصحيح دالة نقية (بلا AI ولا Credits) — تمرين ذاتي.
 *
 * دوال نقية — قابلة للاختبار بمعزل تام، وتعمل في العميل والسيرفر.
 */

export type ExamQuestionType = "mcq" | "truefalse";

export type ExamQuestion = {
  id: string;
  /** "extracted" = منقول حرفيًا من نص المحاضرة (مُتحقق لفظيًا)،
   *  "generated" = مولّد من المحتوى. */
  origin: "extracted" | "generated";
  type: ExamQuestionType;
  text: string;
  /** mcq فقط — truefalse بدون خيارات. */
  options: string[] | null;
  /** فهرس الإجابة الصحيحة (0-based؛ truefalse: 0=صح، 1=خطأ). */
  correct: number;
  sourcePages: number[];
};

export type GradedQuestion = {
  id: string;
  correct: boolean;
  givenAnswer: number | null;
  correctAnswer: number;
  /** صفحات المراجعة المقترحة عند الخطأ. */
  reviewPages: number[];
};

/* ─────────────────────────── البرومبث ─────────────────────────── */

export function buildDocumentExamPrompt(input: {
  title: string;
  /** نصوص الصفحات (النطاق المطلوب اختباره) — (رقم الصفحة، النص). */
  units: Array<{ page: number; text: string }>;
  count: number;
}): { system: string; prompt: string } {
  const system =
    "أنت مدرس أكاديمي دقيق تولّد أسئلة اختبار من المحتوى المُعطى فقط ولا تخترع أبدًا. " +
    "أجب بصيغة JSON صالحة فقط، بلا أي نص خارجها.";
  const pagesBlock = input.units
    .map((u) => `--- صفحة ${u.page} ---\n${u.text.slice(0, 6000)}`)
    .join("\n\n");
  const prompt =
    `المستند: «${input.title}».\n` +
    `ولّد ${input.count} سؤالًا تغطي الصفحات التالية بالتوزيع العادل، وكل سؤال يجب أن يكون قابلاً للإجابة من نص صفحته فقط.\n` +
    `\n${pagesBlock}\n\n` +
    `أعد JSON بالشكل التالي فقط:\n` +
    `{"questions":[{"type":"mcq","text":"نص السؤال","options":["أ","ب","ج","د"],"correct":0,"sourcePage":3}]}\n` +
    `القواعد:\n` +
    `- type: "mcq" (4 خيارات) أو "truefalse" (بدون options وcorrect: 0 صحيح أو 1 خطأ).\n` +
    `- sourcePage: رقم الصفحة التي يُستند إليها في السؤال — إلزامي وصحيح.\n` +
    `- correct: فهرس الخيار الصحيح (0-based).\n` +
    `- origin: "extracted" **فقط** لو نقلت سؤال امتحان موجود حرفيًا في نص الصفحة —
      واكتب نصّه كما هو في الملف. غير كده استخدم "generated".\n` +
    `- الأسئلة بالعربية، وواضحة، ومتنوعة في الصعوبة.\n` +
    `- لا تكرر سؤالًا، ولا تخترع معلومة من خارج الصفحات.`;
  return { system, prompt };
}

/** هاش قصير محلي لمكوّن refId — نفس الطلب = نفس المرجع (idempotency).
 *  بلا تبعيات Node — الوحدة تُستورد في العميل أيضًا (دوال التصحيح النقية). */
export function examScopeHash(scope: { count: number; page?: number }): string {
  const input = `${scope.page ?? 0}:${scope.count}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = ((h1 ^ c) * 0x01000193) >>> 0;
    h2 = ((h2 + c * (i + 1)) * 0x85ebca6b) >>> 0;
  }
  return (h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0")).slice(0, 8);
}

/* ─────────────────────────── التحليل ─────────────────────────── */

/** يستخرج أول JSON object من رد الموديل (يتحمّل أسوار كود أو نصًا زائدًا). */
function extractJson(reply: string): unknown {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(reply.slice(start, end + 1));
  } catch {
    return null;
  }
}

let questionSeq = 0;

/**
 * تطبيع النص العربي للمطابقة الحرفية: حذف التشكيل وتوحيد الألف والهمزة
 * والتاء المربوطة والياء، وضغط المسافات — كي لا يفشل التحقق لاختلاف شكلي.
 */
export function normalizeForMatch(text: string): string {
  return text
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "") // تشكيل + تطويل
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/[ىي]/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[«»"'(){}[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** هل السؤال موجود حرفيًا (بعد التطبيع) في نص صفحته؟ */
function isVerbatimOnPage(questionText: string, pageText: string): boolean {
  const q = normalizeForMatch(
    questionText.replace(/^\s*(?:س\s*\d+\s*[:.\-–]?|[Qq]\d+\s*[:.\-–]?)\s*/, ""),
  );
  if (q.length < 8) return false;
  return normalizeForMatch(pageText).includes(q);
}

/**
 * يحلل رد الموديل إلى أسئلة موثوقة:
 *   - يُسقط أي سؤال بمصدر خارج نطاق صفحات المستند (لا نسبة كاذبة).
 *   - "extracted" لا يُقبل إلا بتحقق لفظي: نص السؤال موجود فعلًا في نص
 *     صفحته (pageTexts) — وإلا يُخفَّض إلى "generated" بلا مطالبة كاذبة.
 *   - يُسقط الأسئلة الناقصة/المكررة، ويقيد العدد.
 */
export function parseDocumentExam(
  reply: string,
  validPages: Set<number>,
  maxQuestions: number,
  pageTexts?: Map<number, string>,
): ExamQuestion[] {
  const parsed = extractJson(reply) as
    | { questions?: unknown }
    | null;
  const raw = Array.isArray(parsed?.questions) ? parsed.questions : [];
  const questions: ExamQuestion[] = [];
  const seenTexts = new Set<string>();
  for (const item of raw) {
    if (questions.length >= maxQuestions) break;
    if (!item || typeof item !== "object") continue;
    const q = item as Record<string, unknown>;
    const text = typeof q.text === "string" ? q.text.trim() : "";
    const type = q.type === "truefalse" ? "truefalse" : q.type === "mcq" ? "mcq" : null;
    if (!text || !type || text.length < 8) continue;
    const key = text.replace(/\s+/g, "");
    if (seenTexts.has(key)) continue;
    const sourcePage = Number(q.sourcePage);
    if (!Number.isInteger(sourcePage) || !validPages.has(sourcePage)) continue;
    const correct = Number(q.correct);
    let options: string[] | null = null;
    if (type === "mcq") {
      if (!Array.isArray(q.options) || q.options.length < 2) continue;
      options = q.options.map((o) => String(o)).filter((o) => o.trim().length > 0);
      if (options.length < 2) continue;
      if (!Number.isInteger(correct) || correct < 0 || correct >= options.length) continue;
    } else {
      options = null;
      if (correct !== 0 && correct !== 1) continue;
    }
    // 📌 التحقق اللفظي: ادعاء "extracted" بلا دليل نصي ⇒ يُخفَّض بلا مطالبة كاذبة.
    const claimsExtracted = q.origin === "extracted";
    const origin: ExamQuestion["origin"] =
      claimsExtracted &&
      pageTexts !== undefined &&
      isVerbatimOnPage(text, pageTexts.get(sourcePage) ?? "")
        ? "extracted"
        : "generated";
    seenTexts.add(key);
    questions.push({
      id: `q${++questionSeq}-${Date.now().toString(36)}`,
      origin,
      type,
      text,
      options,
      correct,
      sourcePages: [sourcePage],
    });
  }
  return questions;
}

/* ─────────────────────────── التصحيح ─────────────────────────── */

/**
 * يصحح إجابات الطالب — دالة نقية بلا AI (تمرين ذاتي، لا Credits).
 * `answers` مفهرسة بترتيب الأسئلة: فهرس الخيار أو null (بلا إجابة).
 */
export function gradeExamAnswers(
  questions: ExamQuestion[],
  answers: Array<number | null>,
): { results: GradedQuestion[]; score: number; total: number; reviewPages: number[] } {
  const results: GradedQuestion[] = questions.map((q, i) => {
    const given = answers[i] ?? null;
    const isCorrect = given !== null && given === q.correct;
    return {
      id: q.id,
      correct: isCorrect,
      givenAnswer: given,
      correctAnswer: q.correct,
      reviewPages: isCorrect ? [] : q.sourcePages,
    };
  });
  const reviewPages = [...new Set(results.flatMap((r) => r.reviewPages))].sort(
    (a, b) => a - b,
  );
  return {
    results,
    score: results.filter((r) => r.correct).length,
    total: questions.length,
    reviewPages,
  };
}
