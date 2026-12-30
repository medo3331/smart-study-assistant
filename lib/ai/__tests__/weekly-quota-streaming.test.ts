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

vi.mock("../routing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../routing")>();
  return {
    ...actual,
    routeCandidates: () => [
      { provider: "groq" as const, model: "free-a" },
      { provider: "groq" as const, model: "free-b" },
    ],
  };
});

import { __setStreamingAdapterLookupForTests, streamWithFallback } from "../streaming-fallback";
import type { AiChatRequest } from "../types";
import type { AiStreamChunk, AiStreamingProvider } from "../streaming";

const usage = {
  operationId: "operation-1",
  idempotencyKey: "request-1",
  source: "server" as const,
  userId: "user-1",
};

beforeEach(() => {
  h.reserve.mockReset();
  h.settle.mockReset();
  h.refund.mockReset();
  h.settle.mockResolvedValue(undefined);
  h.refund.mockResolvedValue(undefined);
  h.reserve.mockImplementation(async ({ modelId }: { modelId: string }) => (
    modelId === "free-a"
      ? { allowed: false, reservation: null }
      : { allowed: true, reservation: { modelId, idempotencyKey: "reservation-1" } }
  ));
});

afterEach(() => {
  __setStreamingAdapterLookupForTests(null);
});

describe("weekly quota streaming fallback", () => {
  it("skips an exhausted model and settles the next model's actual usage", async () => {
    const calls: Array<string | undefined> = [];
    __setStreamingAdapterLookupForTests((provider) => ({
      name: provider,
      async *streamChat(input: AiChatRequest): AsyncGenerator<AiStreamChunk, void, undefined> {
        calls.push(input.model);
        if (input.model === "free-a") throw new Error("exhausted model must not be called");
        yield {
          type: "end",
          provider,
          model: input.model ?? "unknown",
          usage: { promptTokens: 10, completionTokens: 5 },
        };
      },
    }) as AiStreamingProvider);

    const chunks: AiStreamChunk[] = [];
    for await (const chunk of streamWithFallback("chat", {
      messages: [{ role: "user", content: "hello" }],
    }, usage)) {
      chunks.push(chunk);
    }

    expect(calls).toEqual(["free-b"]);
    expect(h.reserve).toHaveBeenCalledTimes(2);
    expect(h.settle).toHaveBeenCalledWith(
      expect.objectContaining({ modelId: "free-b" }),
      { promptTokens: 10, completionTokens: 5 },
    );
    expect(chunks.at(-1)).toMatchObject({ type: "end", model: "free-b" });
  });
});
