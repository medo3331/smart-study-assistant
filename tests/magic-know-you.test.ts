import { describe, expect, it } from "vitest";
import {
  buildKnowYouDirective,
  shouldStartKnowYou,
  KNOW_YOU_QUESTIONS,
  KNOW_YOU_MEMORY_THRESHOLD,
} from "@/lib/magic/know-you";
import { validateMagicAction } from "@/lib/agent/actions";

const known = {
  memoriesCount: KNOW_YOU_MEMORY_THRESHOLD,
  hasLearningGoal: true,
  hasWeaknesses: true,
};

describe("know-you (ماجيك يعرفك)", () => {
  it("طالب جديد (مفيش ذكريات ولا هدف): التعارف يبدأ", () => {
    expect(shouldStartKnowYou({ memoriesCount: 0, hasLearningGoal: false, hasWeaknesses: false })).toBe(true);
    expect(buildKnowYouDirective({ memoriesCount: 0, hasLearningGoal: false, hasWeaknesses: false })).toContain("سؤال واحد بس في كل رد");
  });

  it("طالب معروف (ذاكرة كفاية): مفيش حوار تعارف", () => {
    expect(shouldStartKnowYou(known)).toBe(false);
    expect(buildKnowYouDirective(known)).toBe("");
  });

  it("هدف + نقاط ضعف موجودة = معروف كفاية حتى بذاكرة قليلة", () => {
    expect(shouldStartKnowYou({ memoriesCount: 1, hasLearningGoal: true, hasWeaknesses: true })).toBe(false);
  });

  it("هدف بس من غير نقاط ضعف وذاكرة قليلة = التعارف يكمل", () => {
    expect(shouldStartKnowYou({ memoriesCount: 1, hasLearningGoal: true, hasWeaknesses: false })).toBe(true);
    const d = buildKnowYouDirective({ memoriesCount: 1, hasLearningGoal: true, hasWeaknesses: false });
    expect(d).toContain("متسألش عنه تاني"); // الهدف معروف — ميسألوش عنه
  });

  it("أسئلة التعارف بنوع ذاكرة صحيح لكل واحدة — شاملة الهدف والمواد", () => {
    expect(KNOW_YOU_QUESTIONS).toHaveLength(5);
    const kinds = KNOW_YOU_QUESTIONS.map((q) => q.memoryKind);
    expect(kinds).toContain("goal");
    expect(kinds).toContain("fact"); // المواد اللي بذاكرها
    expect(kinds).toContain("weak_topic");
    expect(kinds).toContain("preferred_style");
  });
});

describe("أداة save_memory", () => {
  it("حقيقة صحيحة بيتقبل", () => {
    const a = validateMagicAction({ tool: "save_memory", kind: "weak_topic", value: "الرياضيات — التفاضل صعب عليه" });
    expect(a).toEqual({ tool: "save_memory", kind: "weak_topic", value: "الرياضيات — التفاضل صعب عليه" });
  });

  it("kind غريب مرفوض — allowlist الذاكرة الدائمة بس", () => {
    expect(validateMagicAction({ tool: "save_memory", kind: "anything", value: "نص" })).toBeNull();
  });

  it("value فاضية مرفوضة والطويل يتقص على 200", () => {
    expect(validateMagicAction({ tool: "save_memory", kind: "goal", value: "   " })).toBeNull();
    const a = validateMagicAction({ tool: "save_memory", kind: "goal", value: "ص".repeat(500) });
    expect(a && "value" in a && a.value.length).toBe(200);
  });
});
