import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

// Mock the credit guard before importing the module under test so the
// reserve/refund calls are observable and controllable.
const guardMock = vi.fn();
const refundMock = vi.fn();

vi.mock("../ai-credit-guard", () => ({
  guardAiAccessAndReserve: (...args: unknown[]) => guardMock(...args),
  refundAiCreditIfNeeded: (...args: unknown[]) => refundMock(...args),
}));

import { extractLearningMemoryFromTurnMetered } from "../learning-memory";
import type { AiUsageContext } from "../usage-context";

function fakeSupabase() {
  const state = {
    memories: [] as Array<Record<string, unknown>>,
    events: [] as Array<Record<string, unknown>>,
  };
  const client = {
    from: (table: string) => {
      const filters: Array<[string, unknown]> = [];
      const query: Record<string, unknown> = {
        select: () => query,
        eq: (col: string, val: unknown) => {
          filters.push([col, val]);
          return query;
        },
        in: (col: string, val: unknown) => {
          filters.push([col, val]);
          return query;
        },
        order: () => query,
        limit: () => query,
        insert: async (value: unknown) => {
          if (table === "ai_memories") {
            state.memories.push(value as Record<string, unknown>);
          }
          if (table === "learning_memory_events") {
            state.events.push(value as Record<string, unknown>);
          }
          return { data: null, error: null };
        },
        upsert: async (value: unknown) => {
          if (table === "ai_memories") {
            state.memories.push(value as Record<string, unknown>);
          }
          return { data: null, error: null };
        },
        delete: () => query,
        update: () => query,
        then: (onFulfilled?: (v: unknown) => unknown) =>
          Promise.resolve({ data: [], error: null }).then(onFulfilled as never),
      };
      return query;
    },
  } as unknown as SupabaseClient;
  return { state, client };
}

const usage: AiUsageContext = {
  operationId: "op-1",
  idempotencyKey: "req-1",
  source: "server",
  userId: "user-1",
};

beforeEach(() => {
  vi.clearAllMocks();
  refundMock.mockResolvedValue(undefined);
});

