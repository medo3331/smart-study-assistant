/**
 * lib/lesson/whiteboard/ruled.ts — سطور الدفتر على خلفية السبورة (P-writing).
 *
 * السبورة بتفضل «دفتر»: خطوط أفقية خفيفة كل 56 بكسل، بتتحرك مع الكاميرا
 * (إحداثيات العالم) فالكلام بيبان مكتوب على سطور زي النوتة.
 * الدالة نقية — بترجّع إحداثيات الخطوط فقط، والـ renderer هو اللي يرسمها
 * (SVG في العارض/TSD، canvas في فيديو التصدير).
 */

import { WHITEBOARD_H } from "./types";

/** المسافة بين سطر وسطر — نفس إيقاع الكتابة المريحة. */
export const RULED_LINE_GAP = 56;
/** أول سطر من أعلى البورد. */
export const RULED_LINE_FIRST_Y = 40;

export type RuledLine = { x1: number; y1: number; x2: number; y2: number };

/**
 * خطوط السطور لعرض عالم معين — كل فصل منطقة WHITEBOARD_W فالعالم
 * بيتोसّع مع عدد الفصول، والخطوط بتغطي العالم كله.
 */
export function ruledLinesFor(worldWidth: number, height: number = WHITEBOARD_H): RuledLine[] {
  const lines: RuledLine[] = [];
  for (let y = RULED_LINE_FIRST_Y; y < height; y += RULED_LINE_GAP) {
    lines.push({ x1: 0, y1: y, x2: worldWidth, y2: y });
  }
  return lines;
}

/** عرض النص التقريبي — نفس معادلة العارض (0.62 × حجم الخط × عدد الحروف). */
export function approximateTextWidth(text: string, fontSize: number): number {
  return Math.min(980, text.length * fontSize * 0.62 + 16);
}

/**
 * ✍️ وحدات الكتابة — العربي **بالكلمة** (حرف بحرف بيقطع تشكيله العربي)،
 * واللاتيني **بالحرف**. `space: true` معناها السياقة بمسافة بعد الوحدة.
 */
export function writingUnits(text: string): { text: string; space: boolean }[] {
  const arabic = (text.match(/[\u0600-\u06FF]/g) ?? []).length;
  if (arabic > text.length * 0.3) {
    const words = text.split(" ").filter((w) => w.length > 0);
    return words.map((w, i) => ({ text: w, space: i < words.length - 1 }));
  }
  return text.split("").map((ch) => ({ text: ch, space: false }));
}
