import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { getModelAccessPolicy } from "../model-access";
import { routeCandidates } from "../routing";
import { __resetOpenRouterQuotaForTests, markOpenRouterModelRateLimited } from "../openrouter-quota";

const ENV_KEYS = ["GROQ_API_KEY", "NVIDIA_API_KEY", "OPENROUTER_API_KEY", "AI_ALLOW_PAID_MODELS"] as const;
const originalEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ENV_KEYS) {
    originalEnv[key] = process.env[key];
    process.env[key] = key === "AI_ALLOW_PAID_MODELS" ? "false" : `test-${key}`;
  }
  __resetOpenRouterQuotaForTests();
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = originalEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  __resetOpenRouterQuotaForTests();
});

describe("OpenRouter free-model routing and access", () => {
  it("treats enabled registry free models as free access", () => {
    expect(getModelAccessPolicy("nvidia/nemotron-3.5-super-vl:free").access).toBe("free");
    expect(getModelAccessPolicy("nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free").access).toBe("free");
  });

  it("skips a quota-blocked model without removing another OpenRouter model", () => {
    const blocked = "nvidia/nemotron-3.5-lightning:free";
    const alternative = "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free";
    markOpenRouterModelRateLimited(blocked);

    const candidates = routeCandidates("chat");
    expect(candidates.some((candidate) => candidate.model === blocked)).toBe(false);
    expect(candidates.some((candidate) => candidate.provider === "openrouter" && candidate.model === alternative)).toBe(true);
  });
});
