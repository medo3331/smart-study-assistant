import { afterEach, describe, expect, it, vi } from "vitest";

import type { AiProviderName } from "../types";
import { AiProviderError } from "../types";
import type { AiChatRequest } from "../types";
import type { AiStreamChunk } from "../streaming";

vi.mock("../routing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../routing")>();
  return {
    ...actual,
    routeCandidates: () => [
      { provider: "groq" as const, model: "groq-model" },
      { provider: "openrouter" as const, model: "free-a" },
      { provider: "openrouter" as const, model: "free-b" },
    ],
  };
});

import { __setStreamingAdapterLookupForTests, streamWithFallback } from "../streaming-fallback";

describe("stream fallback with multiple OpenRouter free models", () => {
  afterEach(() => {
    __setStreamingAdapterLookupForTests(null);
  });

  it("tries the next OpenRouter model after a 429 instead of skipping the provider", async () => {
    const calls: Array<{ provider: AiProviderName; model?: string }> = [];
    __setStreamingAdapterLookupForTests((provider) => ({
      name: provider,
      async *streamChat(input: AiChatRequest): AsyncGenerator<AiStreamChunk, void, undefined> {
        const model = input.model;
        calls.push({ provider, model });
        if (provider !== "openrouter") {
          throw new AiProviderError("provider unavailable", 503, provider);
        }
        if (model === "free-a") {
          throw new AiProviderError("quota reached", 429, provider, "RATE_LIMIT");
        }
        yield { type: "end", provider, model: model ?? "default" };
      },
    }));

    const chunks: AiStreamChunk[] = [];
    for await (const chunk of streamWithFallback("chat", {
      messages: [{ role: "user", content: "hello" }],
    })) {
      chunks.push(chunk);
    }

    expect(calls.filter((call) => call.provider === "openrouter").map((call) => call.model)).toEqual([
      "free-a",
      "free-b",
    ]);
    expect(chunks.at(-1)).toMatchObject({ type: "end", model: "free-b" });
  });
});
