// lib/lesson/checkpoints.ts
//
// ✅ Checkpoints — أسئلة تحقق اختيارية بعد كل قسم (مش بوابة إكمال — قرار مقفول).
//
// تتولّد في **نداء AI واحد مجمّع** (سؤال لكل قسم من outline الدرس) وتتخزّن
// في `lesson_content.checkpoints` jsonb (عمود جاهز من db/119):
//   { items: [...], generatedAt }
// إجابة الطالب تتخزن على نفس السؤال (`answer` + `answeredAt`) — والإجابات
// الغلط بتغذّي نقاط التحسين في الـ Navigator (`lib/lesson/weaknesses.ts`).
//
// الملف **نقي** (pure) — قابل للاختبار مباشرة بـ vitest.

import { normalizeForMatch } from "@/lib/ai/lecture-intensive";

/** أقصى عدد أسئلة (قسم لكل سؤال — الأقسام الطويلة بتقتطع). */
export const MAX_CHECKPOINTS = 8;

/** أقل/أقصى عدد خيارات للسؤال. */
export const MIN_CHECKPOINT_OPTIONS = 3;
export const MAX_CHECKPOINT_OPTIONS = 4;

/** أقسام الدرس كما يرسلها الراوت (من extractOutline) — للربط بالمعرّفات. */
export type CheckpointSectionInput = { id: string; heading: string };

/** السؤال المخزَّن — شكله في `lesson_content.checkpoints.items`. */
export type StoredCheckpoint = {
  /** معرّف ثابت: `cp-<رقم القسم>` — يُستخدم في تسجيل الإجابة. */
  id: string;
  /** معرّف القسم من extractOutline (نفس anchor الـ Navigator). */
  sectionId: string;
  sectionHeading: string;
  question: string;
  options: string[];
  correctIndex: number;
  /** تلميح — مش الحل. */
  hint: string | null;
  /** إجابة الطالب (فهرس الخيار) — null = لسه ما إجابش. */
  answer: number | null;
  answeredAt: string | null;
};

/** قراءة الأسئلة المخزّنة — best-effort: أي شكل تالف ⇒ []. */
export function readCheckpoints(raw: unknown): StoredCheckpoint[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const list = (raw as { items?: unknown }).items;
  if (!Array.isArray(list)) return [];
  const out: StoredCheckpoint[] = [];
  for (const item of list.slice(0, MAX_CHECKPOINTS)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const cp = item as Record<string, unknown>;
    const question = typeof cp.question === "string" ? cp.question.trim().slice(0, 300) : "";
    const options = Array.isArray(cp.options)
      ? cp.options
          .filter((o): o is string => typeof o === "string" && o.trim().length > 0)
          .map((o) => o.trim().slice(0, 200))
      : [];
    const correctIndex = typeof cp.correctIndex === "number" && Number.isInteger(cp.correctIndex) ? cp.correctIndex : -1;
    if (!question || options.length < 2 || correctIndex < 0 || correctIndex >= options.length) continue;
    out.push({
      id: typeof cp.id === "string" && cp.id.trim() ? cp.id.trim().slice(0, 64) : `cp-${out.length}`,
      sectionId: typeof cp.sectionId === "string" ? cp.sectionId.slice(0, 120) : "",
      sectionHeading: typeof cp.sectionHeading === "string" ? cp.sectionHeading.slice(0, 200) : "",
      question,
      options,
      correctIndex,
      hint: typeof cp.hint === "string" && cp.hint.trim() ? cp.hint.trim().slice(0, 300) : null,
      answer: typeof cp.answer === "number" && Number.isInteger(cp.answer) && cp.answer >= 0 ? cp.answer : null,
      answeredAt: typeof cp.answeredAt === "string" ? cp.answeredAt : null,
    });
  }
  return out;
}

/**
 * تنقية رد الموديل — لازم كل سؤال يربط بقسم معروف من الأقسام المُرسلة،
 * والإجابة الصحيحة جوّه نطاق الخيارات. أقل من سؤال واحد ⇒ null.
 */
export function parseCheckpoints(
  raw: string,
  sections: CheckpointSectionInput[]
): StoredCheckpoint[] | null {
  let parsed: unknown;
  try {
    // الموديل ممكن يغلّف الـ JSON — بنلقط أول مصفوفة.
    const match = raw.match(/\[[\s\S]*\]/);
    if (!match) return null;
    parsed = JSON.parse(match[0]);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;

  const byId = new Map(sections.map((s) => [s.id, s]));
  const byHeading = new Map(sections.map((s) => [normalizeForMatch(s.heading), s]));
  const items: StoredCheckpoint[] = [];
  const usedSections = new Set<string>();

  for (const item of parsed.slice(0, MAX_CHECKPOINTS)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const cp = item as Record<string, unknown>;

    // الربط بالقسم: sectionId زي ما هو — أو heading بعد التطبيع (النقل الفوضوي).
    const sectionId = typeof cp.sectionId === "string" ? cp.sectionId.trim() : "";
    const section =
      (sectionId && byId.get(sectionId)) ||
      (typeof cp.heading === "string" ? byHeading.get(normalizeForMatch(cp.heading)) : undefined);
    if (!section || usedSections.has(section.id)) continue;

    const question = typeof cp.question === "string" ? cp.question.trim().slice(0, 300) : "";
    const options = Array.isArray(cp.options)
      ? cp.options
          .filter((o): o is string => typeof o === "string" && o.trim().length > 0)
          .map((o) => o.trim().slice(0, 200))
          .slice(0, MAX_CHECKPOINT_OPTIONS)
      : [];
    const correctIndex = typeof cp.correctIndex === "number" && Number.isInteger(cp.correctIndex) ? cp.correctIndex : -1;
    if (!question || options.length < Math.min(2, MIN_CHECKPOINT_OPTIONS) || correctIndex < 0 || correctIndex >= options.length) {
      continue;
    }

    usedSections.add(section.id);
    items.push({
      id: `cp-${section.id.replace(/^sec-/, "").slice(0, 40)}-${items.length}`,
      sectionId: section.id,
      sectionHeading: section.heading,
      question,
      options,
      correctIndex,
      hint: typeof cp.hint === "string" && cp.hint.trim() ? cp.hint.trim().slice(0, 300) : null,
      answer: null,
      answeredAt: null,
    });
  }

  return items.length > 0 ? items : null;
}

/** نص السؤال للعرض المختصر في نقاط التحسين — نفس شكل أسئلة الاختبار. */
export function checkpointQuestionText(cp: StoredCheckpoint): string {
  return cp.question;
}
