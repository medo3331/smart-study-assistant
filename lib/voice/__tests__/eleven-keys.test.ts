import { describe, it, expect, vi, beforeEach } from "vitest";
import { elevenKeys, elevenKeyAttempts, postElevenTTS } from "../eleven-keys";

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

  it("🔁 مفتاح بيرجع 401 بيتستبعد من المحاولات الجاية — التدوير يكمل على الباقي", async () => {
    vi.stubEnv("ELEVEN_LABS1", "dead");
    vi.stubEnv("ELEVEN_LABS2", "alive");
    const fetchCalls: string[][] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string | URL, init?: { headers?: Record<string, string> }) => {
        const key = init?.headers?.["xi-api-key"] ?? "";
        fetchCalls.push([key]);
        return {
          ok: key === "alive",
          status: key === "alive" ? 200 : 401,
        } as Response;
      })
    );
    // النداء الأول: بيبدأ من مفتاح من الاتنين — لو اصطدم بالميت بيرجع للحي.
    const res = await postElevenTTS("voice-x", { text: "سلام" });
    expect(res.ok).toBe(true);
    // الميت اتسجل — أي محاولة جاية ما بتلمسهوش أصلًا.
    expect(elevenKeyAttempts().includes("dead")).toBe(false);
    const second = await postElevenTTS("voice-x", { text: "سلام" });
    expect(second.ok).toBe(true);
    const keysTried = fetchCalls.flat();
    expect(keysTried.filter((k) => k === "dead").length).toBeLessThanOrEqual(1);
    vi.unstubAllGlobals();
  });
});
