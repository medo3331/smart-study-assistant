import { describe, it, expect, vi, beforeEach } from "vitest";
import { elevenKeys, elevenKeyAttempts } from "../eleven-keys";

describe("eleven-keys — توزيع مفاتيح ElevenLabs", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
  });

  it("بيجمع ELEVEN_LABS1..9 + الاسم القديم بدون تكرار", () => {
    vi.stubEnv("ELEVEN_LABS1", "k1");
    vi.stubEnv("ELEVEN_LABS2", "k2");
    vi.stubEnv("ELEVENLABS_API_KEY", "k1"); // مكرر — يتشال
    expect(elevenKeys()).toEqual(["k1", "k2"]);
  });

  it("التدوير بيبدأ من مفتاح مختلف كل نداء — الحمل موزّع", () => {
    vi.stubEnv("ELEVEN_LABS1", "k1");
    vi.stubEnv("ELEVEN_LABS2", "k2");
    const first = elevenKeyAttempts();
    const second = elevenKeyAttempts();
    expect(first[0]).not.toBe(second[0]);
    expect([...first].sort()).toEqual(["k1", "k2"]);
    expect([...second].sort()).toEqual(["k1", "k2"]);
  });

  it("مفتاح واحد ⇒ نفسه دايمًا (من غير لفّ زائد)", () => {
    vi.stubEnv("ELEVEN_LABS1", "only");
    expect(elevenKeyAttempts()).toEqual(["only"]);
    expect(elevenKeyAttempts()).toEqual(["only"]);
  });

  it("مفيش مفاتيح ⇒ قايمة فاضية (الراوت يروح لـGroq)", () => {
    expect(elevenKeyAttempts()).toEqual([]);
  });
});
