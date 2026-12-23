import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  create: vi.fn(),
  recordAiUsage: vi.fn<(event: Record<string, unknown>) => Promise<void>>(async () => {}),
}));

vi.mock("openai", () => ({
  default: vi.fn(function () {
    return { chat: { completions: { create: h.create } } };
  }),
}));

vi.mock("../health", () => ({
  getProviderHealth: () => "OK",
  isConfigured: () => true,
  isUsable: () => true,
  recordProviderResult: () => {},
}));

vi.mock("../models", () => ({
  MODEL_REGISTRY: [],
  fallbackCandidatesFor: () => [],
  getModel: () => null,
  isModelSelectable: () => true,
  paidModelsAllowed: () => true,
}));

vi.mock("../model-state", () => ({
  getRuntimePriority: () => 0,
  isModelRuntimeEnabled: () => true,
}));

vi.mock("../magic-editions", () => ({
  magicEditionForPlan: () => null,
}));

vi.mock("../usage-accounting", () => ({
  recordAiUsage: h.recordAiUsage,
}));

import { completeChatWithProviderFallback } from "../routing";
import { AiProviderError } from "../types";

const providerEnvKeys = [
  "GROQ_API_KEY",
  "OPENROUTER_API_KEY",
  "MISTRAL_API_KEY",
  "TOGETHER_API_KEY",
  "CEREBRAS_API_KEY",
  "SAMBANOVA_API_KEY",
  "FIREWORKS_API_KEY",
  "HYPERBOLIC_API_KEY",
  "DEEPINFRA_API_KEY",
  "NOVITA_API_KEY",
];

describe("completeChatWithProviderFallback error metadata", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of providerEnvKeys) vi.stubEnv(key, "");
    vi.stubEnv("GROQ_API_KEY", "test-key");
    h.create.mockRejectedValue(new AiProviderError("rate limited", 429, "groq"));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("records the provider status without throwing a ReferenceError", async () => {
    const usage = {
      operationId: "operation-1",
      idempotencyKey: "key-1",
      source: "server" as const,
      userId: "user-1",
    };

    await expect(
      completeChatWithProviderFallback({
        messages: [{ role: "user", content: "hello" }],
        usage,
      }),
    ).rejects.toMatchObject({ status: 503 });

    expect(h.recordAiUsage).toHaveBeenCalledTimes(1);
    const event = h.recordAiUsage.mock.calls[0][0] as {
      metadata: { httpStatus?: number | null };
    };
    expect(event.metadata.httpStatus).toBe(429);
  });
});
