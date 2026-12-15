import { describe, expect, it } from "vitest";
import {
  buildFeedbackMessages,
  parseFeedbackResponse,
  serializeAnnotationsForTutor,
} from "../feedback";
import {
  parseWhiteboardLesson,
  type TutorOverlay,
  type WhiteboardAnnotation,
} from "../types";

describe("serializeAnnotationsForTutor", () => {
  it("بترقم كل عنصر بنفس ترتيبه — النصوص بنصها والخطوط بنقاط معاينة", () => {
    const annotations: WhiteboardAnnotation[] = [
      { pts: [[10, 20]], text: "x=5", color: "ink" },
      { pts: [[100, 100], [150, 140], [200, 100]], color: "accent" },
      { pts: [[300, 300], [400, 310]], width: 14, color: "amber" },
    ];
    const text = serializeAnnotationsForTutor(annotations);
    const lines = text.split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("0.");
    expect(lines[0]).toContain("x=5");
    expect(lines[1]).toContain("1.");
    expect(lines[1]).toContain("(100,100)");
    expect(lines[2]).toContain("2.");
    expect(lines[2]).toContain("تظليل");
  });

  it("بتقصّ الخطوط الطويلة لـ16 نقطة معاينة والسقف 120 عنصر", () => {
    const longPts: [number, number][] = Array.from({ length: 400 }, (_, i) => [i, i * 2] as [number, number]);
    const many: WhiteboardAnnotation[] = Array.from({ length: 130 }, () => ({
      pts: [[1, 1], [2, 2]] as [number, number][],
    }));
    const text = serializeAnnotationsForTutor([{ pts: longPts }, ...many]);
    const lines = text.split("\n");
    expect(lines[0].match(/\(\d+,\d+\)/g)).toHaveLength(16);
    expect(text).toContain("اتجاهل");
  });

  it("لوحة فاضية ⇒ نص فاضي", () => {
    expect(serializeAnnotationsForTutor([])).toBe("");
  });
});

describe("buildFeedbackMessages", () => {
  const base = {
    mode: "check" as const,
    topic: "دورة الدم",
    annotations: [{ pts: [[10, 10], [20, 20]] as [number, number][] }],
  };

  it("رسالتين: نظام بشخصية مدرّس ماجيك + مستخدم فيه الكتابة والوضع", () => {
    const msgs = buildFeedbackMessages(base);
    expect(msgs).toHaveLength(2);
    expect(msgs[0].role).toBe("system");
    expect(msgs[0].content).toContain("مدرّس ماجيك");
    expect(msgs[0].content).toContain("JSON فقط");
    expect(msgs[1].role).toBe("user");
    expect(msgs[1].content).toContain("دورة الدم");
    expect(msgs[1].content).toContain("(10,10)");
  });

  it("السؤال وعناوين الفصول بيدخلوا البرومبت — والوضع الامتحاني يطلب درجة", () => {
    const withAll = buildFeedbackMessages({
      ...base,
      question: "حل مسألة التفريغ",
      chapterTitles: ["القلب", "الأوردة"],
      mode: "exam_check",
    });
    expect(withAll[1].content).toContain("حل مسألة التفريغ");
    expect(withAll[1].content).toContain("القلب");
    expect(withAll[1].content).toContain("score");
    expect(withAll[1].content).toContain("امتحان");
  });

  it("وضع الفهم مش بيطلب score ولا strengths", () => {
    const msgs = buildFeedbackMessages({ ...base, mode: "understand" });
    expect(msgs[1].content).toContain("مفيش score");
  });

  it("🧠 التدريس التكيفي — نقاط الضعف السابقة بتتحقن كذاكرة مدرّس", () => {
    const msgs = buildFeedbackMessages({
      ...base,
      mode: "check",
      previousWeakSpots: ["الوحدات بتنساها", "اتجاه الإشارة في التفريغ"],
    });
    expect(msgs[1].content).toContain("ذاكرة الطالب");
    expect(msgs[1].content).toContain("الوحدات بتنساها");
    expect(msgs[1].content).toContain("اتجاه الإشارة في التفريغ");
    expect(msgs[1].content).toContain("تحسّن");
  });

  it("من غير نقاط ضعف سابقة — مفيش قسم ذاكرة في البرومبت", () => {
    const msgs = buildFeedbackMessages(base);
    expect(msgs[1].content).not.toContain("ذاكرة الطالب");
  });

  it("سقف الذاكرة 5 نقاط ضعف", () => {
    const msgs = buildFeedbackMessages({
      ...base,
      previousWeakSpots: ["١", "٢", "٣", "٤", "٥", "٦", "٧"],
    });
    const memorySection = (String(msgs[1].content).split("ذاكرة الطالب")[1] ?? "").split("\n\n")[0];
    expect(memorySection.match(/^- /gm)).toHaveLength(5);
  });
});

