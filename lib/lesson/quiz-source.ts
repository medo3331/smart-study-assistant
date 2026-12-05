/* ══════════════════════════════════════════════════════════════════
   lib/lesson/quiz-source.ts — مصدر أسئلة كويز الدرس
   الكويز بيتولّد من **شرح الدرس الفعلي المخزَّن** مش من الاسم بس:
     ١) شرح المحاضرة وحدة وحدة (unit_explanations — cited أو نص) — الأولوية.
     ٢) الشرح على مستوى الدرس (explanation jsonb / cited_explanation).
   أي شكل تالف أو فاضي ⇒ نص فاضي بصدق (المولّد يرجع لمعرفة الموضوع).
   ══════════════════════════════════════════════════════════════════ */

import { citedToText } from "@/lib/lesson/cited-derive";
import { readUnitExplanations } from "@/lib/lesson/unit-explanations";

/** أقصى حروف لسياق الشرح في برومبت الكويز (نفس سقف التلخيص). */
export const MAX_QUIZ_SOURCE_CHARS = 12_000;

/** أقصى حروف لكل وحدة في السياق — الشرح الواحد ممكن يطول، السقف بيمنع حمول. */
export const MAX_QUIZ_UNIT_ENTRY_CHARS = 1_600;

export type QuizSourceInput = {
  /** عمود explanation (jsonb — أوضاع كنصوص أو شكل قديم). */
  explanation?: unknown;
  /** عمود cited_explanation (jsonb). */
  citedExplanation?: unknown;
  /** عمود unit_explanations (jsonb — شروح الشرائح/الوحدات). */
  unitExplanations?: unknown;
};

/** حروف الفصل بين الأجزاء — المولّد بيحترم الـ fence دي كحدود المحتوى. */
export const QUIZ_SOURCE_FENCE = "════";

/** استخراج نص الشرح من قيمة explanation/ cited غير معروفة الشكل — best-effort. */
function explanationValueToText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  // الشكل المعتمد: أوضاع كنصوص + مفاتيح إصدارات كمصفوفات (بتتتجاهل تلقائيًا).
  const modes = Object.entries(value as Record<string, unknown>)
    .filter(([k, v]) => typeof v === "string" && v.trim() && !k.includes("__"))
    .map(([, v]) => (v as string).trim());
  return modes.join("\n\n");
}

/**
 * buildQuizSourceText — نص الشرح اللي بيتغذّي عليه مولّد الكويز.
 * الطبقات بالترتيب: شروح الوحدات (شرائح المحاضرة) ثم الشرح على مستوى الدرس.
 * كل وحدة بتتوصف بـ «شريحة N» عشان الأسئلة تقدر تشير لمصدرها.
 */
export function buildQuizSourceText(input: QuizSourceInput): string {
  const parts: string[] = [];

  // ١) شروح الوحدات — شرح المحاضرة شريحة بشريحة (المصدر الأساسي).
  const store = readUnitExplanations(input.unitExplanations);
  const unitNumbers = Object.keys(store).sort((a, b) => Number(a) - Number(b));
  for (const unitNumber of unitNumbers) {
    for (const entry of Object.values(store[unitNumber] ?? {})) {
      const text = (entry?.cited ? citedToText(entry.cited) : entry?.text ?? "").trim();
      if (!text) continue;
      parts.push(`【شريحة ${unitNumber}】\n${text.slice(0, MAX_QUIZ_UNIT_ENTRY_CHARS)}`);
    }
  }

  // ٢) الشرح على مستوى الدرس (لو مفيش وحدات أو كامل للسقف).
  const lessonLevel = [
    explanationValueToText(input.explanation),
    (() => {
      const cited = input.citedExplanation;
      if (!cited || typeof cited !== "object" || Array.isArray(cited)) return "";
      const text = citedToText(cited as Parameters<typeof citedToText>[0]);
      return text.trim();
    })(),
  ]
    .filter((t) => t)
    .join("\n\n");
  if (lessonLevel) parts.push(lessonLevel);

  const joined = parts.join(`\n\n${QUIZ_SOURCE_FENCE}\n\n`);
  return joined.slice(0, MAX_QUIZ_SOURCE_CHARS);
}
