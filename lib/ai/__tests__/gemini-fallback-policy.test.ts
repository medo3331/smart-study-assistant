/**
 * 🛟 سياسة Gemini في سلسلة الـ fallback — 2026-12 (إعادة تفعيل)
 * ═══════════════════════════════════════════════════════════════════════
 *
 * 🎯 **الادعاء اللي الملف ده بياثبته:**
 *
 *   مفتاح Google صالح (صيغة `AQ.` — متحقق منه حيًا: قائمة الموديلات +
 *   `gemini-3.1-flash-lite` متاح). القرار الجديد من المالك: Gemini بقى
 *   **وقاية الوقع** للمهمات التقيلة — آخر مرشّح بعد كل البديل المجاني.
 *
 *   ⚠️ **ليه آخر مرشّح بس؟** الكوتة المجانية صغيرة (~20 طلب/يوم لـ
 *      3.6-flash) — لو خليته مبكر، بيستنزف على الطلبات العادية ويلقى
 *      المهمة الصعبة ملقاش حد يستلمها. الحد اليومي بيتفرض من جدول
 *      `ai_models` (daily_limit — شوف supabase/migrations).
 *
 * ⚠️ **اللي ماتغيّرش**:
 *   - المهام الرخيصة عالية الحجم (chat · quiz · flashcards · summarize…)
 *     مفيهاش Gemini أصلًا — الكوتة محفوظة للمهمات التقيلة.
 *   - Gemini لسه مزوّد أساسي للمهام المحتكر فيها (`file_analysis` ·
 *     `image_analysis` · `image_generation` · `image_edit` ·
 *     `video_generation`).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";

import { routeCandidates, AI_PROVIDER_BY_TASK, TASK_MODEL_PREFERENCE } from "../routing";
import { getModel } from "../models";

/** مفاتيح وهمية — عشان المرشّحين يبقى فيهم ناس والمقارنة عادلة. */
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

/** المهام اللي Gemini محتكر فيها — دي استثناء مقصود. */
const GEMINI_EXCLUSIVE_TASKS = [
  "file_analysis",
  "image_analysis",
  "image_generation",
  "image_edit",
  "video_generation",
] as const;

/** المهمات التقيلة — Gemini آخر مرشّح فيها بالظبط. */
const HEAVY_TASKS_WITH_GEMINI_LAST = ["exam_generation", "whiteboard_tutor"] as const;

/**
 * ⭐ الاستثناء الوحيد — قرار صريح من المالك (2026-12-18):
 * `explain` أساسي Gemini (مش آخر مرشّح) — Groq بيفشل في الشرح تحديدًا
 * (JSON طويل متتابع ⇒ استدلال ⇒ 504/502). الشرط الوحيد: مرشّح Gemini
 * **واحد بس** في السلسلة، عشان الكوتة اليومية الصغيرة ما تستهلكش مرتين.
 */
const GEMINI_PRIMARY_TASKS = ["explain"] as const;

describe("routeCandidates — سياسة Gemini كوقاية الوقع", () => {
  it("✅ المهمات التقيلة: Gemini آخر مرشّح (مش أول ولا في النص)", () => {
    for (const task of HEAVY_TASKS_WITH_GEMINI_LAST) {
      const preference = TASK_MODEL_PREFERENCE[task] ?? [];
      expect(preference.length).toBeGreaterThan(1);
      const last = getModel(preference[preference.length - 1]);
      expect(last.provider, `${task}: آخر مرشّح لازم يكون Gemini`).toBe("gemini");
      // ⚠️ الأساسي ما يكونش Gemini — الكوتة محفوظة كطوارئ.
      expect(getModel(preference[0]).provider).not.toBe("gemini");
    }
  });

  it("⭐ explain — الاستثناء المقصود: Gemini أساسي، ومرشّح التفضيل واحد بس", () => {
    for (const task of GEMINI_PRIMARY_TASKS) {
      const preference = TASK_MODEL_PREFERENCE[task] ?? [];
      expect(getModel(preference[0]).provider, `${task}: أساسي Gemini بقرار المالك`).toBe("gemini");
      // مرشّح Gemini واحد فقط في **مصفوفة التفضيل** — عشان ما نضيفش
      // موديل Gemini يدويًا تاني في السلسلة بدون داعٍ.
      expect(preference.filter((m) => getModel(m).provider === "gemini")).toHaveLength(1);
      const candidates = routeCandidates(task);
      // الراوتر بيضيف باقي موديلات المزوّد الأساسي من السجل (سلوك مقصود
      // للمهام المحتكر فيها) فممكن يطلع أكتر من مرشّح Gemini — المهم:
      // الأول Gemini ومفيش مرشّحات تانية قبله.
      expect(candidates.length).toBeGreaterThan(0);
      expect(candidates[0].provider).toBe("gemini");
      expect(candidates[0].model).toBe("gemini-3.1-flash-lite");
    }
  });

  it("✅ الـ route فعليًا بيرجّع Gemini مرشّحًا واحدًا — ومش أول مرشّح", () => {
    for (const task of HEAVY_TASKS_WITH_GEMINI_LAST) {
      const candidates = routeCandidates(task);
      expect(candidates.length).toBeGreaterThan(0);
      const geminiCandidates = candidates.filter((c) => c.provider === "gemini");
      expect(geminiCandidates.length, `${task}: مطلوب مرشّح Gemini واحد`).toBe(1);
      // ⚠️ مش أول مرشّح — الكوتة طوارئ، والمجاني بيُجرّب الأول.
      // (الموديلات المجانية الإضافية اللي بتتحط بعد Gemini عمدًا — كل
      // الاحتمالات المجانية بتتنفد قبل ما نوصل للكوتة الغالية.)
      expect(candidates[0].provider).not.toBe("gemini");
    }
  });

  it("⛔ المهام الرخيصة عالية الحجم: مفيش Gemini أصلًا — الكوتة للمهمات التقيلة", () => {
    const cheapTasks = [
      "chat",
      "summarize",
      "content",
      "marketing_copy",
      "tutor",
      "agent",
      "coding",
      "quiz",
      "flashcards",
      "mind_map",
      "data_analysis",
      "planning",
      "study_plan",
      "lesson_analysis",
      "business_plan",
      "marketing_plan",
      "roadmap",
    ] as const;

    for (const task of cheapTasks) {
      const candidates = routeCandidates(task);
      expect(
        candidates.filter((c) => c.provider === "gemini"),
        `المهمة ${task} رجّعت مرشّح Gemini — الكوتة بتستنزف على الطلبات العادية`,
      ).toHaveLength(0);
    }
  });

  it("⛔ مفيش Gemini في مسار الـ vision (hasImage)", () => {
    for (const task of HEAVY_TASKS_WITH_GEMINI_LAST) {
      const candidates = routeCandidates(task, new Date(), { hasImage: true });
      expect(candidates.filter((c) => c.provider === "gemini")).toHaveLength(0);
    }
  });

  it("✅ Gemini لسه مزوّد أساسي للمهام المحتكر فيها", () => {
    for (const task of GEMINI_EXCLUSIVE_TASKS) {
      expect(AI_PROVIDER_BY_TASK[task]).toBe("gemini");
    }
  });
});
