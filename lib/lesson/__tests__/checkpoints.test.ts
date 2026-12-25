import { describe, expect, it } from "vitest";

import {
  parseCheckpoints,
  readCheckpoints,
  MAX_CHECKPOINTS,
} from "@/lib/lesson/checkpoints";

const sections = [
  { id: "sec-0-تعريف", heading: "تعريف النظام" },
  { id: "sec-1-أمثلة", heading: "أمثلة محلولة" },
];

describe("parseCheckpoints", () => {
  it("سؤال لكل قسم بمعرّف ثابت", () => {
    const raw = JSON.stringify([
      {
        sectionId: "sec-0-تعريف",
        question: "إيه هو النظام؟",
        options: ["تحويل إشارة", "جهاز", "لا شيء"],
        correctIndex: 0,
        hint: "فكّر في المدخل والمخرج",
      },
      {
        sectionId: "sec-1-أمثلة",
        question: "المثال بيوضح إيه؟",
        options: ["تطبيق", "نظرية", "خطأ"],
        correctIndex: 1,
        hint: null,
      },
    ]);
    const items = parseCheckpoints(raw, sections);
    expect(items).not.toBeNull();
    expect(items!.length).toBe(2);
    expect(items![0].sectionId).toBe("sec-0-تعريف");
    expect(items![0].id).toContain("cp-");
    expect(items![0].answer).toBeNull();
    expect(items![1].hint).toBeNull();
  });

  it("بيربط القسم بالعنوان لو sectionId اتلخبط", () => {
    const raw = JSON.stringify([
      { heading: "تعريف النظام", question: "سؤال بالعنوان؟", options: ["أ", "ب", "ج"], correctIndex: 2 },
    ]);
    const items = parseCheckpoints(raw, sections);
    expect(items![0].sectionId).toBe("sec-0-تعريف");
  });

  it("سؤال لقسم غير معروف ⇒ مرفوض", () => {
    const raw = JSON.stringify([
      { sectionId: "sec-99-مش-موجود", question: "سؤال؟", options: ["أ", "ب", "ج"], correctIndex: 0 },
    ]);
    expect(parseCheckpoints(raw, sections)).toBeNull();
  });

  it("correctIndex بره نطاق الخيارات ⇒ مرفوض", () => {
    const raw = JSON.stringify([
      { sectionId: "sec-0-تعريف", question: "سؤال؟", options: ["أ", "ب", "ج"], correctIndex: 5 },
    ]);
    expect(parseCheckpoints(raw, sections)).toBeNull();
  });

  it("قسمين بنفس المعرّف ⇒ الأول بس يكسب", () => {
    const raw = JSON.stringify([
      { sectionId: "sec-0-تعريف", question: "أول؟", options: ["أ", "ب", "ج"], correctIndex: 0 },
      { sectionId: "sec-0-تعريف", question: "تاني؟", options: ["أ", "ب", "ج"], correctIndex: 0 },
    ]);
    const items = parseCheckpoints(raw, sections);
    expect(items!.length).toBe(1);
    expect(items![0].question).toBe("أول؟");
  });

  it("حد أقصى لعدد الأسئلة + رد مش JSON ⇒ null", () => {
    const many = Array.from({ length: 15 }, (_, i) => ({
      sectionId: sections[0].id,
      question: `سؤال ${i}`,
      options: ["أ", "ب", "ج"],
      correctIndex: 0,
    }));
    // المكرر بيتشال — فبنبني بمعرّفات وهمية عشان نقيس السقف بس.
    const fakeSections = many.map((_, i) => ({ id: `s${i}`, heading: `قسم ${i}` }));
    const distinct = many.map((item, i) => ({ ...item, sectionId: `s${i}` }));
    expect(parseCheckpoints(JSON.stringify(distinct), fakeSections)!.length).toBeLessThanOrEqual(MAX_CHECKPOINTS);
    expect(parseCheckpoints("مش json", sections)).toBeNull();
  });
});

describe("readCheckpoints", () => {
  it("أي شكل تالف ⇒ []", () => {
    expect(readCheckpoints(null)).toEqual([]);
    expect(readCheckpoints({})).toEqual([]);
    expect(readCheckpoints({ items: "مش مصفوفة" })).toEqual([]);
  });

  it("بيقرا الإجابات المسجلة وبيتجاهل السؤال التالف", () => {
    const items = readCheckpoints({
      items: [
        {
          id: "cp-1",
          sectionId: "sec-0-تعريف",
          sectionHeading: "تعريف النظام",
          question: "سؤال سليم؟",
          options: ["أ", "ب", "ج"],
          correctIndex: 1,
          hint: "تلميح",
          answer: 0,
          answeredAt: "2026-11-16T10:00:00.000Z",
        },
        { question: "بدون خيارات" },
      ],
    });
    expect(items.length).toBe(1);
    expect(items[0].answer).toBe(0);
    expect(items[0].answeredAt).toBe("2026-11-16T10:00:00.000Z");
  });
});
