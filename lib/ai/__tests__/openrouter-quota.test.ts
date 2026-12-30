import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetOpenRouterQuotaForTests,
  getOpenRouterQuotaSnapshot,
  isOpenRouterModelQuotaBlocked,
  markOpenRouterModelRateLimited,
  parseOpenRouterResetAt,
  recordOpenRouterQuotaResponse,
} from "../openrouter-quota";

describe("OpenRouter per-model quota", () => {
  beforeEach(() => {
    __resetOpenRouterQuotaForTests();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    __resetOpenRouterQuotaForTests();
  });

  it("parses relative, epoch, and HTTP reset values", () => {
    const now = Date.now();
    expect(parseOpenRouterResetAt("60", now)).toBe(now + 60_000);
    expect(parseOpenRouterResetAt("1767225600", now)).toBe(1_767_225_600_000);
    expect(parseOpenRouterResetAt(new Date(now + 5000).toUTCString(), now)).toBe(now + 5000);
  });

  it("blocks only the rate-limited model until reset", () => {
    recordOpenRouterQuotaResponse("free-a", new Response(null, {
      status: 429,
      headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "60" },
    }));

    expect(isOpenRouterModelQuotaBlocked("free-a")).toBe(true);
    expect(isOpenRouterModelQuotaBlocked("free-b")).toBe(false);
    expect(getOpenRouterQuotaSnapshot("free-a").remaining).toBe(0);

    vi.advanceTimersByTime(61_000);
    expect(isOpenRouterModelQuotaBlocked("free-a")).toBe(false);
  });

  it("uses a short default cooldown when reset headers are missing", () => {
    markOpenRouterModelRateLimited("free-a", { status: 429 });
    expect(isOpenRouterModelQuotaBlocked("free-a")).toBe(true);
    vi.advanceTimersByTime(61_000);
    expect(isOpenRouterModelQuotaBlocked("free-a")).toBe(false);
  });

  it("clears a previous cooldown after a successful quota response", () => {
    markOpenRouterModelRateLimited("free-a");
    recordOpenRouterQuotaResponse("free-a", new Response(null, {
      status: 200,
      headers: { "x-ratelimit-remaining": "10", "x-ratelimit-limit": "20" },
    }));

    expect(isOpenRouterModelQuotaBlocked("free-a")).toBe(false);
    expect(getOpenRouterQuotaSnapshot("free-a")).toMatchObject({ remaining: 10, limit: 20 });
  });
});
