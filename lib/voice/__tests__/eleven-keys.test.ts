import { describe, it, expect, vi, beforeEach } from "vitest";
import { elevenKeys, elevenKeyAttempts, postElevenTTS } from "../eleven-keys";

describe("eleven-keys — توزيع مفاتيح ElevenLabs", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
  });

  it("بيجمع المفاتيح المرقمة للسبورة بدون تكرار", () => {
    vi.stubEnv("ELEVEN_LABS1", "k1");
    vi.stubEnv("ELEVEN_LABS2", "k2");
    vi.stubEnv("ELEVENLABS_API_KEY", "k1"); // نفس القيمة — مفيش تكرار
    expect(elevenKeys()).toEqual(["k1", "k2"]);
  });

  it("مفتاح التحويل الصوتي مش بيدخل على مفاتيح السبورة المرقمة", () => {
    vi.stubEnv("ELEVEN_LABS1", "tts-1");
    vi.stubEnv("ELEVEN_LABS2", "tts-2");
    vi.stubEnv("ELEVENLABS_API_KEY", "stt-only");
    expect(elevenKeys()).toEqual(["tts-1", "tts-2"]);
  });

  it("الاسم القديم بيفضل احتياطي لو مفيش مفاتيح مرقمة", () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "legacy-tts");
    expect(elevenKeys()).toEqual(["legacy-tts"]);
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

  it("400 على أول محاولة بيجرّب المفتاح التاني بدل ما ينزل مباشرة لـGroq", async () => {
    vi.stubEnv("ELEVEN_LABS1", "k1");
    vi.stubEnv("ELEVEN_LABS2", "k2");
    vi.stubEnv("ELEVENLABS_API_KEY", "");
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls += 1;
        return {
          ok: calls > 1,
          status: calls > 1 ? 200 : 400,
          text: async () => calls > 1 ? "" : JSON.stringify({ detail: { code: "voice_not_found", message: "Voice not found" } }),
        } as Response;
      })
    );
    const res = await postElevenTTS("voice-x", { text: "سلام" });
    expect(res.ok).toBe(true);
    expect(calls).toBe(2);
    vi.unstubAllGlobals();
  });

  it("بيرجّع تفاصيل خطأ المزوّد للـ logs", async () => {
    vi.stubEnv("ELEVEN_LABS1", "only");
    vi.stubEnv("ELEVENLABS_API_KEY", "");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ detail: { code: "voice_not_found", message: "Voice not found" } }),
      } as Response))
    );
    const res = await postElevenTTS("voice-x", { text: "سلام" });
    if (res.ok) throw new Error("Expected the provider request to fail");
    expect(res.error).toContain("voice_not_found");
    expect(res.error).toContain("Voice not found");
    vi.unstubAllGlobals();
  });

  it("🔁 مفتاح بيرجع 401 بيتستبعد من المحاولات الجاية — التدوير يكمل على الباقي", async () => {
    vi.stubEnv("ELEVEN_LABS1", "dead");
    vi.stubEnv("ELEVENLABS_API_KEY", "");
    const fetchCalls: string[][] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string | URL, init?: { headers?: Record<string, string> }) => {
        const key = init?.headers?.["xi-api-key"] ?? "";
        fetchCalls.push([key]);
        return {
          ok: key === "alive",
          status: key === "alive" ? 200 : 401,
          text: async () => key === "alive" ? "" : JSON.stringify({ detail: { code: "invalid_api_key", message: "bad key" } }),
        } as Response;
      })
    );
    // نثبّت أول مفتاح على الميت عشان الاختبار مش يعتمد على ترتيب التدوير.
    const first = await postElevenTTS("voice-x", { text: "سلام" });
    expect(first.ok).toBe(false);
    vi.stubEnv("ELEVEN_LABS2", "alive");
    // الميت اتسجل — أي محاولة جاية ما بتلمسهوش أصلًا.
    expect(elevenKeyAttempts().includes("dead")).toBe(false);
    const second = await postElevenTTS("voice-x", { text: "سلام" });
    expect(second.ok).toBe(true);
    const keysTried = fetchCalls.flat();
    expect(keysTried.filter((k) => k === "dead").length).toBeLessThanOrEqual(1);
    vi.unstubAllGlobals();
  });
});
