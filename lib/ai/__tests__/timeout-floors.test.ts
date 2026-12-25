import { describe, it, expect } from "vitest";

import { resolveNvidiaTimeoutMs, NVIDIA_TIMEOUT_MS, NVIDIA_REASONING_TIMEOUT_MS, NVIDIA_MAX_TIMEOUT_MS } from "../nvidia";
import { TASK_TIMEOUT_FLOOR_MS } from "../routing";

/**
 * ⏱️ اختبارات أرضيات المهلة (2026-12-18).
 *
 * السياق: أحداث إنتاج حقيقية — `explain` على groq-120b وقع TIMEOUT عند 21.5s
 * و`explain`/`lesson-whiteboard` على nemotron-ultra وقعوا TIMEOUT عند 30.0s
 * بالظبط (4 مرات) رغم إن الموديلات كانت بتحاول تولّد JSON طويل.
 * الإصلاح: أرضية مهلة لكل مهمة في الراوتر + مهلة أعلى للموديل الاستدلالي.
 */
describe("مهلة NVIDIA حسب الموديل", () => {
  it("الموديل السريع (lightning) ياخد الافتراضية 30s لو مفيش طلب صريح", () => {
    expect(resolveNvidiaTimeoutMs(undefined, "nvidia/nemotron-3.5-lightning-30b-a3b")).toBe(NVIDIA_TIMEOUT_MS);
  });

  it("موديل الاستدلال (ultra) ليه أرضية أعلى — مش 30s اللي كانت بتقعه كل مرة", () => {
    const t = resolveNvidiaTimeoutMs(undefined, "nvidia/nemotron-3-ultra-550b-a55b");
    expect(t).toBe(NVIDIA_REASONING_TIMEOUT_MS);
    expect(t).toBeGreaterThan(NVIDIA_TIMEOUT_MS);
  });

  it("طلب الراوتر الصريح الأطول من الأرضية يتحترم — والأقصر منها ماينزلش تحتها", () => {
    // ultra: أرضيته 75s ⇒ طلب 60s يترفع للأرضية.
    expect(resolveNvidiaTimeoutMs(60_000, "nvidia/nemotron-3-ultra-550b-a55b")).toBe(NVIDIA_REASONING_TIMEOUT_MS);
    // lightning: أرضيته 30s ⇒ طلب 60s يتحترم زي ما هو.
    expect(resolveNvidiaTimeoutMs(60_000, "nvidia/nemotron-3.5-lightning-30b-a3b")).toBe(60_000);
  });

  it("مفيش مهلة تتعدي السقف الأمان", () => {
    expect(resolveNvidiaTimeoutMs(999_999, "nvidia/nemotron-3-ultra-550b-a55b")).toBe(NVIDIA_MAX_TIMEOUT_MS);
  });

  it("قيم غير صالحة ترجع للأرضية مش NaN", () => {
    expect(resolveNvidiaTimeoutMs(Number.NaN, "nvidia/nemotron-3.5-lightning-30b-a3b")).toBe(NVIDIA_TIMEOUT_MS);
  });
});

describe("أرضية مهلة الراوتر حسب المهمة", () => {
  it("المهمات الاستدلالية الطويلة ليها أرضية 60s", () => {
    expect(TASK_TIMEOUT_FLOOR_MS.explain).toBe(60_000);
    expect(TASK_TIMEOUT_FLOOR_MS.whiteboard_tutor).toBe(60_000);
    expect(TASK_TIMEOUT_FLOOR_MS.exam_generation).toBe(60_000);
    expect(TASK_TIMEOUT_FLOOR_MS.lesson_analysis).toBe(60_000);
  });

  it("الشات السريع من غير أرضية — يفضل فشل سريع على fallback", () => {
    expect(TASK_TIMEOUT_FLOOR_MS.chat).toBeUndefined();
  });
});
