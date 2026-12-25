import { describe, expect, it } from "vitest";

import {
  buildDocumentExamPrompt,
  examScopeHash,
  gradeExamAnswers,
  normalizeForMatch,
  parseDocumentExam,
  type ExamQuestion,
} from "../exam-from-document";

const validPages = new Set([1, 2, 3, 5]);

describe("buildDocumentExamPrompt", () => {
  it("يربط نصوص الصفحات وأرقامها في البرومبث", () => {
    const { prompt, system } = buildDocumentExamPrompt({
      title: "التجارة الإلكترونية",
      units: [
        { page: 3, text: "أنواع التجارة: B2B و B2C" },
        { page: 5, text: "خصائص التجارة الإلكترونية" },
      ],
      count: 10,
    });
    expect(system).toContain("JSON");
    expect(prompt).toContain("--- صفحة 3 ---");
    expect(prompt).toContain("B2C");
    expect(prompt).toContain("sourcePage");
  });

  it("يقيد طول نص الصفحة الطويلة", () => {
    const { prompt } = buildDocumentExamPrompt({
      title: "د",
      units: [{ page: 1, text: "س".repeat(9000) }],
      count: 5,
    });
    expect(prompt.length).toBeLessThan(7500);
  });

  it("نفس النطاق = نفس الهاش (idempotency) ونطاق مختلف = هاش مختلف", () => {
    expect(examScopeHash({ count: 10 })).toBe(examScopeHash({ count: 10 }));
    expect(examScopeHash({ count: 10, page: 3 })).not.toBe(
      examScopeHash({ count: 10 }),
    );
    expect(examScopeHash({ count: 15 })).not.toBe(examScopeHash({ count: 10 }));
  });
});

describe("parseDocumentExam", () => {
  const good = (n: number, page: number) =>
    JSON.stringify({
      questions: Array.from({ length: n }, (_, i) => ({
        type: "mcq",
        text: `سؤال الاختبار رقم ${i} طويل بما يكفي ${page}`,
        options: ["أ", "ب", "ج", "د"],
        correct: i % 4,
        sourcePage: page,
      })),
    });

  it("يحلل أسئلة صالحة ويضبط origin والمصدر", () => {
    const qs = parseDocumentExam(good(3, 2), validPages, 20);
    expect(qs).toHaveLength(3);
    expect(qs[0].origin).toBe("generated");
    expect(qs[0].sourcePages).toEqual([2]);
    expect(qs[0].options).toEqual(["أ", "ب", "ج", "د"]);
  });

  it("يسقط سؤالًا بمصدر صفحة غير صالح — لا نسبة كاذبة", () => {
    const reply = JSON.stringify({
      questions: [
        {
          type: "mcq",
          text: "سؤال من صفحة موجودة فعلًا هنا",
          options: ["أ", "ب"],
          correct: 0,
          sourcePage: 2,
        },
        {
          type: "mcq",
          text: "سؤال من صفحة غير موجودة أبدًا",
          options: ["أ", "ب"],
          correct: 0,
          sourcePage: 999,
        },
      ],
    });
    const qs = parseDocumentExam(reply, validPages, 20);
    expect(qs).toHaveLength(1);
    expect(qs[0].sourcePages).toEqual([2]);
  });

  it("يسقط truefalse بـ correct خارج 0/1 وmcq بخيارات ناقصة", () => {
    const reply = JSON.stringify({
      questions: [
        { type: "truefalse", text: "عبارة صحيحة من الصفحة", correct: 5, sourcePage: 1 },
        { type: "truefalse", text: "عبارة صحيحة من الصفحة أيضًا", correct: 1, sourcePage: 1 },
        { type: "mcq", text: "سؤال بلا خيارات كافية هنا", options: ["أ"], correct: 0, sourcePage: 1 },
        { type: "mcq", text: "سؤال بفهرس صحيح خارج النطاق", options: ["أ", "ب"], correct: 7, sourcePage: 1 },
      ],
    });
    const qs = parseDocumentExam(reply, validPages, 20);
    expect(qs).toHaveLength(1);
    expect(qs[0].type).toBe("truefalse");
    expect(qs[0].options).toBeNull();
  });

  it("يسقط المكرر نصيًا ويقيد العدد", () => {
    const dup = JSON.stringify({
      questions: [
        { type: "mcq", text: "نفس السؤال المكرر حرفيًا", options: ["أ", "ب"], correct: 0, sourcePage: 1 },
        { type: "mcq", text: "نفس   السؤال  المكرر  حرفيًا", options: ["أ", "ب"], correct: 1, sourcePage: 2 },
      ],
    });
    expect(parseDocumentExam(dup, validPages, 20)).toHaveLength(1);
    const capped = parseDocumentExam(good(9, 1), validPages, 5);
    expect(capped).toHaveLength(5);
  });

  it("يتحمّل أسوار الكود والنص الزائد حول JSON", () => {
    const reply = "```json\n" + good(2, 3) + "\n``` شكرًا";
    expect(parseDocumentExam(reply, validPages, 20)).toHaveLength(2);
  });

  it("رد غير JSON أو فارغ ⇒ مصفوفة فارغة", () => {
    expect(parseDocumentExam("لا أستطيع", validPages, 20)).toEqual([]);
    expect(parseDocumentExam("", validPages, 20)).toEqual([]);
  });
});

