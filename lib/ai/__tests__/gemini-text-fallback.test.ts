/**
 * ♻️ Gemini رجع مرشّحًا مشروعًا في المهام النصّية — B4-ROUTER (2026-12-18)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * 🎯 **اللي الملف ده بياثبته:**
 *
 *   المفتاح اتصحّح واتحقَّق منه حيًا (`gemini-3.6-flash` ⇒ 200)، فـ
 *   `routeCandidates` بيرجّع Gemini تاني — بس **بمكان محسوب**:
 *
 *   ١) `explain` — أساسي (`gemini-3.6-flash`): سياق 1M ياخد المحاضرة كاملة.
 *   ٢) `chat` · `study_plan` · `lesson_analysis` — **آخر احتياطي** فقط:
 *      لو كل موديلات Groq/NVIDIA ضغطت.
 *   ٣) المهام المحتكرة لـ Gemini زي ما هي (`file_analysis` · `image_analysis`
 *      · `image_generation` · `image_edit` · `video_generation`).
 *
 * ⚠️ **عقد الحماية اللي فضل قايم:** من غير مفتاح Gemini صالح، صفر مرشّحات
 *    Gemini في المهام النصّية — نداء مضمون الفشل ممنوع يدخل السلسلة أبدًا
 *    (ده الدرس من حادثة 2026-11-12: مفتاح NVIDIA متحط في مكان Gemini).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";

import { routeCandidates, AI_PROVIDER_BY_TASK } from "../routing";

/** مفاتيح وهمية للمزوّدات — الراوتر بيبص على الوجود بس، مش الصلاحية. */
const FAKE_KEYS: Record<string, string> = {
  GEMINI_API_KEY: "AIza-fake-key-for-routing-test",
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

/** المهام اللي Gemini محتكر فيها — دي استثناء مقصود مش بيتغير. */
const GEMINI_EXCLUSIVE_TASKS = [
  "file_analysis",
  "image_analysis",
  "image_generation",
  "image_edit",
  "video_generation",
] as const;

describe("routeCandidates — Gemini مرشّح نصّي محسوب", () => {
  it("✅ الشرح أساسيه Gemini — أول مرشّح في السلسلة", () => {
    const candidates = routeCandidates("explain");
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates[0]).toMatchObject({ provider: "gemini", model: "gemini-3.6-flash" });
  });

  it("✅ الشات فيه Gemini كاحتياطي — موجود ومش أول مرشّح", () => {
    const candidates = routeCandidates("chat");
    const geminiIdx = candidates.findIndex((c) => c.provider === "gemini");
    expect(geminiIdx).toBeGreaterThan(0); // موجود، وبعد المرشّح الأساسي
    expect(candidates[geminiIdx].model).toBe("gemini-3.6-flash");
    expect(candidates[0].provider).not.toBe("gemini");
  });

  it("✅ موجود كاحتياطي في study_plan و lesson_analysis كمان", () => {
    for (const task of ["study_plan", "lesson_analysis"] as const) {
      const candidates = routeCandidates(task);
      const geminiIdx = candidates.findIndex((c) => c.provider === "gemini");
      expect(geminiIdx, `المهمة ${task}: مفيش مرشّح Gemini`).toBeGreaterThan(0);
    }
  });

  it("🛡️ من غير مفتاح Gemini ⇒ صفر مرشّحات Gemini في كل المهام النصّية", () => {
    delete process.env.GEMINI_API_KEY;
    const textTasks = [
      "chat",
      "explain",
      "summarize",
      "content",
      "marketing_copy",
      "tutor",
      "agent",
      "coding",
      "quiz",
      "flashcards",
      "study_plan",
      "lesson_analysis",
      "mind_map",
      "data_analysis",
      "planning",
      "business_plan",
      "marketing_plan",
      "roadmap",
      "rag_embeddings",
    ] as const;

    for (const task of textTasks) {
      const candidates = routeCandidates(task);
      expect(
        candidates.filter((c) => c.provider === "gemini"),
        `المهمة ${task} رجّعت مرشّح Gemini من غير مفتاح`,
      ).toHaveLength(0);
    }
  });

  it("✅ Gemini لسه مزوّد أساسي للمهام المحتكر فيها", () => {
    for (const task of GEMINI_EXCLUSIVE_TASKS) {
      expect(AI_PROVIDER_BY_TASK[task]).toBe("gemini");
    }
  });
});
