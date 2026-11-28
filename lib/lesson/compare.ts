// lib/lesson/compare.ts
//
// ⚖️ Compare Mode — «قارن بين X وY» — مقارنة منظمة بين مفهومين من الدرس.
//
// التوليد عبر action: "compare" جوّه /api/lesson-content — «ولّد مرة وخزّن»
// بكاش in-memory على السيرفر (نفس نمط convert_note — الناتج النهائي الدائم
// هو النوتة اللي الطالب يعتمدها عبر الـ postMessage الموجود).
//
// الملف نقّي (pure) — قابل للاختبار مباشرة بـ vitest.

import { normalizeForMatch } from "@/lib/ai/lecture-intensive";

/** حدود مفاهيم المقارنة. */
export const MAX_CONCEPT_CHARS = 120;
export const MIN_CONCEPT_CHARS = 2;
/** أقل طول مقبول للمقارنة المولّدة. */
export const MIN_COMPARISON_CHARS = 60;
/** أقصى طول للمقارنة المخزّنة/المعروضة. */
export const MAX_COMPARISON_CHARS = 6_000;

/** مفتاح ثابت للزوج (مرتّب أبجديًا بعد التطبيع) — «ولّد مرة» لأي ترتيب إدخال. */
export function comparePairKey(conceptA: string, conceptB: string): string {
  const a = normalizeForMatch(conceptA);
  const b = normalizeForMatch(conceptB);
  const [first, second] = [a, b].sort();
  return `${first}~${second}`;
}

/** تحقق مدخلات المقارنة — مفهومان مختلفان بعد التطبيع. */
export function validateCompareInput(
  conceptA: string,
  conceptB: string
): { ok: true; a: string; b: string } | { ok: false; error: string } {
  const a = conceptA.trim().slice(0, MAX_CONCEPT_CHARS);
  const b = conceptB.trim().slice(0, MAX_CONCEPT_CHARS);
  if (a.length < MIN_CONCEPT_CHARS || b.length < MIN_CONCEPT_CHARS) {
    return { ok: false, error: "اكتب المفهومين اللي عايز تقارن بينهم." };
  }
  if (normalizeForMatch(a) === normalizeForMatch(b)) {
    return { ok: false, error: "اختار مفهومين مختلفين — المقارنة بين نفس المفهوم ملهاش لازمة." };
  }
  return { ok: true, a, b };
}

/**
 * تنقية رد الموديل — المقارنة لازم تكون منظمة (جدول ماركداون أو عناوين
 * تشابه/اختلاف) وطولها منطقي. غير كده ⇒ null (مش بنعرض رد خام ملخبط).
 */
export function parseComparison(raw: string): string | null {
  const text = (raw ?? "").trim().slice(0, MAX_COMPARISON_CHARS);
  if (text.length < MIN_COMPARISON_CHARS) return null;
  const hasTable = text.split("\n").some((line) => line.trim().startsWith("|"));
  const hasSections = /(تشابه|اختلاف|متى تستخدم|أوجه)/.test(text);
  return hasTable || hasSections ? text : null;
}

/** برومبت المقارنة — نفس أسلوب SYSTEM_PROMPT (جدول + أقسام). */
export function buildComparePrompt(topic: string, subject: string, conceptA: string, conceptB: string): string {
  return (
    `في درس «${topic}» (مادة ${subject})، قارن بين المفهومين: «${conceptA}» و«${conceptB}».\n` +
    `اكتب مقارنة منظمة بالشكل ده بالظبط، بالعربي والمصطلحات التقنية بالإنجليزية:\n\n` +
    `**أوجه التشابه** — نقاط قصيرة\n` +
    `**أوجه الاختلاف** — جدول ماركداون (وجه المقارنة | ${conceptA} | ${conceptB})\n` +
    `**متى تستخدم كل واحد** — سطرين لكل مفهوم\n\n` +
    `التزم بمحتوى الدرس نفسه، ومن غير حشو.`
  );
}
