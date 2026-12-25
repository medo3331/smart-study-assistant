/**
 * ✏️ تعديل السبورة — تحريك العناصر المرسومة (pure).
 *
 * العنصر بيتحرك بإزاحة (dx,dy) على إحداثيات العالم: كل نوع له إحداثيات
 * مختلفة (rect زاوية، ellipse مركز، text مركز، أسهم نقطتين...) — الدوال
 * هنا هي المصدر الوحيد لمنطق النقل، والعارض بيستدعيها وقت السحب.
 */
import { WHITEBOARD_H, WHITEBOARD_W, type DrawElement } from "./types";

/** نسخة العنصر متحركة بالإزاحة — الأصل ميتلمس (immutable). */
export function translateDraw(draw: DrawElement, dx: number, dy: number): DrawElement {
  const round = (n: number) => Math.round(n);
  switch (draw.kind) {
    case "rect":
    case "diamond":
    case "frame":
    case "icon":
    case "image":
      return { ...draw, x: round(draw.x + dx), y: round(draw.y + dy) };
    case "ellipse":
      return { ...draw, cx: round(draw.cx + dx), cy: round(draw.cy + dy) };
    case "text":
      return { ...draw, x: round(draw.x + dx), y: round(draw.y + dy) };
    case "arrow":
    case "line":
      return { ...draw, x1: round(draw.x1 + dx), y1: round(draw.y1 + dy), x2: round(draw.x2 + dx), y2: round(draw.y2 + dy) };
    case "curve":
      return {
        ...draw,
        x1: round(draw.x1 + dx),
        y1: round(draw.y1 + dy),
        cx: round(draw.cx + dx),
        cy: round(draw.cy + dy),
        x2: round(draw.x2 + dx),
        y2: round(draw.y2 + dy),
      };
  }
}

/** إبقاء العنصر جوه بورد منطقته (بعد النقل) — clamp لطيف مش رفض. */
export function clampDrawToBoard(draw: DrawElement, offsetX: number): DrawElement {
  const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
  switch (draw.kind) {
    case "rect":
    case "diamond":
    case "frame":
    case "icon":
    case "image":
      return {
        ...draw,
        x: clamp(draw.x, offsetX, offsetX + WHITEBOARD_W - 20),
        y: clamp(draw.y, 0, WHITEBOARD_H - 20),
      };
    case "ellipse":
      return {
        ...draw,
        cx: clamp(draw.cx, offsetX, offsetX + WHITEBOARD_W),
        cy: clamp(draw.cy, 0, WHITEBOARD_H),
      };
    case "text":
      return {
        ...draw,
        x: clamp(draw.x, offsetX, offsetX + WHITEBOARD_W),
        y: clamp(draw.y, 12, WHITEBOARD_H),
      };
    case "arrow":
    case "line":
      return {
        ...draw,
        x1: clamp(draw.x1, offsetX, offsetX + WHITEBOARD_W),
        x2: clamp(draw.x2, offsetX, offsetX + WHITEBOARD_W),
        y1: clamp(draw.y1, 0, WHITEBOARD_H),
        y2: clamp(draw.y2, 0, WHITEBOARD_H),
      };
    case "curve":
      return {
        ...draw,
        x1: clamp(draw.x1, offsetX, offsetX + WHITEBOARD_W),
        x2: clamp(draw.x2, offsetX, offsetX + WHITEBOARD_W),
        y1: clamp(draw.y1, 0, WHITEBOARD_H),
        y2: clamp(draw.y2, 0, WHITEBOARD_H),
        cx: clamp(draw.cx, offsetX, offsetX + WHITEBOARD_W),
        cy: clamp(draw.cy, 0, WHITEBOARD_H),
      };
  }
}

/** تحديث عنصر واحد في الدرس (نسخة جديدة كاملة — immutable، النوع بيتحفظ). */
export function replaceDraw<L extends WhiteboardLessonLike>(
  lesson: L,
  chapterIndex: number,
  segmentIndex: number,
  drawIndex: number,
  next: DrawElement
): L {
  return {
    ...lesson,
    chapters: lesson.chapters.map((ch, ci) => {
      if (ci !== chapterIndex) return ch;
      return {
        ...ch,
        segments: ch.segments.map((seg, si) => {
          if (si !== segmentIndex) return seg;
          return { ...seg, draws: seg.draws.map((d, di) => (di === drawIndex ? next : d)) };
        }),
      };
    }),
  };
}

/** شكل الدرس المطلوب للتعديل — عقد خفيف بدل استيراد النوع الكامل (يتجنّب دورات). */
export type WhiteboardLessonLike = {
  chapters: {
    title: string;
    segments: { narration: string; draws: DrawElement[] }[];
    source?: "lecture" | "files";
  }[];
};