describe("metered learning-memory extraction", () => {
  it("reserves credits, runs extraction, and keeps the charge on success", async () => {
    guardMock.mockResolvedValue({ ok: true, refId: "ai_req:op-1-memory" });
    const { state, client } = fakeSupabase();
    const extract = vi.fn().mockResolvedValue({
      ok: true,
      answer: JSON.stringify([{ kind: "goal", value: "Master programming" }]),
    });

    const result = await extractLearningMemoryFromTurnMetered({
      supabase: client,
      userId: "user-1",
      userText: "عايز أتعلم البرمجة من الصفر",
      assistantText: "ممتاز، هنبدأ بالأساسيات.",
      usage,
      extract,
    });

    expect(guardMock).toHaveBeenCalledOnce();
    const guardArgs = guardMock.mock.calls[0];
    expect(guardArgs[1]).toBe("user-1");
    expect(guardArgs[3]).toMatchObject({ cost: 1, skipUserWindowLimit: true });
    expect(guardArgs[3]).toMatchObject({ refId: "ai_req:op-1-memory" });
    expect(extract).toHaveBeenCalledOnce();
    expect(result).toEqual({ extracted: true, refunded: false, skipped: false });
    expect(refundMock).not.toHaveBeenCalled();
    expect(state.memories.length).toBeGreaterThan(0);
    expect(state.events.some((e) => e.event_type === "memory_saved")).toBe(true);
  });

  it("skips extraction without any provider call when the reserve fails", async () => {
    guardMock.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ code: "INSUFFICIENT_CREDITS" }), { status: 402 }),
    });
    const { state, client } = fakeSupabase();
    const extract = vi.fn();

    const result = await extractLearningMemoryFromTurnMetered({
      supabase: client,
      userId: "user-1",
      userText: "عايز أتعلم البرمجة من الصفر",
      assistantText: "ممتاز.",
      usage,
      extract,
    });

    expect(guardMock).toHaveBeenCalledOnce();
    expect(extract).not.toHaveBeenCalled();
    expect(result).toEqual({ extracted: false, refunded: false, skipped: true });
    expect(refundMock).not.toHaveBeenCalled();
    expect(state.memories).toHaveLength(0);
    expect(state.events).toHaveLength(0);
  });

  it("refunds the reserve when the extraction provider call throws", async () => {
    guardMock.mockResolvedValue({ ok: true, refId: "ai_req:op-1-memory" });
    const { client } = fakeSupabase();
    const extract = vi.fn().mockRejectedValue(new Error("provider down"));

    const result = await extractLearningMemoryFromTurnMetered({
      supabase: client,
      userId: "user-1",
      userText: "عايز أتعلم البرمجة",
      assistantText: "هنبدأ معًا.",
      usage,
      extract,
    });

    expect(extract).toHaveBeenCalledOnce();
    expect(refundMock).toHaveBeenCalledWith(client, "user-1", "ai_req:op-1-memory");
    expect(result).toEqual({ extracted: false, refunded: true, skipped: false });
  });

  it("refunds the reserve when the extraction returns ok:false", async () => {
    guardMock.mockResolvedValue({ ok: true, refId: "ai_req:op-1-memory" });
    const { client } = fakeSupabase();
    const extract = vi.fn().mockResolvedValue({ ok: false, answer: "" });

    const result = await extractLearningMemoryFromTurnMetered({
      supabase: client,
      userId: "user-1",
      userText: "عايز أتعلم البرمجة",
      assistantText: "هنبدأ معًا.",
      usage,
      extract,
    });

    expect(extract).toHaveBeenCalledOnce();
    expect(refundMock).toHaveBeenCalledWith(client, "user-1", "ai_req:op-1-memory");
    expect(result).toEqual({ extracted: false, refunded: true, skipped: false });
  });

  it("keeps the charge when extraction succeeds with zero candidates (valid empty parse)", async () => {
    guardMock.mockResolvedValue({ ok: true, refId: "ai_req:op-1-memory" });
    const { state, client } = fakeSupabase();
    const extract = vi.fn().mockResolvedValue({ ok: true, answer: "no memories found" });

    const result = await extractLearningMemoryFromTurnMetered({
      supabase: client,
      userId: "user-1",
      userText: "شكرًا على الشرح",
      assistantText: "العفو!",
      usage,
      extract,
    });

    expect(extract).toHaveBeenCalledOnce();
    expect(refundMock).not.toHaveBeenCalled();
    expect(result).toEqual({ extracted: true, refunded: false, skipped: false });
    expect(state.memories).toHaveLength(0);
  });

  it("skips extraction when the guard itself throws (infrastructure failure)", async () => {
    guardMock.mockRejectedValue(new Error("db connection lost"));
    const { state, client } = fakeSupabase();
    const extract = vi.fn();

    const result = await extractLearningMemoryFromTurnMetered({
      supabase: client,
      userId: "user-1",
      userText: "عايز أتعلم البرمجة",
      assistantText: "هنبدأ.",
      usage,
      extract,
    });

    expect(extract).not.toHaveBeenCalled();
    expect(result).toEqual({ extracted: false, refunded: false, skipped: true });
    expect(refundMock).not.toHaveBeenCalled();
    expect(state.memories).toHaveLength(0);
  });

  it("does not reserve or extract for too-short user text", async () => {
    const { client } = fakeSupabase();
    const extract = vi.fn();

    const result = await extractLearningMemoryFromTurnMetered({
      supabase: client,
      userId: "user-1",
      userText: "hi",
      assistantText: "hello",
      usage,
      extract,
    });

    expect(guardMock).not.toHaveBeenCalled();
    expect(extract).not.toHaveBeenCalled();
    expect(result).toEqual({ extracted: false, refunded: false, skipped: true });
  });

  it("labels the extraction usage with feature=learning_memory and -memory suffix", async () => {
    guardMock.mockResolvedValue({ ok: true, refId: "ai_req:op-1-memory" });
    const { client } = fakeSupabase();
    const extract = vi.fn().mockResolvedValue({ ok: true, answer: "[]" });

    await extractLearningMemoryFromTurnMetered({
      supabase: client,
      userId: "user-1",
      userText: "عايز أتعلم البرمجة",
      assistantText: "هنبدأ.",
      usage,
      extract,
    });

    const extractInput = extract.mock.calls[0][0];
    expect(extractInput.usage).toMatchObject({
      idempotencyKey: "req-1-memory",
      feature: "learning_memory",
    });
    expect(extractInput.usage.diagnostics).toMatchObject({
      reason: "durable_memory_extraction",
    });
  });
});
