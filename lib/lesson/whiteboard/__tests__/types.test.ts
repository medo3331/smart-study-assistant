import { describe, expect, it } from "vitest";
import { AiStructuredOutputError } from "@/lib/ai/structured";
import { parseWhiteboardLesson, readWhiteboardLesson } from "../types";

describe("parseWhiteboardLesson — بوابة مخرجات الموديل", () => {
  const valid = {
    topic: "التربيع",
    lang: "ar",
    chapters: [
      {
        title: "أساسيات",
        segments: [
          {
            narration: "التربيع هو ضرب العدد في نفسه",
            draws: [
              { kind: "text", x: 500, y: 100, text: "x²", cue: "التربيع هو" },
              { kind: "rect", x: 100, y: 200, w: 220, h: 90, label: "مربع", cue: "في نفسه" },
              { kind: "ellipse", cx: 700, cy: 300, rx: 100, ry: 60, cue: "غير موجودة في النص" },
            ],
          },
        ],
      },
    ],
  };

  it("الشكل الصحيح بيعدي زي ما هو", () => {
    const lesson = parseWhiteboardLesson(valid);
    expect(lesson.version).toBe(1);
    expect(lesson.chapters).toHaveLength(1);
    expect(lesson.chapters[0].segments[0].draws).toHaveLength(3);
  });

  it("الشكل المكسور أساسًا بيرمي — مفيش درس وهمي", () => {
    expect(() => parseWhiteboardLesson(null)).toThrow(AiStructuredOutputError);
    expect(() => parseWhiteboardLesson({})).toThrow(AiStructuredOutputError);
    expect(() => parseWhiteboardLesson({ topic: "x", chapters: [] })).toThrow(AiStructuredOutputError);
    expect(() => parseWhiteboardLesson({ topic: "x", chapters: [{ title: "فصل", segments: [] }] })).toThrow(
      AiStructuredOutputError
    );
  });

  it("الحدود بتتضبط — إحداثيات خارج البورد بتترجع جواه", () => {
    const lesson = parseWhiteboardLesson({
      ...valid,
      chapters: [
        {
          title: "فصل",
          segments: [
            {
              narration: "نص",
              draws: [
                { kind: "rect", x: -5000, y: 99999, w: 1, h: 1, label: "ضخم" },
                { kind: "text", x: 500, y: 300, text: "ط".repeat(500) },
              ],
            },
          ],
        },
      ],
    });
    const rect = lesson.chapters[0].segments[0].draws[0];
    if (rect.kind !== "rect") throw new Error("wrong kind");
    expect(rect.x).toBe(0);
    expect(rect.y).toBeLessThanOrEqual(600);
    const text = lesson.chapters[0].segments[0].draws[1];
    if (text.kind !== "text") throw new Error("wrong kind");
    expect(text.text.length).toBeLessThanOrEqual(80);
  });

  it("عنصر رسم مجهول بينساه والدرس يعدّي — تسامح في التفاصيل", () => {
    const lesson = parseWhiteboardLesson({
      ...valid,
      chapters: [
        {
          title: "فصل",
          segments: [{ narration: "نص", draws: [{ kind: "polygon" }, { kind: "text", x: 1, y: 2, text: "تمام" }] }],
        },
      ],
    });
    expect(lesson.chapters[0].segments[0].draws).toHaveLength(1);
  });

  it("readWhiteboardLesson — أي شكل تالف ⇒ null (للقراءة من الداتابيز)", () => {
    expect(readWhiteboardLesson(valid)).not.toBeNull();
    expect(readWhiteboardLesson("نص")).toBeNull();
    expect(readWhiteboardLesson({ broken: true })).toBeNull();
    expect(readWhiteboardLesson(null)).toBeNull();
  });

  it("audio metadata المخزَّنة بتتعدي، والشكل الغلط بينساه", () => {
    const withAudio = {
      ...valid,
      chapters: [
        {
          title: "فصل",
          segments: valid.chapters[0].segments,
          audio: { path: "whiteboard/u1/d1/ch0.mp3", format: "mp3", provider: "groq", generatedAt: "2026-01-01" },
        },
      ],
    };
    const lesson = readWhiteboardLesson(withAudio);
    expect(lesson?.chapters[0].audio?.path).toBe("whiteboard/u1/d1/ch0.mp3");

    // مسار بره whiteboard/ ⇒ يتجاهل — الفصل يشتغل صامت.
    const badPath = readWhiteboardLesson({
      ...withAudio,
      chapters: [{ ...withAudio.chapters[0], audio: { ...withAudio.chapters[0].audio, path: "etc/passwd" } }],
    });
    expect(badPath?.chapters[0].audio).toBeUndefined();
  });

  it("مصدر الفصل (lecture/files) بيتعدي، والقيمة الغلط بتتجاهل", () => {
    const withSource = readWhiteboardLesson({
      ...valid,
      chapters: [
        { ...valid.chapters[0], source: "lecture" },
      ],
    });
    expect(withSource?.chapters[0].source).toBe("lecture");

    const badSource = readWhiteboardLesson({
      ...valid,
      chapters: [{ ...valid.chapters[0], source: "youtube" }],
    });
    expect(badSource?.chapters[0].source).toBeUndefined();

    // درس قديم من غير source — شغال عادي.
    expect(readWhiteboardLesson(valid)?.chapters[0].source).toBeUndefined();
  });
});
