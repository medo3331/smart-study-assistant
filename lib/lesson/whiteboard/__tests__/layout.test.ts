import { describe, it, expect } from "vitest";
import { layoutWhiteboardLesson } from "../layout";
import type { DrawElement, WhiteboardChapter, WhiteboardLesson } from "../types";

/** تكديس واقعي: موديل نسى الإحداثيات — الكل fallback في منتصف البورد. */
function stackedChapter(): WhiteboardChapter {
  return {
    title: "دورة الدم",
    segments: [
      {
        narration: "القلب بيدفع الدم المؤكسج للجسم عبر الشريان الأورطي.",
        draws: [
          { kind: "icon", icon: "heart", x: 500, y: 300, w: 140, h: 140, label: "القلب", cue: "القلب" },
          { kind: "rect", x: 500, y: 300, w: 200, h: 90, label: "الأورطي", cue: "الأورطي" },
          { kind: "arrow", x1: 100, y1: 100, x2: 900, y2: 500, cue: "الدم" },
        ],
      },
      {
        narration: "الدم الراجع بيرجع بالأوردة للقلب تاني.",
        draws: [
          { kind: "text", x: 500, y: 300, text: "الأوردة", cue: "الأوردة" },
          { kind: "text", x: 500, y: 300, text: "الدم الراجع", cue: "الدم" },
        ],
      },
    ],
  };
}

function lessonOf(chapters: WhiteboardChapter[]): WhiteboardLesson {
  return { version: 1, topic: "الدورة الدموية", lang: "ar", chapters };
}

/** bbox كتلي لعنصر — نفس منطق الـ layout (تقريب مقبول للاختبار). */
function bbox(d: DrawElement): { x: number; y: number; w: number; h: number } {
  switch (d.kind) {
    case "rect":
    case "diamond":
    case "frame":
    case "icon":
      return { x: d.x, y: d.y, w: d.w, h: d.h };
    case "ellipse":
      return { x: d.cx - d.rx, y: d.cy - d.ry, w: d.rx * 2, h: d.ry * 2 };
    case "text": {
      const size = d.size ?? 26;
      return { x: d.x - 80, y: d.y - size, w: 160, h: size * 1.7 };
    }
    case "image":
      return { x: d.x, y: d.y, w: d.w, h: d.h };
    default:
      return { x: d.x1, y: d.y1, w: 0, h: 0 };
  }
}

function overlaps(a: ReturnType<typeof bbox>, b: ReturnType<typeof bbox>): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / Math.min(a.w * a.h || 1, b.w * b.h || 1);
}

describe("layout — الترتيب التلقائي ضد التكدس", () => {
  it("درس متكدس ⇒ عناصر كتلية من غير تداخلات كبيرة وكلها داخل البورد", () => {
    const result = layoutWhiteboardLesson(lessonOf([stackedChapter()]));
    const chapter = result.chapters[0];
    const blocks = chapter.segments.flatMap((s) => s.draws).filter((d) => d.kind !== "arrow" && d.kind !== "line" && d.kind !== "curve");

    for (const d of blocks) {
      const b = bbox(d);
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(1000);
      expect(b.y + b.h).toBeLessThanOrEqual(600);
    }
    for (let i = 0; i < blocks.length; i++) {
      for (let j = i + 1; j < blocks.length; j++) {
        expect(overlaps(bbox(blocks[i]), bbox(blocks[j]))).toBeLessThanOrEqual(0.4);
      }
    }
  });

  it("الأسهم تتحاك من جديد بين العناصر المتتالية — تدفق RTL", () => {
    const result = layoutWhiteboardLesson(lessonOf([stackedChapter()]));
    const draws = result.chapters[0].segments.flatMap((s) => s.draws);
    const arrow = draws.find((d): d is Extract<DrawElement, { kind: "arrow" }> => d.kind === "arrow");
    expect(arrow).toBeDefined();
    const heart = draws.find((d) => d.kind === "icon")!;
    const rect = draws.find((d) => d.kind === "rect")!;
    const hb = bbox(heart);
    const rb = bbox(rect);
    // القلب أول عنصر — السهم يوصله بالصندوق اللي بعده من أقرب حافة.
    expect(arrow!.x1).toBeGreaterThanOrEqual(hb.x - 2);
    expect(arrow!.x1).toBeLessThanOrEqual(hb.x + hb.w + 2);
    expect(arrow!.x2).toBeGreaterThanOrEqual(rb.x - 2);
    expect(arrow!.x2).toBeLessThanOrEqual(rb.x + rb.w + 2);
  });

  it("الدرس المرتب أصلًا بيمر بدون تغيير (idempotent)", () => {
    const clean: WhiteboardChapter = {
      title: "الفصل الأول",
      segments: [
        {
          narration: "شرح واضح.",
          draws: [
            { kind: "rect", x: 700, y: 100, w: 200, h: 90, label: "أ", cue: "شرح" },
            { kind: "rect", x: 300, y: 100, w: 200, h: 90, label: "ب", cue: "شرح" },
            { kind: "arrow", x1: 500, y1: 145, x2: 700, y2: 145, cue: "شرح" },
          ],
        },
      ],
    };
    const lesson = lessonOf([clean]);
    expect(layoutWhiteboardLesson(lesson)).toBe(lesson);
  });

  it("الاستنساخ — الدرس الأصلي ما بيتلمسش", () => {
    const original = lessonOf([stackedChapter()]);
    const snapshot = JSON.stringify(original);
    layoutWhiteboardLesson(original);
    expect(JSON.stringify(original)).toBe(snapshot);
  });
});
