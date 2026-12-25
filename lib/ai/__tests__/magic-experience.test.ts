import { describe, it, expect } from "vitest";

import { detectMagicDirectQuery } from "../magic-direct";
import { progressStepsForPrompt } from "../progress";
import { magicQuizArtifactReply } from "../magic-quiz";

describe("⚡ Magic Direct Answers", () => {
  it("يفهم سؤال الرصيد", () => {
    expect(detectMagicDirectQuery("انا الرصيد بتاعي كام ؟")).toBe("balance");
    expect(detectMagicDirectQuery("كم كريدت عندي؟")).toBe("balance");
  });

  it("يفهم سؤال المواد", () => {
    expect(detectMagicDirectQuery("شوف المواد الموجوده عندي")).toBe("subjects");
    expect(detectMagicDirectQuery("اعرض لي موادي")).toBe("subjects");
  });

  it("يفهم سؤال الذاكرة", () => {
    expect(detectMagicDirectQuery("شوف الذاكرة بتاعتك")).toBe("memory");
    expect(detectMagicDirectQuery("هل فاكر عني حاجة؟")).toBe("memory");
  });

  it("مش بيحول أسئلة الشرح العادية لإجابة مباشرة", () => {
    expect(detectMagicDirectQuery("اشرحلي قانون نيوتن التالت")).toBeNull();
    expect(detectMagicDirectQuery("عايز اعمل امتحان عن مادة Network")).toBeNull();
  });
});

describe("🔒 Magic Quiz answer hiding", () => {
  it("يستبدل نص الموديل الخام برد قصير من غير أسئلة أو إجابات", () => {
    const reply = magicQuizArtifactReply([
      { kind: "quiz", title: "امتحان Network" },
    ]);
    expect(reply).toContain("امتحان Network");
    expect(reply).toContain("بعد اختيارك");
    expect(reply).not.toContain("الإجابة:");
    expect(reply).not.toContain("السؤال ١");
  });

  it("ميسيّب الرد العادي لو مافيش اختبار", () => {
    expect(magicQuizArtifactReply([{ kind: "file", title: "خطة" }])).toBeNull();
  });
});

describe("💬 Magic Progress Messages", () => {
  it("الامتحان له رسايل واضحة والإجابات مخفية", () => {
    const steps = progressStepsForPrompt("اعمللي امتحان network", false);
    expect(steps[0]).toContain("امتحان");
    expect(steps.join(" ")).toContain("بعد التسليم");
  });

  it("الخطة لها خطوات مرتبة", () => {
    const steps = progressStepsForPrompt("اعمللي خطة مذاكرة", false);
    expect(steps.length).toBeGreaterThanOrEqual(3);
    expect(steps[0]).toContain("خطة");
  });

  it("الملف له رسايل قراءة وتجهيز", () => {
    const steps = progressStepsForPrompt("اشرحلي المحاضرة", true);
    expect(steps[0]).toContain("الملف");
  });

  it("الدردشة العادية رسايل خفيفة", () => {
    const steps = progressStepsForPrompt("هاي", false);
    expect(steps).toEqual(["فهمت طلبك…", "بجهز الإجابة…"]);
  });
});
