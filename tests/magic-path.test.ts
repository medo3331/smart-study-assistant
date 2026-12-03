// tests/magic-path.test.ts
//
// 🛤️ المرحلة 3 — أداة create_path: التحقق من مدخلات المسار (عنوان + خطوتين
//    على الأقل + أنواع الخطوات المسموحة + القص والحدود) بدون شبكة.

import { describe, it, expect } from "vitest";
import { validateMagicAction, MAGIC_ACTION_LIMITS } from "@/lib/agent/actions";

describe("validateMagicAction — create_path", () => {
  it("يقبل مسار صالح بخطوات مرتبة وأنواع معروفة", () => {
    const action = validateMagicAction({
      tool: "create_path",
      title: "مسار تطوير الفيزياء",
      subject: "فيزياء",
      steps: [
        { title: "اشرح قوانين نيوتن", kind: "lesson" },
        { title: "اختبار سريع على القوانين", kind: "quiz" },
        { title: "مسائل تطبيقية", kind: "practice" },
        { title: "مراجعة نهائية", kind: "review" },
      ],
    });
    expect(action).not.toBeNull();
    expect(action?.tool).toBe("create_path");
    if (action?.tool === "create_path") {
      expect(action.title).toBe("مسار تطوير الفيزياء");
      expect(action.subject).toBe("فيزياء");
      expect(action.steps).toHaveLength(4);
      expect(action.steps[0]).toEqual({ title: "اشرح قوانين نيوتن", kind: "lesson" });
    }
  });

  it("يرفض مسار من خطوة واحدة — دي مهمة عادية مش مسار", () => {
    const action = validateMagicAction({
      tool: "create_path",
      title: "مسار",
      steps: [{ title: "خطوة وحيدة", kind: "lesson" }],
    });
    expect(action).toBeNull();
  });

  it("يرفض مسار بدون عنوان أو بدون خطوات", () => {
    expect(validateMagicAction({ tool: "create_path", title: "", steps: [{ title: "أ", kind: "quiz" }, { title: "ب", kind: "review" }] })).toBeNull();
    expect(validateMagicAction({ tool: "create_path", title: "مسار", steps: [] })).toBeNull();
    expect(validateMagicAction({ tool: "create_path", title: "مسار" })).toBeNull();
  });

  it("يرفض kind غلط ويقص الخطوات غير الصالحة", () => {
    const action = validateMagicAction({
      tool: "create_path",
      title: "مسار",
      steps: [
        { title: "خطوة سليمة", kind: "lesson" },
        { title: "نوع غلط", kind: "video" },
        { title: "من غير نوع" },
        { title: "خطوة سليمة تانية", kind: "practice" },
      ],
    });
    expect(action).not.toBeNull();
    if (action?.tool === "create_path") {
      expect(action.steps).toHaveLength(2);
      expect(action.steps.map((s) => s.kind)).toEqual(["lesson", "practice"]);
    }
  });

  it("يقص العنوان وعناوين الخطوات على الحدود", () => {
    const longTitle = "ط".repeat(500);
    const action = validateMagicAction({
      tool: "create_path",
      title: longTitle,
      steps: [{ title: "ص".repeat(500), kind: "lesson" }, { title: "ع".repeat(500), kind: "review" }],
    });
    expect(action).not.toBeNull();
    if (action?.tool === "create_path") {
      expect(action.title).toHaveLength(MAGIC_ACTION_LIMITS.maxPathTitle);
      expect(action.steps[0].title).toHaveLength(MAGIC_ACTION_LIMITS.maxPathStepTitle);
    }
  });

  it("يقص المسار لأقصى عدد خطوات (8)", () => {
    const steps = Array.from({ length: 12 }, (_, i) => ({ title: `خطوة ${i + 1}`, kind: "lesson" as const }));
    const action = validateMagicAction({ tool: "create_path", title: "مسار طويل", steps });
    expect(action).not.toBeNull();
    if (action?.tool === "create_path") {
      expect(action.steps).toHaveLength(MAGIC_ACTION_LIMITS.maxPathSteps);
    }
  });
});
