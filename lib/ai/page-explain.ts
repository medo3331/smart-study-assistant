/**
 * 📄 P4 — شرح صفحة واحدة من مستند بأدلة مُوثّقة (Page Explanation).
 *
 * العقد:
 *   - الشرح يُبنى **حصريًا** على نص الصفحة المفهرسة (knowledge_base) —
 *     لا يُرسل المستند كله، ولا يُختلق محتوى غير موجود.
 *   - الصفحة غير المقروءة (فارغة/فشل OCR/فشل الرؤية) ⇒ رفض صادق قبل
 *     أي حجز Credits — لا نداء مزوّد ولا خصم على محتوى غير موجود.
 *   - refId لكل (طالب × مستند × صفحة × سؤال) ⇒ إعادة المحاولة بنفس
 *     السؤال لا تخصم مرتين (idempotency عقد reserve_ai_credit)، وسؤال
 *     مختلف على نفس الصفحة = عملية مستقلة بحجزها الخاص.
 *
 * دوال نقية — لا Supabase ولا شبكة ⇒ قابلة للاختبار بمعزل تام.
 */

import { createHash } from "crypto";

/** أقصى طول لنص الصفحة المُرسل للموديل — صفحة واحدة لا تحتاج أكثر. */
const MAX_PAGE_PROMPT_CHARS = 8_000;

export type DocumentUnitsPage = { page: number; text: string; empty: boolean };

/** نتيجة تجهيز صفحة للشرح — إما جاهزة أو سبب رفض صادق. */
export type PageExplainPrep =
  | { ok: true; pageText: string; truncated: boolean }
  | { ok: false; reason: "PAGE_OUT_OF_RANGE" | "PAGE_UNREADABLE" };

/**
 * تجهيز صفحة محددة للشرح من وحدات المستند المفهرسة.
 * الصفحة خارج النطاق أو غير مقروءة ⇒ رفض صريح (لا اختراع).
 */
export function preparePageForExplain(
  units: DocumentUnitsPage[],
  page: number,
): PageExplainPrep {
  const unit = units.find((u) => u.page === page);
  if (!unit) return { ok: false, reason: "PAGE_OUT_OF_RANGE" };
  const text = unit.text.trim();
  if (unit.empty || text.length === 0) {
    return { ok: false, reason: "PAGE_UNREADABLE" };
  }
  const truncated = text.length > MAX_PAGE_PROMPT_CHARS;
  return {
    ok: true,
    pageText: truncated ? text.slice(0, MAX_PAGE_PROMPT_CHARS) : text,
    truncated,
  };
}

/** هاش قصير للسؤال — مكوّن refId (نفس السؤال = نفس المرجع = idempotency). */
export function questionRefHash(question: string): string {
  return createHash("sha256")
    .update(question.trim().toLowerCase())
    .digest("hex")
    .slice(0, 8);
}

/** مرجع الحجز: (طالب × مستند × صفحة × سؤال) — ثابت عبر إعادة المحاولة. */
export function explainRefId(
  userId: string,
  documentId: string,
  page: number,
  question: string,
): string {
  return `doc-explain:${userId}:${documentId}:${page}:${questionRefHash(question)}`;
}

/**
 * برومبث شرح الصفحة — صارم: الشرح من النص المعطى فقط، مع رقم الصفحة
 * كمصدر، وتوضيح صريح لأي شيء غير موجود في النص.
 */
export function buildPageExplainPrompt(input: {
  title: string;
  page: number;
  pageText: string;
  question?: string;
}): { system: string; prompt: string } {
  const system =
    "أنت مدرس أكاديمي دقيق. تشرح فقط المحتوى المُعطى من الصفحة ولا تخترع معلومات من خارجه أبدًا. " +
    "إذا كان النص ناقصًا أو غير واضح، قل ذلك بصراحة واشرح ما هو متاح فقط. أجب بالعربية بأسلوب تعليمي بسيط. " +
    "يجب أن تكون كل جملة في الشرح مدعومة بنص الصفحة — لا تضف حقائق خارجية.";
  const questionPart = input.question?.trim()
    ? `\n\nسؤال الطالب: ${input.question.trim()}`
    : "\n\nاشرح هذه الصفحة شرحًا تعليميًا واضحًا: الفكرة الرئيسة، المصطلحات المهمة، وأي أمثلة أو نقاط أساسية.";
  const prompt =
    `المستند: «${input.title}» — الصفحة ${input.page}.\n` +
    `مصدر الشرح الوحيد المسموح: نص هذه الصفحة أدناه. لا تستخدم أي معرفة خارجية.\n` +
    `\n--- نص الصفحة ${input.page} ---\n${input.pageText}\n--- نهاية نص الصفحة ---` +
    questionPart +
    `\n\nاختم إجابتك بسطر منفصل بالشكل: [المصدر: ${input.title} — صفحة ${input.page}]` +
    `\n\n⚠️ هام: تأكد من أن كل ادعاء في الشرح له نص داعم في الصفحة أعلاه. اذكر الأرقام أو المصطلحات الدقيقة إن وجدت.`;
  return { system, prompt };
}

/** استخراج سطر الاستشهاد من رد الموديل — للتحقق من الالتزام بالتوثيق. */
export function extractCitationLine(reply: string): string | null {
  const match = reply.match(/\[المصدر:[^\]]*\]/);
  return match ? match[0] : null;
}
