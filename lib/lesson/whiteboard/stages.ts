/**
 * تقسيم المصادر الطويلة لمراحل توليد — ضد ضغط السيرفر وحدود التوكنز.
 *
 * المشكلة: محاضرة ساعة أو ملف كبير نصّه 100 ألف حرف ماتقدرش تدخل برومبت
 * واحد (Groq المجاني = 8k tokens/دقيقة) — ولو اتقصّت، الطالب بياخد شرح
 * سطحي على أول صفحات بس.
 *
 * الحل: النص الكامل بيتقسم **مراحل** (كل مرحلة ≈ 4000 حرف عند حدود
 * الفصل/الفقرة) — كل مرحلة بتتولّد في نداء AI مستقل بسقف رد كامل،
 * والكلاينت بيدمج الفصول بالترتيب ويعرض شريط تقدم.
 *
 * التقسيم **deterministic** بالعمد: نداء المرحلة N بيعيد استخراج نفس
 * النص وتقسيمه بنفس الطريقة ويقرا المرحلة N — عشان الراوت stateless.
 */

import { slidesFromText, type WhiteboardSourceSlide } from "./sources";

/** أقصى عدد مراحل — 12 مرحلة × 4000 حرف = تغطية 48 ألف حرف من المادة. */
export const MAX_STAGES = 12;

/** أقصى طول لنص المرحلة الواحدة — بيملأ سلايدات البرومبت (8×500 حرف). */
export const STAGE_MAX_CHARS = 4_000;

export type WhiteboardStage = { title: string; text: string };

/** تقدير طول المرحلة المستهدفة — المرحلة الأخيرة بتاخد الباقي كله. */
function targetStageCount(textLength: number): number {
  return Math.min(MAX_STAGES, Math.max(1, Math.ceil(textLength / STAGE_MAX_CHARS)));
}

/**
 * تقسيم النص لمراحل — عند حدود الجمل/الفقرات (مش وسط كلمة).
 * نص أقصر من حد المرحلة ⇒ مرحلة واحدة (السلوك القديم بدون نداءات إضافية).
 */
export function splitIntoStages(raw: string, topic: string): WhiteboardStage[] {
  const text = raw.trim();
  if (!text) return [];
  const total = targetStageCount(text.length);
  if (total <= 1) {
    return [{ title: topic, text: text.slice(0, STAGE_MAX_CHARS) }];
  }

  /* مقاطع التقطيع: فقرات أولًا، والفقرة الطويلة بتنقسم عند نهايات الجمل. */
  const pieces: string[] = [];
  for (const paragraph of text.split(/\n{2,}/)) {
    const p = paragraph.trim();
    if (!p) continue;
    if (p.length <= STAGE_MAX_CHARS) {
      pieces.push(p);
      continue;
    }
    // فقرة طويلة (تفريغ محاضرة غالبًا سطر واحد) — تقطيع عند نهايات الجمل.
    const sentences = p.split(/(?<=[.؟!؛]|\n)\s+/);
    let buffer = "";
    for (const sentence of sentences) {
      if (buffer.length + sentence.length + 1 > STAGE_MAX_CHARS && buffer) {
        pieces.push(buffer.trim());
        buffer = "";
      }
      buffer += (buffer ? " " : "") + sentence;
    }
    if (buffer.trim()) pieces.push(buffer.trim());
  }

  /* حزم المقاطع في مراحل — كل مرحلة لحد STAGE_MAX_CHARS عند حدود
     المقاطع. لو عدّينا MAX_STAGES، المرحلة الأخيرة بتاخد الباقي كله
     (سلايداتها بتتحسب من أول 4000 حرف بس — تغطية المادة الأطول بيتحدد
     بسقف المراحل). */
  const stages: WhiteboardStage[] = [];
  let current = "";
  for (const piece of pieces) {
    const candidate = current ? `${current}\n\n${piece}` : piece;
    if (current && candidate.length > STAGE_MAX_CHARS) {
      if (stages.length === MAX_STAGES - 1) {
        // آخر مرحلة مسموحة — بتاخد الباقي كله ونقفل.
        current = candidate;
        break;
      }
      stages.push({ title: `${topic} — الجزء ${stages.length + 1}`, text: current });
      current = piece;
    } else {
      current = candidate;
    }
  }
  if (current.trim()) stages.push({ title: `${topic} — الجزء ${stages.length + 1}`, text: current });

  return stages.slice(0, MAX_STAGES);
}

/** سلايدات مرحلة واحدة — نفس خط sources.ts بس على نص المرحلة. */
export function slidesFromStage(
  stage: WhiteboardStage,
  index: number,
  total: number,
  topic: string,
  source: WhiteboardSourceSlide["source"]
): WhiteboardSourceSlide[] {
  const label = total > 1 ? `${topic} — الجزء ${index + 1} من ${total}` : topic;
  return slidesFromText(stage.text, label, source);
}