describe("parseDocumentExam — التحقق اللفظي للأسئلة المستخرجة (P6)", () => {
  const pageTexts = new Map([
    [2, "س1: عرّف التجارة الإلكترونية. أنواع التجارة B2B و B2C حسب الأطراف."],
    [3, "نص عادي بلا أسئلة نهائيًا"],
  ]);
  const pages = new Set([2, 3]);

  it("سؤال منقول حرفيًا من الصفحة ⇒ origin: extracted", () => {
    const reply = JSON.stringify({
      questions: [
        {
          type: "truefalse",
          text: "عرّف التجارة الإلكترونية",
          origin: "extracted",
          correct: 0,
          sourcePage: 2,
        },
      ],
    });
    const qs = parseDocumentExam(reply, pages, 20, pageTexts);
    expect(qs[0].origin).toBe("extracted");
  });

  it("ادعاء extracted بلا دليل نصي في الصفحة ⇒ يُخفَّض إلى generated", () => {
    const reply = JSON.stringify({
      questions: [
        {
          type: "mcq",
          text: "سؤال مش موجود في الصفحة أصلًا نهائيًا",
          options: ["أ", "ب"],
          correct: 0,
          origin: "extracted",
          sourcePage: 3,
        },
      ],
    });
    const qs = parseDocumentExam(reply, pages, 20, pageTexts);
    expect(qs[0].origin).toBe("generated");
  });

  it("extracted بلا pageTexts (متصل قديم) ⇒ generated بلا كراش", () => {
    const reply = JSON.stringify({
      questions: [
        {
          type: "truefalse",
          text: "عرّف التجارة الإلكترونية",
          origin: "extracted",
          correct: 0,
          sourcePage: 2,
        },
      ],
    });
    const qs = parseDocumentExam(reply, pages, 20);
    expect(qs[0].origin).toBe("generated");
  });

  it("التطبيع العربي: التشكيل واختلاف الألف والهمزة لا تمنع التحقق", () => {
    const texts = new Map([[2, "مُحتوى: أنواع التجّارة الإلكترونيه B2B"]]);
    const reply = JSON.stringify({
      questions: [
        {
          type: "mcq",
          text: "أنواع التجارة الإلكترونية B2B",
          options: ["أ", "ب"],
          correct: 0,
          origin: "extracted",
          sourcePage: 2,
        },
      ],
    });
    const qs = parseDocumentExam(reply, new Set([2]), 20, texts);
    expect(qs[0].origin).toBe("extracted");
  });

  it("بادئة سؤال (س1:) تُتجاهل في التحقق اللفظي", () => {
    const reply = JSON.stringify({
      questions: [
        {
          type: "truefalse",
          text: "س1: أنواع التجارة B2B و B2C حسب الأطراف",
          origin: "extracted",
          correct: 0,
          sourcePage: 2,
        },
      ],
    });
    const qs = parseDocumentExam(reply, pages, 20, pageTexts);
    expect(qs[0].origin).toBe("extracted");
  });

  it("بلا ادعاء origin ⇒ generated (السلوك الافتراضي لم يتغير)", () => {
    const reply = JSON.stringify({
      questions: [
        {
          type: "mcq",
          text: "عرّف التجارة الإلكترونية تحليليًا",
          options: ["أ", "ب"],
          correct: 0,
          sourcePage: 2,
        },
      ],
    });
    const qs = parseDocumentExam(reply, pages, 20, pageTexts);
    expect(qs[0].origin).toBe("generated");
  });
});

describe("normalizeForMatch", () => {
  it("يوحّد التشكيل والهمزات والتاء المربوطة", () => {
    expect(normalizeForMatch("التجّارة الإلكترونيه")).toBe(
      normalizeForMatch("التجارة الإلكترونية"),
    );
    expect(normalizeForMatch("أسئلة")).toBe(normalizeForMatch("اسئله"));
  });
});

describe("gradeExamAnswers", () => {
  const questions: ExamQuestion[] = [
    { id: "a", origin: "generated", type: "mcq", text: "س1", options: ["أ", "ب"], correct: 0, sourcePages: [2] },
    { id: "b", origin: "generated", type: "truefalse", text: "س2", options: null, correct: 1, sourcePages: [5] },
  ];

  it("يصحح ويدرج صفحات المراجعة للإجابات الخاطئة فقط", () => {
    const g = gradeExamAnswers(questions, [0, 0]);
    expect(g.score).toBe(1);
    expect(g.total).toBe(2);
    expect(g.results[0].correct).toBe(true);
    expect(g.results[0].reviewPages).toEqual([]);
    expect(g.results[1].correct).toBe(false);
    expect(g.reviewPages).toEqual([5]);
  });

  it("بلا إجابة = خطأ مع صفحات مراجعة، والصفحات مرتبة ومفرّدة", () => {
    const g = gradeExamAnswers(questions, [null, null]);
    expect(g.score).toBe(0);
    expect(g.reviewPages).toEqual([2, 5]);
  });
});
