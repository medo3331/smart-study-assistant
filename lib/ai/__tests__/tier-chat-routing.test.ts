import { describe, it, expect, beforeEach, afterEach } from "vitest";

import { routeCandidates, withTierChatPreference } from "../routing";

/** مفاتيح وهمية — same setup as gemini-fallback-policy tests. */
const FAKE_KEYS: Record<string, string> = {
  GEMINI_API_KEY: "AQ.AbFakeKeyForRoutingTestXxxxxxxxxxxxxxxxxxxxxxxx",
  GROQ_API_KEY: "gsk-fake-key-for-routing-test",
  NVIDIA_API_KEY: "nvapi-fake-key-for-routing-test",
  OPENROUTER_API_KEY: "sk-or-fake-key-for-routing-test",
};

let originalEnv: Record<string, string | undefined>;

beforeEach(() => {
  originalEnv = {};
  for (const [key, value] of Object.entries(FAKE_KEYS)) {
    originalEnv[key] = process.env[key];
    process.env[key] = value;
  }
});

afterEach(() => {
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("🆙 تفضيل الموديل حسب الباقة (Pro/Ultra → Gemini)", () => {
  it("Pro و Ultra في الدردشة: Gemini أول مرشّح", () => {
    const base = routeCandidates("chat");
    expect(base.length).toBeGreaterThan(0);
    for (const tier of ["pro", "ultra"] as const) {
      const out = withTierChatPreference("chat", base, tier);
      expect(out[0].model, tier).toBe("gemini-3.1-flash-lite");
      expect(out[0].provider, tier).toBe("gemini");
      // باقي المرشحين فضلوا بالترتيب من غير تكرار.
      expect(out.slice(1)).toEqual(base.filter((c) => c.model !== "gemini-3.1-flash-lite"));
    }
  });

  it("Free و Basic: القائمة كما هي — من غير Gemini", () => {
    const base = routeCandidates("chat");
    for (const tier of ["free", "basic"] as const) {
      const out = withTierChatPreference("chat", base, tier);
      expect(out).toEqual(base);
      expect(out.some((c) => c.model?.startsWith("gemini"))).toBe(false);
    }
  });

  it("المهمات التانية مش متأثرة بالباقة", () => {
    const explain = routeCandidates("explain");
    expect(withTierChatPreference("explain", explain, "pro")).toEqual(explain);
    expect(withTierChatPreference("exam_generation", routeCandidates("exam_generation"), "ultra"))
      .toEqual(routeCandidates("exam_generation"));
  });

  it("لو Gemini غير متاح ⇒ بيرجع القائمة كما هي (fail-open)", () => {
    delete process.env.GEMINI_API_KEY;
    const base = routeCandidates("chat");
    const out = withTierChatPreference("chat", base, "pro");
    expect(out).toEqual(base);
  });
});
