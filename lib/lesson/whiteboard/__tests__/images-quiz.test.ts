import { describe, it, expect } from "vitest";
import {
  parseWhiteboardLesson,
  readWhiteboardLesson,
  MAX_IMAGES_PER_LESSON,
} from "../types";
import { buildImageCatalog, sanitizeWhiteboardImages } from "../catalog";

// ---------------------------------------------------------------------------
// 🖼️ عنصر الصورة + 🧠 سؤال الفصل — ميزات السبورة الاحترافية
// ---------------------------------------------------------------------------

function lessonFrom(json: unknown) {
  return parseWhiteboardLesson(json);
}

describe("عنصر image — تحقق الصور من الملف الأصلي", () => {
  const baseChapter = (draws: unknown[]) => ({
    topic: "القلب",
    lang: "ar",
    chapters: [{ title: "مدخل", segments: [{ narration: "تعالوا نتتبع تدور الدم.", draws }] }],
  });

  it("image صالحة بتتعبد بالحدود المفروضة", () => {
    const lesson = lessonFrom(
      baseChapter([{ kind: "image", page: 3, x: 620, y: 90, w: 320, h: 240, label: "شكل ٣", cue: "تدور الدم" }])
    );
    const draw = lesson.chapters[0].segments[0].draws[0];
    expect(draw.kind).toBe("image");
    if (draw.kind === "image") {
      expect(draw.page).toBe(3);
      expect(draw.w).toBe(320);
    }
  });

  it("page غلط/ناقص ⇒ بيرجع لحد مقبول (تسامح مع الموديل)", () => {
    const lesson = lessonFrom(baseChapter([{ kind: "image", x: 0, y: 0, w: 300, h: 200 }]));
    const draw = lesson.chapters[0].segments[0].draws[0];
    expect(draw.kind).toBe("image");
    if (draw.kind === "image") expect(draw.page).toBe(1);
  });

  it("DRAW_KINDS فيها image", async () => {
    const { DRAW_KINDS } = await import("../types");
    expect(DRAW_KINDS).toContain("image");
  });

  it("sanitize: صورة بصفحة بره الكتالوج بتتشال", () => {
    const lesson = lessonFrom(
      baseChapter([
        { kind: "image", page: 7, x: 0, y: 0, w: 300, h: 200 },
        { kind: "rect", x: 10, y: 10, w: 100, h: 60 },
      ])
    );
    sanitizeWhiteboardImages(lesson, { fileId: "f1", pageCount: 10, pages: [{ page: 3, label: "صفحة ٣", hint: "" }] });
    expect(lesson.chapters[0].segments[0].draws).toHaveLength(1);
    expect(lesson.chapters[0].segments[0].draws[0].kind).toBe("rect");
  });

  it("sanitize: من غير كتالوج كل الصور بتتشال", () => {
    const lesson = lessonFrom(baseChapter([{ kind: "image", page: 2, x: 0, y: 0, w: 300, h: 200 }]));
    sanitizeWhiteboardImages(lesson, null);
    expect(lesson.chapters[0].segments[0].draws).toHaveLength(0);
  });

  it("sanitize: السقف ${MAX_IMAGES_PER_LESSON} صور للدرس كله", () => {
    const chapters = Array.from({ length: 6 }, (_, i) => ({
      title: `فصل ${i}`,
      segments: [{ narration: "نص.", draws: [{ kind: "image", page: 1, x: i * 10, y: 10, w: 200, h: 150 }] }],
    }));
    const lesson = lessonFrom({ topic: "ت", lang: "ar", chapters });
    const catalog = { fileId: "f", pageCount: 5, pages: [{ page: 1, label: "صفحة ١", hint: "" }] };
    sanitizeWhiteboardImages(lesson, catalog);
    const total = lesson.chapters.flatMap((c) => c.segments.flatMap((s) => s.draws.filter((d) => d.kind === "image")));
    expect(total).toHaveLength(MAX_IMAGES_PER_LESSON);
  });
});

describe("كتالوج الصور — ترشيح صفحات الملف الأصلي", () => {
  const material = {
    fileName: "embryo.pdf",
    kind: "pdf",
    pageCount: 12,
    uploadedAt: "2025-01-01T00:00:00Z",
    text: "نص",
    units: [
      { number: 1, label: "صفحة ١", text: "شرح نصي طويل جدًا ومفصل للفكرة الأساسية بلا أي إشارة لأشكال — ".repeat(6) },
      { number: 2, label: "صفحة ٢", text: "انظر الشكل ٣ توضيح الطبقات الجرثومية كما في المخطط." },
      { number: 3, label: "صفحة ٣", text: "قصير" },
      { number: 4, label: "صفحة ٤", text: "شرح نصي طويل ومتصل للفكرة بلا إشارات بصرية ولا إحالات — ".repeat(6) },
    ],
    unread: [],
  };

  it("بيرشّح صفحات الأشكال والصفحات القصيرة فقط — مع fileId", () => {
    const catalog = buildImageCatalog({ source_material: { ...material, fileId: "file-1" } });
    expect(catalog).not.toBeNull();
    expect(catalog!.fileId).toBe("file-1");
    expect(catalog!.pages.map((p) => p.page)).toEqual([2, 3]);
  });

  it("من غير fileId ⇒ null (القاعدة تمنع image)", () => {
    expect(buildImageCatalog({ source_material: material })).toBeNull();
    expect(buildImageCatalog(null)).toBeNull();
  });

  it("نص ملصوق (kind=text) ⇒ null", () => {
    expect(buildImageCatalog({ source_material: { ...material, kind: "text", fileId: "f" } })).toBeNull();
  });
});

