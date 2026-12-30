import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  calculateWeeklyQuotaUnits,
  estimateWeeklyQuotaUnits,
  getWeeklyQuotaStatus,
  refundWeeklyModelQuota,
  reserveWeeklyModelQuota,
  settleWeeklyModelQuota,
  weeklyModelQuotaPolicy,
  weeklyQuotaWeekStart,
} from "../weekly-model-quota";

const MODEL = "openai/gpt-oss-20b";
const input = { messages: [{ role: "user" as const, content: "hello" }] };

function mockClient(result: unknown) {
  const rpc = vi.fn().mockResolvedValue(result);
  return { rpc, client: { rpc } as unknown as SupabaseClient };
}

function reserveRow(overrides: Record<string, unknown> = {}) {
  return {
    data: [{
      allowed: true,
      used_units: 100,
      used_requests: 1,
      remaining_units: 900,
      remaining_requests: 4,
      reset_at: "2026-01-05T00:00:00.000Z",
      already_reserved: false,
      ...overrides,
    }],
    error: null,
  };
}

beforeEach(() => {
  vi.stubEnv("WEEKLY_MODEL_QUOTA_UNITS", "1000");
  vi.stubEnv("WEEKLY_MODEL_QUOTA_REQUESTS", "5");
  vi.stubEnv("WEEKLY_MODEL_QUOTA_FAIL_CLOSED", "false");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("weekly model quota policy and metering", () => {
  it("only enables registry-confirmed free models", () => {
    expect(weeklyModelQuotaPolicy(MODEL)).toMatchObject({ weight: 1, weeklyUnits: 1000, weeklyRequests: 5 });
    expect(weeklyModelQuotaPolicy("nvidia/nemotron-3-ultra-550b-a55b")).toBeNull();
    expect(weeklyModelQuotaPolicy("nvidia/nemotron-3.5-super-vl:free")).toMatchObject({ weight: 3 });
  });

  it("weights output tokens and model capability", () => {
    const policy = weeklyModelQuotaPolicy("nvidia/nemotron-3.5-super-vl:free")!;
    expect(calculateWeeklyQuotaUnits(policy, { promptTokens: 1000, completionTokens: 500 })).toBe(6000);
    expect(calculateWeeklyQuotaUnits(policy, { promptTokens: null as never, completionTokens: 500 })).toBeNull();
  });

  it("estimates before the call without trusting client token counts", () => {
    expect(estimateWeeklyQuotaUnits(MODEL, {
      ...input,
      maxTokens: 100,
    })).toBe(202);
  });

});

describe("weekly model quota RPC contract", () => {
  it("reserves with server-side limits and returns a reservation", async () => {
    const { client, rpc } = mockClient(reserveRow());
    const result = await reserveWeeklyModelQuota({
      userId: "user-1",
      modelId: MODEL,
      idempotencyKey: "request-1",
      input,
      supabase: client,
    });

    expect(result.allowed).toBe(true);
    expect(result.reservation?.estimatedUnits).toBeGreaterThan(0);
    expect(rpc).toHaveBeenCalledWith("reserve_weekly_model_quota", expect.objectContaining({
      p_user_id: "user-1",
      p_model_id: MODEL,
      p_idempotency_key: "request-1",
      p_weekly_units_limit: 1000,
      p_weekly_requests_limit: 5,
    }));
  });

  it("rejects an exhausted model without creating a reservation", async () => {
    const { client } = mockClient(reserveRow({ allowed: false, remaining_units: 0, remaining_requests: 0 }));
    const result = await reserveWeeklyModelQuota({
      userId: "user-1",
      modelId: MODEL,
      idempotencyKey: "request-2",
      input,
      supabase: client,
    });
    expect(result).toMatchObject({ allowed: false, reservation: null, remainingUnits: 0 });
  });

  it("settles actual usage and refunds by the same idempotency key", async () => {
    const { client, rpc } = mockClient(reserveRow());
    const reserved = await reserveWeeklyModelQuota({
      userId: "user-1",
      modelId: MODEL,
      idempotencyKey: "request-3",
      input,
      supabase: client,
    });
    rpc.mockResolvedValue({ data: null, error: null });

    await settleWeeklyModelQuota(reserved.reservation, { promptTokens: 100, completionTokens: 50 });
    expect(rpc).toHaveBeenLastCalledWith("settle_weekly_model_quota", expect.objectContaining({
      p_idempotency_key: "request-3",
      p_actual_units: 200,
      p_input_tokens: 100,
      p_output_tokens: 50,
    }));

    await refundWeeklyModelQuota(reserved.reservation);
    expect(rpc).toHaveBeenLastCalledWith("refund_weekly_model_quota", expect.objectContaining({
      p_user_id: "user-1",
      p_model_id: MODEL,
      p_idempotency_key: "request-3",
    }));
  });

  it("fails open by default and fail-closed when explicitly enabled", async () => {
    const { client, rpc } = mockClient(reserveRow());
    rpc.mockRejectedValue(new Error("migration missing"));
    const args = { userId: "user-1", modelId: MODEL, idempotencyKey: "request-4", input, supabase: client };

    const open = await reserveWeeklyModelQuota(args);
    expect(open).toMatchObject({ allowed: true, degraded: true, reservation: null });

    vi.stubEnv("WEEKLY_MODEL_QUOTA_FAIL_CLOSED", "true");
    const closed = await reserveWeeklyModelQuota(args);
    expect(closed).toMatchObject({ allowed: false, degraded: true, reservation: null });
  });

  it("reports weekly status: remaining, percent (max of units/requests), headline model", async () => {
    // 2026-12-28 is a Monday (UTC). Limits are stubbed: 1000 units / 5 requests.
    const wed = new Date("2026-12-30T10:00:00.000Z"); // Wednesday same week
    expect(weeklyQuotaWeekStart(wed).toISOString().slice(0, 10)).toBe("2026-12-28");

    const chain: Record<string, unknown> = {
      select: vi.fn().mockImplementation(() => chain),
      eq: vi.fn().mockImplementation(() => chain),
      then: (resolve: (v: unknown) => void) =>
        resolve({
          data: [{ model_id: MODEL, used_units: 500, used_requests: 4 }],
          error: null,
        }),
    };
    const from = vi.fn().mockReturnValue(chain);
    const client = { from } as unknown as SupabaseClient;

    const status = await getWeeklyQuotaStatus({ userId: "user-1", supabase: client, now: wed });
    expect(status.degraded).toBe(false);
    expect(status.weekStart).toBe("2026-12-28");
    expect(status.resetAt).toBe("2027-01-04T00:00:00.000Z");
    expect(status.headlineModelId).toBe(MODEL);
    // units: 500/1000 = 50% · requests: 4/5 = 80% ⇒ percentUsed = 80 (الأقرب للاستنفاد)
    expect(status.models.find((m) => m.modelId === MODEL)).toMatchObject({
      usedUnits: 500,
      usedRequests: 4,
      remainingUnits: 500,
      remainingRequests: 1,
      percentUsed: 80,
    });
    // unused free models still listed at full remaining
    const other = status.models.find((m) => m.modelId !== MODEL);
    expect(other?.percentUsed).toBe(0);
  });

  it("status is degraded (not a crash) when the table is missing", async () => {
    const chain: Record<string, unknown> = {
      select: vi.fn().mockImplementation(() => chain),
      eq: vi.fn().mockImplementation(() => chain),
      then: (resolve: (v: unknown) => void) => resolve({ data: null, error: { message: "relation does not exist" } }),
    };
    const from = vi.fn().mockReturnValue(chain);
    const client = { from } as unknown as SupabaseClient;
    const status = await getWeeklyQuotaStatus({ userId: "user-1", supabase: client, now: new Date("2026-12-30T10:00:00.000Z") });
    expect(status).toMatchObject({ degraded: true, models: [], headlineModelId: null });
  });

  it("does not treat permission or connection errors as a missing migration", async () => {
    const { client, rpc } = mockClient(reserveRow());
    rpc.mockRejectedValue(new Error("reserve_weekly_model_quota: forbidden"));
    const result = await reserveWeeklyModelQuota({
      userId: "user-1",
      modelId: MODEL,
      idempotencyKey: "request-5",
      input,
      supabase: client,
    });
    expect(result).toMatchObject({ allowed: false, degraded: true, reservation: null });
  });
});
