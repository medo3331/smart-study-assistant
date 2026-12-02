import { describe, it, expect } from "vitest";
import { buildMagiclySystemPrompt, type StudentContext } from "@/lib/magicly-ai";

const ctx: StudentContext = {
  subject: "فيزياء",
  lesson: "الحركة",
  learningStyle: "practical",
  progress: { completed: 2, total: 5 },
  memories: [{ kind: "weak_topic", value: "السرعة" }],
  studyField: "",
  learningGoal: "",
};

describe("buildMagiclySystemPrompt integration", () => {
  const prompt = buildMagiclySystemPrompt(ctx, "explain", ["tool:ok"]);

  it("يحتوي على هوية Magic مرة واحدة", () => {
    const matches = prompt.match(/Magic Agent \(ماجيك\)/g) || [];
    expect(matches.length).toBe(1);
    // لا هوية مكررة «ماجيكلي» (القديمة)
    const old = prompt.match(/أنت «ماجيكلي»/g) || [];
    expect(old.length).toBe(0);
  });

  it("يحفظ toolFacts", () => {
    expect(prompt).toContain("tool:ok");
  });

  it("يحفظ الذاكرة", () => {
    // P0 (2026-11): الذاكرة بتتقدّم كبيانات خام `[kind] value` — مش نص حر.
    expect(prompt).toContain("[weak_topic] السرعة");
  });

  it("يحفظ سياق المادة والدرس والتقدم", () => {
    expect(prompt).toContain("المادة: فيزياء");
    expect(prompt).toContain("الدرس: الحركة");
    expect(prompt).toContain("2/5");
  });

  it("يحفظ instructions (MODE_GUIDE)", () => {
    expect(prompt).toContain("Teaching Flow");
  });

  it("يحتوي على تعليمات أمان", () => {
    expect(prompt).toContain("لا تخترع معلومات");
  });
});
