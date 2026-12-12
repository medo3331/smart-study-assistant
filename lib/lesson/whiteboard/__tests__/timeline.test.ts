import { describe, expect, it } from "vitest";
import {
  buildWhiteboardTimeline,
  estimateSegmentSeconds,
  whiteboardStateAt,
  DRAW_ANIMATION_SECONDS,
} from "../timeline";
import type { WhiteboardLesson } from "../types";

const lesson: WhiteboardLesson = {
  version: 1,
  topic: "الدورة الدموية",
  lang: "ar",
  chapters: [
    {
      title: "المقدمة",
      segments: [
        {
          narration: "في وسط الصدر، القلب هو المضخة الرئيسية اللي بتدير الدم في الجسم كله",
          draws: [
            { kind: "ellipse", cx: 300, cy: 200, rx: 100, ry: 60, label: "القلب", cue: "القلب هو" },
            { kind: "arrow", x1: 400, y1: 200, x2: 600, y2: 200, cue: "بتدير الدم" },
          ],
        },
        {
          narration: "الدم بيخرج من البطين الأيسر لكل أنحاء الجسم",
          draws: [{ kind: "text", x: 700, y: 300, text: "جسم", cue: "لكل أنحاء الجسم" }],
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

describe("estimateSegmentSeconds", () => {
  it("بيحترم الحد الأدنى والأقصى", () => {
    expect(estimateSegmentSeconds("قصر")).toBeGreaterThanOrEqual(3);
    expect(estimateSegmentSeconds("ط".repeat(10_000))).toBeLessThanOrEqual(16);
  });

  it("النص الأطول بياخد وقت أطول", () => {
    const short = estimateSegmentSeconds("ا");
    const long = estimateSegmentSeconds("ا".repeat(200));
    expect(long).toBeGreaterThan(short);
  });
});

describe("buildWhiteboardTimeline", () => {
  it("التوقيت متسلسل ومتزايد — مفيش تداخل", () => {
    const tl = buildWhiteboardTimeline(lesson);
    expect(tl.chapters).toHaveLength(2);
    expect(tl.chapters[0].start).toBe(0);
    expect(tl.chapters[1].start).toBeGreaterThanOrEqual(tl.chapters[0].end);
    expect(tl.total).toBeGreaterThanOrEqual(tl.chapters[tl.chapters.length - 1].end);
  });

  it("المدة الصوتية الفعلية بتتحكم في طول الفصل", () => {
    const estimated = buildWhiteboardTimeline(lesson);
    const withAudio = buildWhiteboardTimeline(lesson, { audioDurations: [60, 20] });
    expect(withAudio.chapters[0].end - withAudio.chapters[0].start).toBeCloseTo(60, 5);
    expect(withAudio.chapters[1].end - withAudio.chapters[1].start).toBeCloseTo(20, 5);
    // الفصل الأول بنفس الديورشن التقديري لما الصوت null.
    const partial = buildWhiteboardTimeline(lesson, { audioDurations: [null, 20] });
    expect(partial.chapters[0].end).toBeCloseTo(estimated.chapters[0].end, 5);
  });

  it("التقسيم جوه الفصل الصوتي بالنسبة الحرفية", () => {
    const tl = buildWhiteboardTimeline(lesson, { audioDurations: [100] , });
    const [s1, s2] = tl.chapters[0].segments;
    const ratio = s1.narration.length / (s1.narration.length + s2.narration.length);
    expect(s1.end - s1.start).toBeCloseTo(100 * ratio, 5);
  });
});

describe("whiteboardStateAt — السبورة دالة في الزمن", () => {
  const tl = buildWhiteboardTimeline(lesson);

  it("عند t=0 مفيش حاجة ظاهرة", () => {
    const state = whiteboardStateAt(tl, 0);
    expect(state.visible).toHaveLength(0);
    expect(state.progress).toBe(0);
  });

  it("الظهور بيتبع ترتيب الـ cues مش ترتيب العناصر", () => {
    const chapter = tl.chapters[0];
    const segment = chapter.segments[0];
    // cue "بتدير الدم" جاية بعد "القلب هو" في النص ⇒ السهم يظهر بعد الشكل.
    const ellipse = segment.draws.find((d) => d.draw.kind === "ellipse")!;
    const arrow = segment.draws.find((d) => d.draw.kind === "arrow")!;
    expect(arrow.start).toBeGreaterThan(ellipse.start);
    // وعند لحظة ظهور الشكل بس، السهم لسه مش ظاهر.
    const state = whiteboardStateAt(tl, ellipse.start + 0.01);
    expect(state.visible.map((v) => v.draw)).toContainEqual(ellipse.draw);
    expect(state.visible.map((v) => v.draw)).not.toContainEqual(arrow.draw);
  });

  it("Seek لنفس اللحظة بيرجّع نفس الحالة بالظبط (Pause/Restart مجانًا)", () => {
    const t = tl.chapters[0].segments[1].start + 1.5;
    const a = whiteboardStateAt(tl, t);
    const b = whiteboardStateAt(tl, t);
    expect(a).toEqual(b);
  });

  it("نهاية الدرس فيها كل العناصر", () => {
    const state = whiteboardStateAt(tl, tl.total);
    expect(state.progress).toBe(1);
    const totalDraws = lesson.chapters.reduce(
      (sum, c) => sum + c.segments.reduce((s, seg) => s + seg.draws.length, 0),
      0
    );
    expect(state.visible).toHaveLength(totalDraws);
  });

  it("العنصر بيبقى في نافذة الرسم لمدة أنيميشنه", () => {
    const segment = tl.chapters[0].segments[0];
    const first = segment.draws[0];
    const mid = whiteboardStateAt(tl, first.start + DRAW_ANIMATION_SECONDS / 2);
    expect(mid.drawing?.draw).toEqual(first.draw);
    const after = whiteboardStateAt(tl, first.drawnAt + 0.1);
    expect(after.drawing?.draw).not.toEqual(first.draw);
  });

  it("السكتة بين الفصول بتحتفظ بآخر حالة مش بتمسح البورد", () => {
    const gapStart = tl.chapters[0].end;
    const state = whiteboardStateAt(tl, gapStart + 0.4);
    expect(state.visible.length).toBeGreaterThan(0);
    expect(state.chapterIndex).toBe(1);
  });
});