describe("سؤال الفصل (quiz) — تحقق الأسئلة", () => {
  it("quiz صالح بيتقبل", () => {
    const lesson = parseWhiteboardLesson({
      topic: "ت",
      lang: "ar",
      chapters: [
        {
          title: "فصل",
          quiz: { question: "إيه وظيفة القلب؟", options: ["ضخ الدم", "التنفس", "", "التخليق"], answer: 0, explain: "بيضخ" },
          segments: [{ narration: "شرح.", draws: [] }],
        },
      ],
    });
    expect(lesson.chapters[0].quiz?.question).toBe("إيه وظيفة القلب؟");
    // الاختيار الفاضي اتنضف — بقا 3 اختيارات وanswer لسه صحيح
    expect(lesson.chapters[0].quiz?.options).toHaveLength(3);
    expect(lesson.chapters[0].quiz?.answer).toBe(0);
  });

  it("answer بره النطاق ⇒ السؤال كله يتساب (الفصل يشتغل من غيره)", () => {
    const lesson = parseWhiteboardLesson({
      topic: "ت",
      lang: "ar",
      chapters: [
        {
          title: "فصل",
          quiz: { question: "س؟", options: ["أ", "ب"], answer: 5 },
          segments: [{ narration: "شرح.", draws: [] }],
        },
      ],
    });
    expect(lesson.chapters[0].quiz).toBeUndefined();
  });

  it("درس قديم من غير quiz/imageFileId بيتقرى عادي", () => {
    const lesson = readWhiteboardLesson({
      topic: "ت",
      lang: "ar",
      chapters: [{ title: "فصل", segments: [{ narration: "شرح.", draws: [] }] }],
    });
    expect(lesson?.chapters).toHaveLength(1);
    expect(lesson?.chapters[0].quiz ?? null).toBeNull();
    expect(lesson?.imageFileId ?? null).toBeNull();
  });
});

describe("🎬 نمط الشرح المفصّل — التحكيم والتسعير", () => {
  it("deep mode بيتحقن في البرومبت كبلوك تحكيم + الجزء المستهدف", async () => {
    const { buildWhiteboardMessages } = await import("../generate");
    const messages = buildWhiteboardMessages({
      topic: "الطبقات الجرثومية",
      subject: "أحياء",
      slidesText: "سلايد 1: نص",
      contextText: "",
      lang: "ar",
      steer: { mode: "deep", focus: "الطبقات الجرثومية في الشريحة 4" },
    });
    const text = messages[1].content;
    expect(text).toContain("نمط مفصّل");
    expect(text).toContain("الطبقات الجرثومية في الشريحة 4");
  });

  it("النمط العادي مفيش فيه بلوك المفصّل", async () => {
    const { buildWhiteboardMessages } = await import("../generate");
    const messages = buildWhiteboardMessages({
      topic: "ت",
      subject: "م",
      slidesText: "سلايد 1: نص",
      contextText: "",
      lang: "ar",
      steer: { mode: "standard" },
    });
    expect(messages[1].content).not.toContain("نمط مفصّل");
  });

  it("التسعير: deep = 12 وفوق 3 و ai = 5", async () => {
    const { getCreditCost } = await import("@/lib/ai/credit-pricing");
    expect(getCreditCost("whiteboard")).toBe(3);
    expect(getCreditCost("whiteboard-ai")).toBe(5);
    expect(getCreditCost("whiteboard-deep")).toBe(12);
  });
});

describe("🎥 العالم الواسع + الترتيب ضد التراكب", () => {
  it("كل فصل ليه منطقة على البورد الواسع — offsetX = index × 1000", async () => {
    const { buildWhiteboardTimeline } = await import("../timeline");
    const { WHITEBOARD_W } = await import("../types");
    const lesson = {
      version: 1 as const,
      topic: "ت",
      lang: "ar" as const,
      chapters: [
        { title: "أ", segments: [{ narration: "شرح أول.", draws: [{ kind: "rect" as const, x: 10, y: 10, w: 100, h: 60 }] }] },
        { title: "ب", segments: [{ narration: "شرح تاني.", draws: [{ kind: "rect" as const, x: 10, y: 10, w: 100, h: 60 }] }] },
        { title: "ج", segments: [{ narration: "شرح تالت.", draws: [{ kind: "rect" as const, x: 10, y: 10, w: 100, h: 60 }] }] },
      ],
    };
    const timeline = buildWhiteboardTimeline(lesson);
    const offsets = timeline.chapters.map((c) => c.segments[0].draws[0].offsetX);
    expect(offsets).toEqual([0, WHITEBOARD_W, 2 * WHITEBOARD_W]);
  });

  it("الفصل المزدحم (≥5 كتل) بيتنظم في شبكة حتى لو مفيش تراكب فعلي", async () => {
    const { layoutWhiteboardLesson } = await import("../layout");
    // 6 مربعات كلها في نفس المكان تقريبًا (تشابك واضح) — لازم تتفك في صفوف.
    const draws = Array.from({ length: 6 }, (_, i) => ({ kind: "rect" as const, x: 100 + i, y: 100 + i, w: 150, h: 70 }));
    const lesson = {
      version: 1 as const,
      topic: "ت",
      lang: "ar" as const,
      chapters: [{ title: "فصل", segments: [{ narration: "نص.", draws }] }],
    };
    const laid = layoutWhiteboardLesson(lesson);
    const ys = new Set(laid.chapters[0].segments[0].draws.map((d) => (d.kind === "rect" ? d.y : -1)));
    // التوزيع الشبكي بيوزع على أكثر من صف — مش كلة فوق بعض.
    expect(ys.size).toBeGreaterThan(1);
  });
});
