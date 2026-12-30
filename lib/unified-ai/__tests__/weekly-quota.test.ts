import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  reserve: vi.fn(),
  settle: vi.fn(),
  refund: vi.fn(),
  record: vi.fn(),
}));

vi.mock("@/lib/ai/weekly-model-quota", () => ({
  reserveWeeklyModelQuota: h.reserve,
  settleWeeklyModelQuota: h.settle,
  refundWeeklyModelQuota: h.refund,
  weeklyQuotaIdempotencyKey: (...parts: unknown[]) => parts.join(":"),
}));
vi.mock("@/lib/ai/usage-accounting", () => ({ recordAiUsage: h.record }));
vi.mock("@/lib/ai/usage-scheduler", () => ({
  scheduleUsageRecording: async (run: () => Promise<unknown>) => { await run(); },
}));

import { unifiedAI } from "../unified-ai";

const usage = {
  userId: "user-1",
  operationId: "operation-1",
  idempotencyKey: "request-1",
  source: "server" as const,
};

beforeEach(() => {
  vi.stubEnv("GROQ_API_KEY", "test-groq");
  vi.stubEnv("NVIDIA_API_KEY", "");
  vi.stubEnv("OPENROUTER_API_KEY", "");
  vi.stubEnv("GEMINI_API_KEY", "");
  h.reserve.mockReset();
  h.settle.mockReset();
  h.refund.mockReset();
  h.record.mockReset();
  h.settle.mockResolvedValue(undefined);
  h.refund.mockResolvedValue(undefined);
  h.record.mockResolvedValue(undefined);
  let call = 0;
  h.reserve.mockImplementation(async () => {
    call += 1;
    return call === 1
      ? { allowed: false, reservation: null }
      : { allowed: true, reservation: { idempotencyKey: `reservation-${call}` } };
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("weekly quota in unified AI", () => {
  it("skips the exhausted primary model and settles a successful fallback", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({
        choices: [{ message: { content: "fallback answer" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 20, completion_tokens: 10 },
      }),
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await unifiedAI({ prompt: "اشرحلي", language: "ar", usage });

    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(h.reserve).toHaveBeenCalledTimes(2);
    expect(h.settle).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: "reservation-2" }),
      { promptTokens: 20, completionTokens: 10 },
    );
  });
});
