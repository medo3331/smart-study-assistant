import { describe, expect, it } from "vitest";
import { createStageToken, hashSourceText, verifyStageToken } from "../stage-token";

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

  it("بصمة المصدر — بتحس بتغيير النص والطول", () => {
    expect(hashSourceText("نص")).toBe(hashSourceText("نص"));
    expect(hashSourceText("نص")).not.toBe(hashSourceText("نص آخر"));
    expect(hashSourceText("نص")).not.toBe(hashSourceText("صن"));
  });
});
