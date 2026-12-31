import { describe, expect, it } from "vitest";
import { buildWhiteboardTimeline, normalizeForCue } from "../timeline";
import type { WhiteboardLesson } from "../types";

describe("normalizeForCue — تزامن الـ cues مع الاختلافات الإملائية", () => {
  it("بيوحّد أشكال الألف ويزيل التشكيل", () => {
    expect(normalizeForCue("أحمد")).toBe(normalizeForCue("احمد"));
    expect(normalizeForCue("مُهمّ")).toBe(normalizeForCue("مهم"));
  });

  it("cue باختلاف همزة بيظبط التزامن حرفيًا", () => {
    const lesson: WhiteboardLesson = {
      version: 1,
      topic: "test",
      lang: "ar",
      chapters: [
        {
          title: "chip",
          segments: [
            {
              narration: "الذاكرة الرئيسية بتخزن البيانات بشكل مؤقت خلال العمل",
              draws: [
                { kind: "rect", x: 100, y: 100, w: 200, h: 90, label: "RAM", cue: "الذاكرة الرئيسیة" },
              ],
            },
          ],
        },
      ],
    };
    const timeline = buildWhiteboardTimeline(lesson);
    const seg = timeline.chapters[0].segments[0];
    // cue مطابق بعد التطبيع ⇒ العنصر بيتزمن عند موضع جمله في narration
    expect(seg.draws[0].start).toBe(seg.start);
  });
});
