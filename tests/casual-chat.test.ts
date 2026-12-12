import { describe, expect, it } from "vitest";

import { isCasualChatMessage } from "@/lib/ai/casual-chat";

describe("isCasualChatMessage", () => {
  it("التحيات القصيرة ⇒ دردشة خفيفة", () => {
    for (const msg of ["هاي", "Hi!", "السلام عليكم", "أهلا", "ازيك", "صباح الخير", "hello"]) {
      expect(isCasualChatMessage(msg)).toBe(true);
    }
  });

  it("الشكر والتأكيدات ⇒ دردشة خفيفة", () => {
    for (const msg of ["شكرا", "Thanks!", "تمام", "اوكي", "برافو", "ok"]) {
      expect(isCasualChatMessage(msg)).toBe(true);
    }
  });

  it("الرسايل الفعلية ⇒ مش دردشة خفيفة", () => {
    for (const msg of [
      "هاي، اعمل لي خطة مذاكرة",
      "شكرا، بس فهم لي قانون نيوتن",
      "إزاي أرفع محاضرة؟",
      "اعمل لي ملخص PDF",
      "امتحان باكر إيه الحل؟",
    ]) {
      expect(isCasualChatMessage(msg)).toBe(false);
    }
  });

  it("الرسايل الطويلة ⇒ مش خفيفة حتى لو تحية في أولها", () => {
    expect(isCasualChatMessage("هاي أنا طالب في الصف الثالث الثانوي وعايز أنظم وقتي للمذاكرة اليومية")).toBe(false);
  });

  it("أي علامة استفهام ⇒ مش خفيفة", () => {
    expect(isCasualChatMessage("ازيك؟")).toBe(false);
  });

  it("الرسالة الفاضية ⇒ مش خفيفة", () => {
    expect(isCasualChatMessage("")).toBe(false);
    expect(isCasualChatMessage("   ")).toBe(false);
  });
});
