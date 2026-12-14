import { describe, it, expect } from "vitest";
import {
  parseWhiteboardLesson,
  readWhiteboardLesson,
  MAX_ANNOTATIONS,
  MAX_ANNOTATION_POINTS,
  type WhiteboardLesson,
} from "../types";
import { translateDraw, clampDrawToBoard, replaceDraw } from "../edit";

// ---------------------------------------------------------------------------
// ✏️ تحرير السبورة — تحريك العناصر + الكتابة اليدوية (نوته)
// ---------------------------------------------------------------------------

function baseLesson(): WhiteboardLesson {
  return parseWhiteboardLesson({
    topic: "الألياف البصرية",
    lang: "ar",
    chapters: [
      {
        title: "مدخل",
        segments: [
          {
            narration: "تعالوا نتتبع مسار الضوء جوه الليفة.",
            draws: [
              { kind: "rect", x: 100, y: 80, w: 200, h: 90, label: "القلب core" },
              { kind: "ellipse", cx: 500, cy: 200, rx: 80, ry: 50, label: "الغلاف" },
              { kind: "arrow", x1: 320, y1: 125, x2: 420, y2: 200 },
            ],
          },
        ],
      },
    ],
  });
}

describe("translateDraw — تحريك كل أنواع العناصر", () => {
  it("rect/diamond/frame/icon/image بيتحركوا بزاويتهم", () => {
    const moved = translateDraw({ kind: "rect", x: 100, y: 80, w: 200, h: 90 }, 30, -20);
    expect(moved).toMatchObject({ kind: "rect", x: 130, y: 60, w: 200, h: 90 });
  });

  it("ellipse بيتحرك بمركزه", () => {
    const moved = translateDraw({ kind: "ellipse", cx: 500, cy: 200, rx: 80, ry: 50 }, 10, 10);
    expect(moved).toMatchObject({ kind: "ellipse", cx: 510, cy: 210, rx: 80, ry: 50 });
  });

  it("arrow/line بيتحركوا بالنقطتين", () => {
    const moved = translateDraw({ kind: "arrow", x1: 320, y1: 125, x2: 420, y2: 200 }, -20, 5);
    expect(moved).toMatchObject({ kind: "arrow", x1: 300, y1: 130, x2: 400, y2: 205 });
  });

  it("curve بيتحرك بالنقطتين ونقطة التحكم", () => {
    const moved = translateDraw(
      { kind: "curve", x1: 100, y1: 100, cx: 200, cy: 50, x2: 300, y2: 100 },
      5,
      5
    );
    expect(moved).toMatchObject({ kind: "curve", x1: 105, y1: 105, cx: 205, cy: 55, x2: 305, y2: 105 });
  });

  it("النقل immutable — الأصل ميتلمس", () => {
    const orig: WhiteboardLesson["chapters"][number]["segments"][number]["draws"][number] = {
      kind: "rect",
      x: 100,
      y: 80,
      w: 200,
      h: 90,
    };
    translateDraw(orig, 50, 50);
    expect(orig.x).toBe(100);
  });
});

describe("clampDrawToBoard — العنصر يفضل جوه بورد فصله", () => {
  const OFFSET = 1000; // بورد الفصل الثاني
  it("rect خارج البورد بيتسحب جوه", () => {
    const clamped = clampDrawToBoard({ kind: "rect", x: OFFSET - 200, y: -50, w: 100, h: 80 }, OFFSET);
    expect(clamped.kind).toBe("rect");
    if (clamped.kind !== "rect") return;
    expect(clamped.x).toBeGreaterThanOrEqual(OFFSET);
    expect(clamped.y).toBeGreaterThanOrEqual(0);
  });

  it("ellipse جوه البورد بيتقيد بالمركز", () => {
    const clamped = clampDrawToBoard({ kind: "ellipse", cx: OFFSET + 1200, cy: 700, rx: 50, ry: 40 }, OFFSET);
    expect(clamped.kind).toBe("ellipse");
    if (clamped.kind !== "ellipse") return;
    expect(clamped.cx).toBeLessThanOrEqual(OFFSET + 1000);
    expect(clamped.cy).toBeLessThanOrEqual(600);
  });
});

