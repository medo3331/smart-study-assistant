import { describe, expect, it } from "vitest";
import {
  readVersionLabel,
  readVersionLesson,
  rowToSummary,
  rowToDetail,
  buildVersionInsert,
  MAX_VERSION_LABEL_CHARS,
  type WhiteboardVersionRow,
} from "../versions";

/** درس صالح minimal للاختبارات. */
const validLesson = {
  version: 1 as const,
  topic: "التربيع",
  lang: "ar" as const,
  chapters: [
    {
      title: "أساسيات",
      segments: [
        {
          narration: "التربيع هو ضرب العدد في نفسه",
          draws: [{ kind: "text" as const, x: 500, y: 100, text: "x²" }],
        },
      ],
    },
  ],
};

describe("readVersionLabel", () => {
  it("بيرجّع null للـ null وغير النصوص", () => {
    expect(readVersionLabel(null)).toBeNull();
    expect(readVersionLabel(undefined)).toBeNull();
    expect(readVersionLabel(123)).toBeNull();
    expect(readVersionLabel({})).toBeNull();
    expect(readVersionLabel([])).toBeNull();
  });

  it("بيرجّع null للنص الفاضي أو المسافات فقط", () => {
    expect(readVersionLabel("")).toBeNull();
    expect(readVersionLabel("   ")).toBeNull();
  });

  it("بيقصّ النص لطول MAX_VERSION_LABEL_CHARS", () => {
    const long = "a".repeat(MAX_VERSION_LABEL_CHARS + 50);
    const result = readVersionLabel(long);
    expect(result).toHaveLength(MAX_VERSION_LABEL_CHARS);
  });

  it("بينقّي المسافات من الأطراف", () => {
    expect(readVersionLabel("  نسخة قبل التعديل  ")).toBe("نسخة قبل التعديل");
  });
});

describe("readVersionLesson", () => {
  it("بيرجّع null للـ null وغير الـ objects", () => {
    expect(readVersionLesson(null)).toBeNull();
    expect(readVersionLesson(undefined)).toBeNull();
    expect(readVersionLesson("string")).toBeNull();
    expect(readVersionLesson(123)).toBeNull();
    expect(readVersionLesson([])).toBeNull();
  });

  it("بيرجّع null لدرس بدون فصول", () => {
    expect(readVersionLesson({ topic: "x", chapters: [] })).toBeNull();
  });

  it("بيرجّع الـ lesson المنقّح للدرس الصالح", () => {
    const result = readVersionLesson(validLesson);
    expect(result).not.toBeNull();
    expect(result?.chapters).toHaveLength(1);
    expect(result?.topic).toBe("التربيع");
  });
});

describe("rowToSummary", () => {
  it("بيحوّل صف الدATABASE ل شكل الملخّص", () => {
    const row: WhiteboardVersionRow = {
      id: "uuid-1",
      user_id: "user-1",
      day_id: "day-1",
      label: "نسخة أولي",
      lesson: validLesson,
      created_at: "2026-12-16T10:00:00Z",
    };
    const summary = rowToSummary(row);
    expect(summary.id).toBe("uuid-1");
    expect(summary.label).toBe("نسخة أولي");
    expect(summary.created_at).toBe("2026-12-16T10:00:00Z");
    expect(summary.chapterCount).toBe(1);
  });

  it("بيحسب chapterCount = 0 لو الـ lesson تالف", () => {
    const row: WhiteboardVersionRow = {
      id: "uuid-2",
      user_id: "user-1",
      day_id: "day-1",
      label: null,
      lesson: { broken: true },
      created_at: "2026-12-16T10:00:00Z",
    };
    const summary = rowToSummary(row);
    expect(summary.chapterCount).toBe(0);
  });

  it("بيتعامل مع label = null", () => {
    const row: WhiteboardVersionRow = {
      id: "uuid-3",
      user_id: "user-1",
      day_id: "day-1",
      label: null,
      lesson: validLesson,
      created_at: "2026-12-16T10:00:00Z",
    };
    const summary = rowToSummary(row);
    expect(summary.label).toBeNull();
  });
});

describe("rowToDetail", () => {
  it("بيحوّل صف الدATABASE ل شكل الإصدار الكامل", () => {
    const row: WhiteboardVersionRow = {
      id: "uuid-1",
      user_id: "user-1",
      day_id: "day-1",
      label: "نسخة أولي",
      lesson: validLesson,
      created_at: "2026-12-16T10:00:00Z",
    };
    const detail = rowToDetail(row);
    expect(detail).not.toBeNull();
    expect(detail?.id).toBe("uuid-1");
    expect(detail?.label).toBe("نسخة أولي");
    expect(detail?.lesson.chapters).toHaveLength(1);
  });

  it("بيرجّع null لو الـ lesson تالف", () => {
    const row: WhiteboardVersionRow = {
      id: "uuid-2",
      user_id: "user-1",
      day_id: "day-1",
      label: null,
      lesson: null,
      created_at: "2026-12-16T10:00:00Z",
    };
    expect(rowToDetail(row)).toBeNull();
  });
});

describe("buildVersionInsert", () => {
  it("يبني جسم INSERT صالح", () => {
    const lesson = readVersionLesson(validLesson);
    expect(lesson).not.toBeNull();
    const insert = buildVersionInsert({
      userId: "user-1",
      dayId: "day-1",
      label: "نسخة",
      lesson: lesson!,
    });
    expect(insert).not.toBeNull();
    expect(insert?.user_id).toBe("user-1");
    expect(insert?.day_id).toBe("day-1");
    expect(insert?.label).toBe("نسخة");
  });

  it("بيرجّع null لو userId فاضي", () => {
    const lesson = readVersionLesson(validLesson)!;
    expect(buildVersionInsert({ userId: "", dayId: "day-1", label: null, lesson })).toBeNull();
  });

  it("بيرجّع null لو dayId فاضي", () => {
    const lesson = readVersionLesson(validLesson)!;
    expect(buildVersionInsert({ userId: "user-1", dayId: "", label: null, lesson })).toBeNull();
  });

  it("بيرجّع null لو الـ lesson فاضي من الفصول", () => {
    const insert = buildVersionInsert({
      userId: "user-1",
      dayId: "day-1",
      label: null,
      lesson: { version: 1, topic: "x", lang: "ar", chapters: [] },
    });
    expect(insert).toBeNull();
  });

  it("بيقبل label = null", () => {
    const lesson = readVersionLesson(validLesson)!;
    const insert = buildVersionInsert({ userId: "user-1", dayId: "day-1", label: null, lesson });
    expect(insert).not.toBeNull();
    expect(insert?.label).toBeNull();
  });
});
