/**
 * 🎯 عقد محاسبة المحاولات (R1) — كل محاولة مزوّد بياخد attemptNo فريد
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * 🚨 **الباج اللي الملف ده بيقفله:** `attemptNo` كان ثابت = 0 لكل المحاولات،
 *    ومفتاح التفرد في `ai_usage_events` هو (user_id, idempotency_key,
 *    attempt_no) مع ignoreDuplicates — فنجاح الـ fallback كان بيتعارض مع
 *    فشل الأساسي وبيترمى بصمت: الداشبورد بيقول «فشل» لطلب لمسته الطالب،
 *    وتوكنز الموديل اللي جاوب مفقودة.
 *
 * **العقود:**
 *   1. الأساسي يفشل (429×2) → fallback NVIDIA ينجح ⇒ حدثان بـ attemptNo
 *      مختلفان (0 فشل، 1 نجاح) — وحدث النجاح موجود فعلًا.
 *   2. NVIDIA fallback بيبيّن سجل المحادثة بنفس **الميزانية الإجمالية**
 *      بتاعة مسار Groq (مش سقف الدور بس).
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  recordAiUsage: vi.fn<(e: Record<string, unknown>) => Promise<void>>(async () => {}),
}));
vi.mock("@/lib/ai/usage-accounting", () => ({
  recordAiUsage: h.recordAiUsage,
}));
vi.mock("@/lib/ai/usage-scheduler", () => ({
  scheduleUsageRecording: async (run: () => Promise<unknown>) => {
    await run();
  },
}));

import { unifiedAI } from "../unified-ai";

const usage = {
  userId: "u1",
  feature: "chat" as const,
  operationId: "OP-R1",
  idempotencyKey: "KEY-R1",
  source: "server" as const,
};

const rateLimitedResponse = () => ({
  ok: false,
  status: 429,
  headers: { get: () => "0" },
  text: async () => "rate limit",
  json: async () => ({}),
});

const groqOkResponse = () => ({
  ok: false, // Groq فاشل دايمًا هنا — اللي هينجح هو NVIDIA
  status: 429,
  headers: { get: () => "0" },
  text: async () => "rate limit",
  json: async () => ({}),
});

const nvidiaOkResponse = () => ({
  ok: true,
  status: 200,
  headers: { get: () => null },
  json: async () => ({
    choices: [{ message: { content: "الرد من NVIDIA" }, finish_reason: "stop" }],
    usage: { prompt_tokens: 12, completion_tokens: 34 },
  }),
});

beforeEach(() => {
  h.recordAiUsage.mockClear();
  process.env.GROQ_API_KEY = "test-key";
  process.env.NVIDIA_API_KEY = "nvidia-test";
});

describe("محاسبة المحاولات — attemptNo فريد لكل محاولة", () => {
  it("✅ فشل Groq + نجاح NVIDIA ⇒ حدثان بـ attemptNo مختلفان وحدث النجاح مسجّل", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      return String(url).includes("integrate.api.nvidia.com") ? nvidiaOkResponse() : groqOkResponse();
    }) as unknown as typeof fetch;

    const res = await unifiedAI({ prompt: "اشرح DHCP", language: "ar", usage });

    expect(res.ok).toBe(true);
    if (res.ok) expect(res.answer).toContain("NVIDIA");

    const calls = h.recordAiUsage.mock.calls.map((c) => c[0]);
    // فشل Groq (failed_no_response) + نجاح NVIDIA (completed) — الاتنين مسجّلين.
    const statuses = calls.map((c) => c.status);
    expect(statuses).toContain("failed_no_response");
    expect(statuses).toContain("completed");

    const completed = calls.filter((c) => c.status === "completed");
    expect(completed.length).toBeGreaterThanOrEqual(1);
    expect(completed[0].provider).toBe("nvidia");
    // 🔑 النجاح بياخد attemptNo مختلف عن فشل الأساسي — مش كله 0.
    const failedAttemptNos = calls.filter((c) => c.status !== "completed").map((c) => c.attemptNo);
    for (const c of completed) {
      expect(failedAttemptNos).not.toContain(c.attemptNo);
    }
  });

  it("✅ NVIDIA fallback بيبيّن سجل المحادثة بالميزانية الإجمالية (مش سقف الدور بس)", async () => {
    let nvidiaMessages: Array<{ content: string }> = [];
    globalThis.fetch = vi.fn(async (url: unknown, init?: RequestInit) => {
      if (String(url).includes("integrate.api.nvidia.com")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { messages?: Array<{ content: string }> };
        nvidiaMessages = body.messages ?? [];
        return nvidiaOkResponse();
      }
      return rateLimitedResponse();
    }) as unknown as typeof fetch;

    // 12 دور × 2500 حرف = 30k حرف — من غير ميزانية إجمالية كانت هتتبعت كلها.
    const bigTurn = { role: "user" as const, content: "د".repeat(2500) };
    const res = await unifiedAI({
      prompt: "اشرح DHCP",
      language: "ar",
      usage,
      history: Array.from({ length: 12 }, () => ({ ...bigTurn })),
    });

    expect(res.ok).toBe(true);
    const historyChars = nvidiaMessages
      .slice(0, -1) // آخر رسالة هي prompt نفسه
      .reduce((sum, m) => sum + m.content.length, 0);
    // HISTORY_TOTAL_BUDGET = 9000 (بهامش سقف الدور الأخير).
    expect(historyChars).toBeLessThanOrEqual(9000 + 3000);
  });
});
