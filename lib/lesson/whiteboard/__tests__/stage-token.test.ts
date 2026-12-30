import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createStageToken,
  hashSourceText,
  verifyStageToken,
  MissingWhiteboardStageSecretError,
} from "../stage-token";

// قيمة اختبار صريحة — ليست سرًّا حقيقيًّا ولا تُستخدم خارج الاختبارات.
const TEST_STAGE_SECRET = "test-whiteboard-stage-secret-32chars!!";

const originalStageSecret = process.env.WHITEBOARD_STAGE_SECRET;

beforeEach(() => {
  process.env.WHITEBOARD_STAGE_SECRET = TEST_STAGE_SECRET;
});

afterEach(() => {
  if (originalStageSecret === undefined) delete process.env.WHITEBOARD_STAGE_SECRET;
  else process.env.WHITEBOARD_STAGE_SECRET = originalStageSecret;
});

const payload = {
  userId: "user-1",
  dayId: "day-1",
  sourceHash: hashSourceText("محاضرة الألياف البصرية كاملة"),
  total: 5,
};

describe("stage token", () => {
  it("إصدار وتحقق — الجلسة الصالحة بتعدّي", () => {
    const token = createStageToken(payload);
    expect(token).toMatch(/^\d+\.[0-9a-f]{64}$/);
    expect(verifyStageToken(token, payload)).toBe(true);
  });

  it("تزوير التوقيع ⇒ مرفوضة", () => {
    const token = createStageToken(payload);
    const [exp, sig] = token.split(".");
    const forged = `${exp}.${"0".repeat(64)}`;
    expect(verifyStageToken(forged, payload)).toBe(false);
    // توقيع صحيح لكن على بيانات تانية ⇒ مرفوضة
    expect(verifyStageToken(token, { ...payload, total: 6 })).toBe(false);
    expect(verifyStageToken(token, { ...payload, userId: "user-2" })).toBe(false);
    expect(verifyStageToken(token, { ...payload, sourceHash: "other" })).toBe(false);
  });

  it("تذكرة مشوهة أو فاضية ⇒ مرفوضة", () => {
    expect(verifyStageToken("", payload)).toBe(false);
    expect(verifyStageToken("not-a-token", payload)).toBe(false);
    expect(verifyStageToken("abc.def.ghi", payload)).toBe(false);
    expect(verifyStageToken(`999.${"a".repeat(64)}`, payload)).toBe(false); // منتهية زمنيًا
  });

  it("سرّ غايب ⇒ الإصدار يرمي خطأ واضح والتحقق false (فشل مغلق — لا fallback)", () => {
    const token = createStageToken(payload);
    delete process.env.WHITEBOARD_STAGE_SECRET;
    expect(() => createStageToken(payload)).toThrow(MissingWhiteboardStageSecretError);
    expect(() => createStageToken(payload)).toThrow(/WHITEBOARD_STAGE_SECRET/);
    expect(verifyStageToken(token, payload)).toBe(false);
  });

  it("بصمة المصدر — بتحس بتغيير النص والطول", () => {
    expect(hashSourceText("نص")).toBe(hashSourceText("نص"));
    expect(hashSourceText("نص")).not.toBe(hashSourceText("نص آخر"));
    expect(hashSourceText("نص")).not.toBe(hashSourceText("صن"));
  });
});
