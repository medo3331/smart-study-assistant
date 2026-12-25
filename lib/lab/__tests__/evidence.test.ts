// lib/lab/__tests__/evidence.test.ts
//
// Phase 4 — اختبارات ربط نتائج المختبر بأدلة الإتقان (coding_exercise):
//   - idempotency: source_id = معرّف المحاولة.
//   - لا دليل بلا اختبارات مقيسة أو موضوع حقيقي.
//   - correct مقصوص دائمًا داخل [0, attempts].
//   - الهوية من الجلسة فقط (userId مدخل السيرفر، لا body العميل).

import { describe, it, expect } from "vitest";
import { buildCodingEvidenceParams } from "../evidence";

const USER = "11111111-1111-1111-1111-111111111111";
const ATTEMPT = "22222222-2222-2222-2222-222222222222";

const BASE = {
  userId: USER,
  attemptId: ATTEMPT,
  topicName: "loops-basics",
  difficulty: 2,
  testsTotal: 4,
  testsPassed: 3,
};

describe("buildCodingEvidenceParams", () => {
  it("يبني معاملات صحيحة مع source_id = attempt id (idempotent)", () => {
    const params = buildCodingEvidenceParams(BASE);
    expect(params).not.toBeNull();
    expect(params!.p_evidence_type).toBe("coding_exercise");
    expect(params!.p_source_id).toBe(ATTEMPT);
    expect(params!.p_user).toBe(USER);
    expect(params!.p_topic).toBe("loops-basics");
    expect(params!.p_attempts).toBe(4);
    expect(params!.p_correct).toBe(3);
    expect(params!.p_domain).toBe("programming");
    expect(params!.p_difficulty).toBe(2);
  });

  it("لا دليل عندما testsTotal <= 0 (بلا أداء مقيس)", () => {
    expect(buildCodingEvidenceParams({ ...BASE, testsTotal: 0 })).toBeNull();
    expect(buildCodingEvidenceParams({ ...BASE, testsTotal: -2 })).toBeNull();
  });

  it("لا دليل لموضوع غير حقيقي (general/عام/قصير/null)", () => {
    expect(buildCodingEvidenceParams({ ...BASE, topicName: null })).toBeNull();
    expect(buildCodingEvidenceParams({ ...BASE, topicName: "general" })).toBeNull();
    expect(buildCodingEvidenceParams({ ...BASE, topicName: "عام" })).toBeNull();
    expect(buildCodingEvidenceParams({ ...BASE, topicName: " x " })).toBeNull();
  });

  it("correct مقصوص داخل [0, attempts]", () => {
    const over = buildCodingEvidenceParams({ ...BASE, testsPassed: 99 });
    expect(over!.p_correct).toBe(4);
    const negative = buildCodingEvidenceParams({ ...BASE, testsPassed: -5 });
    expect(negative!.p_correct).toBe(0);
  });

  it("صعوبة خارج 1..5 ⇒ null (لا قيمة مزوَّرة)", () => {
    expect(buildCodingEvidenceParams({ ...BASE, difficulty: 0 })!.p_difficulty).toBeNull();
    expect(buildCodingEvidenceParams({ ...BASE, difficulty: 7 })!.p_difficulty).toBeNull();
    expect(buildCodingEvidenceParams({ ...BASE, difficulty: null })!.p_difficulty).toBeNull();
    expect(buildCodingEvidenceParams({ ...BASE, difficulty: 5 })!.p_difficulty).toBe(5);
  });

  it("معرّفات غير UUID ⇒ null (هوية السيرفر فقط)", () => {
    expect(buildCodingEvidenceParams({ ...BASE, userId: "not-a-uuid" })).toBeNull();
    expect(buildCodingEvidenceParams({ ...BASE, attemptId: "../../etc" })).toBeNull();
  });

  it("حتمية: نفس المدخلات ⇒ نفس المخرجات", () => {
    expect(buildCodingEvidenceParams(BASE)).toEqual(buildCodingEvidenceParams(BASE));
  });
});
