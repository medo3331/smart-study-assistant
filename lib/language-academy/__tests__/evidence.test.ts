// lib/language-academy/__tests__/evidence.test.ts
//
// Phase 5 — اختبارات بناء معاملات record_skill_evidence لأكاديمية اللغة.

import { describe, expect, it } from "vitest";
import { buildLanguageEvidenceParams } from "../evidence";

const USER = "11111111-1111-4111-8111-111111111111";
const ATTEMPT = "22222222-2222-4222-8222-222222222222";

describe("buildLanguageEvidenceParams", () => {
  it("يبني معاملات صحيحة لمحاولة grammar", () => {
    const params = buildLanguageEvidenceParams({
      userId: USER,
      attemptId: ATTEMPT,
      skill: "grammar",
      topic: "present-simple",
      correct: true,
    });
    expect(params).toEqual({
      p_user: USER,
      p_evidence_type: "lesson_quiz",
      p_source_id: ATTEMPT,
      p_topic: "grammar:present-simple",
      p_attempts: 1,
      p_correct: 1,
      p_domain: "language_academy",
      p_difficulty: null,
    });
  });

  it("محاولة خاطئة ⇒ p_correct 0", () => {
    const params = buildLanguageEvidenceParams({
      userId: USER,
      attemptId: ATTEMPT,
      skill: "listening",
      topic: "greetings",
      correct: false,
    });
    expect(params?.p_correct).toBe(0);
    expect(params?.p_topic).toBe("listening:greetings");
  });

  it("معرّفات غير uuid ⇒ null", () => {
    expect(
      buildLanguageEvidenceParams({ userId: "not-uuid", attemptId: ATTEMPT, skill: "grammar", topic: "x", correct: true }),
    ).toBeNull();
    expect(
      buildLanguageEvidenceParams({ userId: USER, attemptId: "bad", skill: "grammar", topic: "x", correct: true }),
    ).toBeNull();
  });

  it("موضوع فارغ ⇒ null (القاعدة ترفضه)", () => {
    expect(
      buildLanguageEvidenceParams({ userId: USER, attemptId: ATTEMPT, skill: "grammar", topic: " ", correct: true }),
    ).toBeNull();
  });

  it("الموضوع النهائي Always مسبوق بالمهارة (namespaced) — grammar:topic", () => {
    const params = buildLanguageEvidenceParams({
      userId: USER,
      attemptId: ATTEMPT,
      skill: "speaking",
      topic: "drill",
      correct: true,
    });
    expect(params?.p_topic).toBe("speaking:drill");
    expect(params?.p_topic.startsWith("speaking:")).toBe(true);
  });
});
