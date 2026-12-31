import { afterEach, describe, expect, it, vi } from "vitest";

import { FreeAIProvider, validateFreeAiPayload } from "../freeai";
import { AiProviderError } from "../types";

const originalFetch = globalThis.fetch;
const originalKey = process.env.FREEAI_API_KEY;

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalKey === undefined) delete process.env.FREEAI_API_KEY;
  else process.env.FREEAI_API_KEY = originalKey;
  vi.restoreAllMocks();
});

describe("FreeAI provider", () => {
  it("registers FreeAI models in the core task preferences", async () => {
    const { TASK_MODEL_PREFERENCE } = await import("../routing");
    const { MODEL_REGISTRY } = await import("../models");

    for (const task of ["chat", "explain", "coding", "agent", "tutor"] as const) {
      const preference = TASK_MODEL_PREFERENCE[task] ?? [];
      expect(preference).toContain("cheaperinference/beam-contributor");
      expect(preference.indexOf("cheaperinference/beam-contributor")).toBeLessThan(
        preference.indexOf("cheaperinference/glyph-cluster"),
      );
      expect(preference.some((id) => id.startsWith("auto/"))).toBe(false);
    }
    for (const id of ["auto/coding:free", "auto/chat:free", "auto/reasoning:free"]) {
      expect(MODEL_REGISTRY.find((model) => model.id === id)?.enabled).toBe(false);
    }
  });

  it("routeCandidates includes FreeAI when it is configured", async () => {
    process.env.FREEAI_API_KEY = "test-freeai-key";
    const { routeCandidates } = await import("../routing");

    expect(routeCandidates("coding")).toContainEqual({
      provider: "freeai",
      model: "cheaperinference/beam-contributor",
    });
  });

  it("missing key => 503 without calling the network", async () => {
    delete process.env.FREEAI_API_KEY;
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(
      new FreeAIProvider().completeChat({ messages: [{ role: "user", content: "hi" }] }),
    ).rejects.toMatchObject({ status: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends an OpenAI-compatible request and normalizes the response", async () => {
    process.env.FREEAI_API_KEY = "test-freeai-key";
    let requestUrl = "";
    let requestInit: RequestInit | undefined;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestUrl = String(input);
      requestInit = init;
      return new Response(
        JSON.stringify({
          model: "auto/chat:free",
          choices: [{ message: { content: "hello" } }],
          usage: { prompt_tokens: 3, completion_tokens: 2 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const result = await new FreeAIProvider().completeChat({
      model: "auto/chat:free",
      messages: [{ role: "user", content: "hi" }],
      maxTokens: 123,
      retryOnRateLimit: false,
    });

    expect(requestUrl).toBe("https://www.freeai.com/api/v1/chat/completions");
    expect(new Headers(requestInit?.headers).get("authorization")).toBe("Bearer test-freeai-key");
    expect(JSON.parse(String(requestInit?.body))).toMatchObject({
      model: "auto/chat:free",
      max_tokens: 123,
    });
    expect(result).toMatchObject({
      provider: "freeai",
      model: "auto/chat:free",
      content: "hello",
      usage: { promptTokens: 3, completionTokens: 2 },
    });
  });

  it("empty assistant content => EMPTY_RESPONSE", async () => {
    process.env.FREEAI_API_KEY = "test-freeai-key";
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: "" } }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    ) as unknown as typeof fetch;

    await expect(
      new FreeAIProvider().completeChat({
        messages: [{ role: "user", content: "hi" }],
        retryOnRateLimit: false,
      }),
    ).rejects.toMatchObject({ status: 200, reasonCode: "EMPTY_RESPONSE" });
  });

  it("HTTP 200 error payload => retryable provider error", () => {
    let thrown: unknown;
    try {
      validateFreeAiPayload({ error: { code: 429, message: "rate limit" } });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(AiProviderError);
    expect(thrown).toMatchObject({ status: 429, reasonCode: "RATE_LIMIT" });
  });
});

describe("FreeAI streaming adapter", () => {
  it("parses SSE text, usage, and end chunk", async () => {
    process.env.FREEAI_API_KEY = "test-freeai-key";
    const body = [
      'data: {"model":"auto/chat:free","choices":[{"delta":{"content":"hel"}}]}',
      'data: {"choices":[{"delta":{"content":"lo"}}],"usage":{"prompt_tokens":2,"completion_tokens":2}}',
      "data: [DONE]",
      "",
    ].join("\n");
    globalThis.fetch = vi.fn(async () =>
      new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }),
    ) as unknown as typeof fetch;

    const { FreeAIStreamingAdapter } = await import("../streaming");
    const chunks: unknown[] = [];
    for await (const chunk of new FreeAIStreamingAdapter().streamChat({
      model: "auto/chat:free",
      messages: [{ role: "user", content: "hi" }],
    })) {
      chunks.push(chunk);
    }

    expect(chunks).toEqual([
      { type: "text", value: "hel" },
      { type: "text", value: "lo" },
      {
        type: "end",
        provider: "freeai",
        model: "auto/chat:free",
        usage: { promptTokens: 2, completionTokens: 2 },
      },
    ]);
  });
});
