/**
 * ⚡ اختبارات تقرير الجاهزية — إشارات التشخيص (pure).
 *
 * يثبت:
 *   1) مطابقة أسماء المواد بتسامح المسافات وحالة الأحرف.
 *   2) latest = أحدث قياس (الصفوف متظمة أحدث-أولاً)، وaverage = متوسط مقرّب.
 *   3) weak فقط لو آخر قياس < 60 — القديم الضعيف مابيكذّبش الحاضر.
 *   4) مادة من غير قياسات ⇒ latest/average null ومفيش weak (نقص ≠ ضعف).
 */

import { describe, it, expect } from "vitest";

import {
  diagnosticSignals,
  signalVerdict,
  normalizeSubjectKey,
  WEAK_THRESHOLD,
} from "../final-survival";

describe("normalizeSubjectKey", () => {
  it("بيوّحّد المسافات وحالة الأحرف", () => {
    expect(normalizeSubjectKey("  التفاضل   والتكامل ")).toBe("التفاضل والتكامل");
    expect(normalizeSubjectKey("Cryptography")).toBe("cryptography");
    expect(normalizeSubjectKey("CRYPTOGRAPHY")).toBe("cryptography");
  });
});

describe("diagnosticSignals", () => {
  it("مطابقة الاسم بتسامح المسافات والحالة", () => {
    const signals = diagnosticSignals(
      [{ subjectName: "cryptography", scorePercentage: 72 }],
      ["Cryptography"]
    );
    expect(signals[0]?.sessions).toBe(1);
    expect(signals[0]?.latest).toBe(72);
  });

  it("latest = الأحدث (الصفوف أحدث-أولاً) وaverage = متوسط مقرّب", () => {
    const signals = diagnosticSignals(
      [
        { subjectName: "شبكات", scorePercentage: 80 },
        { subjectName: "شبكات", scorePercentage: 55 },
        { subjectName: "شبكات", scorePercentage: 70 },
      ],
      ["شبكات"]
    );
    expect(signals[0]?.latest).toBe(80);
    expect(signals[0]?.average).toBe(Math.round((80 + 55 + 70) / 3)); // 68
    expect(signals[0]?.sessions).toBe(3);
  });

  it("weak من آخر قياس فقط — القديم الضعيف مابيكذّبش", () => {
    const signals = diagnosticSignals(
      [
        { subjectName: "م", scorePercentage: 85 }, // أحدث — كويس
        { subjectName: "م", scorePercentage: 45 }, // أقدم — ضعيف
      ],
      ["م"]
    );
    expect(signals[0]?.weak).toBe(false);
  });

  it("weak لما آخر قياس تحت العتبة", () => {
    const signals = diagnosticSignals(
      [{ subjectName: "م", scorePercentage: WEAK_THRESHOLD - 1 }],
      ["م"]
    );
    expect(signals[0]?.weak).toBe(true);
    expect(signalVerdict(signals[0]!)).toContain("تدريب");
  });

  it("مادة من غير قياسات ⇒ null/null وصادقة — مش ضعيفة", () => {
    const signals = diagnosticSignals([{ subjectName: "تانية", scorePercentage: 90 }], ["م"]);
    expect(signals[0]?.latest).toBeNull();
    expect(signals[0]?.average).toBeNull();
    expect(signals[0]?.weak).toBe(false);
    expect(signalVerdict(signals[0]!)).toContain("مفيش قياس");
  });

  it("القياسات بغير نسبة (null) بتتشال من الحساب", () => {
    const signals = diagnosticSignals(
      [
        { subjectName: "م", scorePercentage: null },
        { subjectName: "م", scorePercentage: 75 },
      ],
      ["م"]
    );
    expect(signals[0]?.latest).toBe(75);
    expect(signals[0]?.sessions).toBe(2);
  });
});

import { lessonQuizSignal } from "../final-survival";

describe("lessonQuizSignal", () => {
  it("بيعد المحاولات المكتملة على أيام الخطة فقط", () => {
    const s = lessonQuizSignal(
      [
        { passed: true, dayId: "d1" },
        { passed: false, dayId: "d1" },
        { passed: true, dayId: "d2" },
        { passed: true, dayId: "d-other-plan" },
        { passed: true, dayId: null },
      ],
      new Set(["d1", "d2"])
    );
    expect(s.attempts).toBe(3);
    expect(s.passed).toBe(2);
    expect(s.passRate).toBe(67);
  });

  it("مفيش محاولات ⇒ rate null — نقص ≠ صفر", () => {
    const s = lessonQuizSignal([{ passed: true, dayId: "d1" }], new Set(["d2"]));
    expect(s.attempts).toBe(0);
    expect(s.passRate).toBeNull();
  });

  it("محاولات مش متكمّلة (passed null) بتتحسب محاولة بلا نجاح", () => {
    const s = lessonQuizSignal(
      [
        { passed: null, dayId: "d1" },
        { passed: true, dayId: "d1" },
      ],
      new Set(["d1"])
    );
    expect(s.attempts).toBe(2);
    expect(s.passed).toBe(1);
    expect(s.passRate).toBe(50);
  });
});