describe("replaceDraw — تحديث عنصر واحد في مكانه", () => {
  it("بيستبدل العنصر المطلوب بس والباقي زي ما هو", () => {
    const lesson = baseLesson();
    const next = { kind: "rect" as const, x: 1, y: 2, w: 3, h: 4 };
    const updated = replaceDraw(lesson, 0, 0, 0, next);
    expect(updated.chapters[0].segments[0].draws[0]).toEqual(next);
    expect(updated.chapters[0].segments[0].draws[1]).toEqual(lesson.chapters[0].segments[0].draws[1]);
    // الأصل سليم
    expect(lesson.chapters[0].segments[0].draws[0].kind).toBe("rect");
  });

  it("بيحافظ على باقي حقول الدرس (topic/version)", () => {
    const lesson = baseLesson();
    const updated = replaceDraw(lesson, 0, 0, 1, { kind: "text", x: 1, y: 2, text: "x" });
    expect(updated.topic).toBe(lesson.topic);
    expect(updated.version).toBe(1);
  });
});

describe("annotations — كتابة الطالب بتتعبد وتتحفظ", () => {
  it("خط صالح بيتقبل بلونه", () => {
    const lesson = parseWhiteboardLesson({
      topic: "ت",
      lang: "ar",
      chapters: [{ title: "ف", segments: [{ narration: "شرح كافي للسطر.", draws: [] }] }],
      annotations: [{ pts: [[10, 20], [30, 40], [50, 60]], color: "green" }],
    });
    expect(lesson.annotations).toEqual([{ pts: [[10, 20], [30, 40], [50, 60]], color: "green" }]);
  });

  it("لون غلط بينساه والنقطة بترند — تسامح آمن", () => {
    const lesson = readWhiteboardLesson({
      topic: "ت",
      lang: "ar",
      chapters: [{ title: "ف", segments: [{ narration: "شرح كافي للسطر.", draws: [] }] }],
      annotations: [{ pts: [[1, 1], [2, 2]], color: "neon" }],
    });
    expect(lesson?.annotations).toEqual([{ pts: [[1, 1], [2, 2]] }]);
  });

  it("خطوط أقل من نقطتين بتترفض", () => {
    const lesson = readWhiteboardLesson({
      topic: "ت",
      lang: "ar",
      chapters: [{ title: "ف", segments: [{ narration: "شرح كافي للسطر.", draws: [] }] }],
      annotations: [{ pts: [[1, 1]] }],
    });
    expect(lesson?.annotations).toBeUndefined();
  });

  it("الحد الأقصى للنقاط بيتفرد", () => {
    const pts: [number, number][] = Array.from({ length: MAX_ANNOTATION_POINTS + 50 }, (_, i) => [i, i]);
    const lesson = readWhiteboardLesson({
      topic: "ت",
      lang: "ar",
      chapters: [{ title: "ف", segments: [{ narration: "شرح كافي للسطر.", draws: [] }] }],
      annotations: [{ pts }],
    });
    expect(lesson?.annotations?.[0].pts.length).toBe(MAX_ANNOTATION_POINTS);
  });

  it("الحد الأقصى لعدد الخطوط بيتفرد", () => {
    const many = Array.from({ length: MAX_ANNOTATIONS + 10 }, () => ({ pts: [[0, 0], [9, 9]] }));
    const lesson = readWhiteboardLesson({
      topic: "ت",
      lang: "ar",
      chapters: [{ title: "ف", segments: [{ narration: "شرح كافي للسطر.", draws: [] }] }],
      annotations: many,
    });
    expect(lesson?.annotations?.length).toBe(MAX_ANNOTATIONS);
  });
});
