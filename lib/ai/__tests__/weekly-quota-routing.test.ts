import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  reserve: vi.fn(),
  settle: vi.fn(),
  refund: vi.fn(),
}));

vi.mock("../weekly-model-quota", () => ({
  reserveWeeklyModelQuota: h.reserve,
  settleWeeklyModelQuota: h.settle,
  refundWeeklyModelQuota: h.refund,
  weeklyQuotaIdempotencyKey: (...parts: unknown[]) => parts.join(":"),
}));

vi.mock("../usage-accounting", () => ({ recordAiUsage: vi.fn() }));
vi.mock("../usage-scheduler", () => ({ scheduleUsageRecording: vi.fn() }));

import { AiRouter } from "../routing";
import type { AiChatRequest, AiTextProvider } from "../types";

const FIRST = "openai/gpt-oss-120b";
const SECOND = "openai/gpt-oss-20b";

beforeEach(() => {
  vi.stubEnv("GROQ_API_KEY", "test-groq");
  vi.stubEnv("NVIDIA_API_KEY", "");
  vi.stubEnv("OPENROUTER_API_KEY", "");
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("AI_ALLOW_PAID_MODELS", "false");
  h.reserve.mockReset();
  h.settle.mockReset();
  h.refund.mockReset();
  h.reserve.mockImplementation(async ({ modelId }: { modelId: string }) => (
    modelId === FIRST
      ? { allowed: false, reservation: null }
      : { allowed: true, reservation: null }
  ));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("weekly quota in the non-streaming router", () => {
  it("does not call an exhausted model and tries the next candidate", async () => {
    const calls: Array<string | undefined> = [];
    const provider: AiTextProvider = {
      name: "groq",
      completeChat: async (input: AiChatRequest) => {
        calls.push(input.model);
        return {
          provider: "groq",
          model: input.model ?? "unknown",
          content: "ok",
          payload: {},
          usage: { promptTokens: 1, completionTokens: 1 },
        };
      },
    };
    const router = new AiRouter([provider]);
    const result = await router.completeChat("chat", {
      messages: [{ role: "user", content: "hello" }],
    }, {
      operationId: "operation-1",
      idempotencyKey: "request-1",
      source: "server",
      userId: "user-1",
    });

    expect(calls).toEqual([SECOND]);
    expect(h.reserve).toHaveBeenCalledTimes(2);
    expect(result.model).toBe(SECOND);
  });
});