describe("parseFeedbackResponse", () => {
  it("رد JSON صالح ⇒ علامات ورسوم وتقرير متحققة", () => {
    const raw = JSON.stringify({
      commentary: "حلّك صح في الخطوة الأولى، بس نسيّت وحدة القياس.",
      marks: [
        { index: 0, verdict: "correct", note: "القانون مكتوب صح" },
        { index: 1, verdict: "wrong", note: "الناتج غلط" },
        { index: 2, verdict: "hint" },
      ],
      overlays: [
        { kind: "arrow", x1: 100, y1: 200, x2: 300, y2: 200, color: "red", label: "هنا" },
        { kind: "ellipse", cx: 500, cy: 300, rx: 90, ry: 50 },
        { kind: "rect", x: 400, y: 100, w: 180, h: 70, label: "الخطوة الناقصة" },
        { kind: "text", x: 600, y: 420, text: "v = 5 m/s" },
        { kind: "blob", x: 1 }, // تالف — يتخطاه
      ],
      strengths: ["فهمت الفكرة"],
      weakSpots: ["الوحدات"],
      score: 73.6,
    });
    const parsed = parseFeedbackResponse(raw);
    expect(parsed.commentary).toContain("وحدة القياس");
    expect(parsed.marks).toHaveLength(3);
    expect(parsed.marks[2]).toEqual({ index: 2, verdict: "hint" });
    expect(parsed.overlays).toHaveLength(4);
    expect(parsed.feedback.score).toBe(74);
    expect(parsed.feedback.strengths).toEqual(["فهمت الفكرة"]);
  });

  it("code fences بيتشالون — الرد المقفول بالفانس بيمر", () => {
    const raw = "```json\n" + JSON.stringify({ commentary: "تمام", marks: [] }) + "\n```";
    const parsed = parseFeedbackResponse(raw);
    expect(parsed.commentary).toBe("تمام");
    expect(parsed.marks).toEqual([]);
  });

  it("JSON مكسور أو commentary فاضي ⇒ خطأ", () => {
    expect(() => parseFeedbackResponse("not json at all")).toThrow();
    expect(() => parseFeedbackResponse(JSON.stringify({ commentary: "  ", marks: [] }))).toThrow();
  });

  it("السقوف: marks فوق 60 وoverlays فوق 12 بيتقصّوا", () => {
    const marks = Array.from({ length: 80 }, (_, i) => ({ index: i, verdict: "hint" }));
    const overlays = Array.from({ length: 20 }, () => ({ kind: "text", x: 5, y: 5, text: "أ" }));
    const parsed = parseFeedbackResponse(
      JSON.stringify({ commentary: "نص", marks, overlays })
    );
    expect(parsed.marks).toHaveLength(60);
    expect(parsed.overlays).toHaveLength(12);
  });
});

describe("types — ذاكرة اللوحة (tutorMarks/Overlays/Feedback) بتعيش في الدرس", () => {
  it("roundtrip: درس بعلامات ورسوم بيتحفظ وبيترجع زي ما هو", () => {
    const lesson = {
      version: 1,
      topic: "اختبار",
      lang: "ar",
      chapters: [
        {
          title: "فصل",
          segments: [{ narration: "شرح", draws: [{ kind: "text", x: 10, y: 10, text: "مرحبا" }] }],
        },
      ],
      annotations: [{ pts: [[1, 1], [2, 2]], color: "red", width: 14, text: "حل" }],
      tutorMarks: [{ index: 0, verdict: "correct", note: "أحسنت" }],
      tutorOverlays: [{ kind: "ellipse", cx: 100, cy: 100, rx: 40, ry: 30, color: "green" } as TutorOverlay],
      tutorFeedback: { commentary: "حل ممتاز", strengths: ["دقة"], weakSpots: [], score: 90 },
    };
    const parsed = parseWhiteboardLesson(lesson);
    expect(parsed.annotations).toHaveLength(1);
    expect(parsed.tutorMarks?.[0]).toEqual({ index: 0, verdict: "correct", note: "أحسنت" });
    expect(parsed.tutorOverlays?.[0]?.kind).toBe("ellipse");
    expect(parsed.tutorFeedback?.score).toBe(90);
    // roundtrip تاني من الـ parsed نفسه — الحفظ/القراءة مستقرين.
    const reparsed = parseWhiteboardLesson(parsed);
    expect(reparsed.tutorMarks?.[0].note).toBe("أحسنت");
  });

  it("توافق رجعي: درس قديم من غير علامات ⇒ الحقول undefined ومفيش crash", () => {
    const parsed = parseWhiteboardLesson({
      version: 1,
      topic: "قديم",
      lang: "ar",
      chapters: [{ title: "فصل", segments: [{ narration: "نص", draws: [] }] }],
    });
    expect(parsed.tutorMarks).toBeUndefined();
    expect(parsed.tutorOverlays).toBeUndefined();
    expect(parsed.tutorFeedback).toBeUndefined();
  });

  it("قيم التالفة بتتسامح: mark بindex سالب أو verdict غلط بينساه", () => {
    const parsed = parseWhiteboardLesson({
      version: 1,
      topic: "تالف",
      lang: "ar",
      chapters: [{ title: "فصل", segments: [{ narration: "نص", draws: [] }] }],
      tutorMarks: [
        { index: -1, verdict: "correct" },
        { index: 0, verdict: "maybe" },
        { index: 1, verdict: "hint", note: "نصيحة" },
      ],
      tutorOverlays: [{ kind: "rect", x: 10, y: 10, w: 2, h: 2 }],
      tutorFeedback: { score: 150 },
    });
    expect(parsed.tutorMarks).toEqual([{ index: 1, verdict: "hint", note: "نصيحة" }]);
    expect(parsed.tutorOverlays).toBeUndefined(); // rect أصغر من الحد
    expect(parsed.tutorFeedback).toBeUndefined(); // score بره 0-100
  });
});
