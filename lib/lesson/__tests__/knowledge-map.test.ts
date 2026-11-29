import { describe, expect, it } from "vitest";
import { buildKnowledgeMap, suggestStep, weakPointMatchesSection } from "../knowledge-map";

const sections = [
  { id: "sec-0-a", heading: "أ" },
  { id: "sec-1-b", heading: "ب" },
  { id: "sec-2-c", heading: "ج" },
];

describe("buildKnowledgeMap", () => {
  it("بدون checkpoints — كل الأقسام todo والمقترح أول غير المقروء", () => {
    const { sections: mapped, suggested } = buildKnowledgeMap(sections, []);
    expect(mapped.map((s) => s.status)).toEqual(["todo", "todo", "todo"]);
    expect(suggested).toMatchObject({ type: "section", sectionId: "sec-0-a" });
  });

  it("إجابة صح ⇒ mastered، غلط ⇒ review", () => {
    const { sections: mapped } = buildKnowledgeMap(
      sections,
      [
        { sectionId: "sec-0-a", answer: 1, correctIndex: 1 },
        { sectionId: "sec-1-b", answer: 0, correctIndex: 2 },
      ]
    );
    expect(mapped[0].status).toBe("mastered");
    expect(mapped[1].status).toBe("review");
    expect(mapped[2].status).toBe("todo");
  });

  it("الخطوة المقترحة = أول قسم مراجعة (الأضعف) قبل غير المقروء", () => {
    const { suggested } = buildKnowledgeMap(
      sections,
      [
        { sectionId: "sec-2-c", answer: 3, correctIndex: 0 },
        { sectionId: "sec-0-a", answer: null, correctIndex: 0 },
      ]
    );
    expect(suggested).toMatchObject({ type: "section", sectionId: "sec-2-c" });
  });

  it("غلط وبعدين صح في نفس القسم ⇒ آخر إجابة تحكم (mastered)", () => {
    const { sections: mapped } = buildKnowledgeMap(sections, [
      { sectionId: "sec-0-a", answer: 0, correctIndex: 1 },
      { sectionId: "sec-0-a", answer: 1, correctIndex: 1 },
    ]);
    expect(mapped[0].status).toBe("mastered");
  });

  it("كل الأقسام مقاسة صح + مفيش ضعف اختبار ⇒ done", () => {
    const { suggested } = buildKnowledgeMap(
      sections,
      sections.map((s) => ({ sectionId: s.id, answer: 2, correctIndex: 2 }))
    );
    expect(suggested.type).toBe("done");
  });

  it("كل الأقسام صح + فيه ضعف اختبار ⇒ practice", () => {
    const suggested = suggestStep(
      sections.map((s) => ({ sectionId: s.id, heading: s.heading, status: "mastered" as const })),
      true
    );
    expect(suggested.type).toBe("practice");
  });

  it("أسئلة من أقسام مش موجودة في الـ outline بتتجاهل بأمان", () => {
    const { sections: mapped } = buildKnowledgeMap(sections, [
      { sectionId: "sec-99-ghost", answer: 0, correctIndex: 5 },
    ]);
    expect(mapped.every((s) => s.status === "todo")).toBe(true);
  });
});

describe("weakPointMatchesSection", () => {
  it("تطابق بالتطبيع العربي (همزات/ألف) والتضمين", () => {
    expect(weakPointMatchesSection("اسئلة الضغط", "أسئلة الضغط الجوي")).toBe(true);
    expect(weakPointMatchesSection("أهمية الضغط", "أهمية الضغط")).toBe(true);
    expect(weakPointMatchesSection("قانون نيوتن", "قانون هوك")).toBe(false);
  });
});
