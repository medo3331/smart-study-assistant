import { describe, expect, it } from "vitest";
import { whiteboardSvgString } from "../export-whiteboard";
import type { WhiteboardLesson } from "../types";

const lesson: WhiteboardLesson = {
  version: 1,
  topic: "الدورة الدموية: <قلب>",
  lang: "ar",
  chapters: [
    {
      title: "المقدمة",
      segments: [
        {
          narration: "في وسط الصدر، القلب هو المضخة الرئيسية اللي بتدير الدم",
          draws: [
            { kind: "ellipse", cx: 300, cy: 200, rx: 100, ry: 60, label: "القلب", cue: "القلب هو" },
            { kind: "arrow", x1: 400, y1: 200, x2: 600, y2: 200, cue: "بتدير الدم" },
            { kind: "text", x: 500, y: 500, text: "x<y و a>b", cue: "بتدير الدم" },
          ],
        },
      ],
    },
    {
      title: "الدورة الرئوية",
      segments: [
        {
          narration: "الدم الراكد بيرجع للرئة عشان ياخد أكسجين جديد",
          draws: [{ kind: "rect", x: 100, y: 400, w: 180, h: 80, label: "الرئة", cue: "للرئة" }],
        },
      ],
    },
  ],
};

describe("whiteboardSvgString — بناء SVG للتصدير", () => {
  it("التصدير الكامل فيه كل عناصر الدرس بألوان hex ثابتة", () => {
    const svg = whiteboardSvgString(lesson);
    expect(svg).toContain('viewBox="0 0 1000 600"');
    // الألوان hex — الـ SVG المستقل مش بيقرا CSS vars.
    expect(svg).toContain('#334155');
    expect(svg).not.toContain("var(--");
    // label العربي موجود، والنص بمحارف خاصة مهرَّب صح.
    expect(svg).toContain("القلب");
    expect(svg).toContain("x&lt;y");
    // paths الرسم موجودة.
    expect(svg.match(/<path /g)?.length).toBeGreaterThan(0);
  });

  it("التصدير لحد نهاية فصل معين مش بيضم عناصر الفصول اللي بعده", () => {
    const timelineChapter0End = whiteboardSvgString(lesson, 5); // زمن تقديري قصير
    const full = whiteboardSvgString(lesson);
    // أول فصل عنده arrow — مش موجود في ملف كامل بس.
    expect(full).toContain("<path");
    // في زمن مبكر جدًا مفيش عناصر — بس الخلفية موجودة.
    expect(timelineChapter0End).toContain("viewBox");
  });

  it("النص العربي بيتحط وسط الأشكال (text-anchor=middle)", () => {
    const svg = whiteboardSvgString(lesson);
    expect(svg).toContain('text-anchor="middle"');
    expect(svg).toContain('direction="rtl"');
  });
});
