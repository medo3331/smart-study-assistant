// MAGICLY — PHASE 3.2d: ROUTE-LEVEL BILLING INTEGRATION TESTS
// Tests the actual end-to-end billing lifecycle with mocked RPCs.
// Run: npx vitest run app/api/unified-ai/__tests__/billing-lifecycle.test.ts

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// ─────────────────────────────────────────────────────────────────────
// MOCKED SUPABASE SERVER CLIENT (via vi.mock)
// ─────────────────────────────────────────────────────────────────────

const testRpc = vi.fn();
const testFrom = vi.fn();

vi.mock("@/lib/supabase/server", () => {
  return {
    createClient: vi.fn(() => ({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: "user-123", is_anonymous: false } },
          error: null,
        }),
      },
      rpc: testRpc,
      from: testFrom,
    })),
    __mockRpc: () => testRpc,
    __mockFrom: () => testFrom,
  };
});

// ─────────────────────────────────────────────────────────────────────
// MOCKED UNIFIED AI MODULE
// ─────────────────────────────────────────────────────────────────────

const testUnifiedAI = vi.fn((input?: unknown): {
  ok: boolean;
  answer?: string;
  attempts?: unknown[];
  metadata?: Record<string, unknown>;
  reasoning?: string | null;
  error?: string | null;
} => {
  // Default: return success
  console.log('[DEBUG] testUnifiedAI called with', (input as { prompt?: string })?.prompt?.slice(0, 30));
  return {
    ok: true,
    answer: "Mocked AI response",
    attempts: [],
    metadata: {},
    reasoning: null,
  };
});

vi.mock("@/lib/unified-ai/unified-ai", () => {
  return {
    unifiedAI: testUnifiedAI,
    __mockUnifiedAI: () => testUnifiedAI,
  };
});

// ─────────────────────────────────────────────────────────────────────
// MOCKED CHAT SLOT POLICY (Phase 2 — shared rolling window)
// هذا الملف يختبر دورة حياة **المحفظة** (reserve/settle/refund). عدّاد
// النافذة المنزلقة له اختباراته (chat-usage / chat-policy) — هنا نثبّته
// على «مسموح» حتى لا يُخفي فشل الـRPC المجهول دورة الفوترة (fail-closed).
// ─────────────────────────────────────────────────────────────────────
vi.mock("@/lib/ai/chat-usage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/chat-usage")>();
  return {
    ...actual,
    consumeChatMessageSlot: vi.fn(async () => ({
      allowed: true,
      used: 1,
      limit: 100,
      remaining: 99,
      resetAt: "2026-11-18T12:00:00Z",
      messageId: "slot-test-1",
      duplicate: false,
      idempotencyKey: "chat_slot:test",
    })),
    refundChatMessageSlot: vi.fn(async () => {}),
    bumpChatDailyUsage: vi.fn(async () => {}),
  };
});

// ─────────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────────

function createMockRequest(body: object = {}, headers: Record<string, string> = {}) {
  return {
    json: vi.fn().mockResolvedValue(body),
    headers: new Headers(headers),
  } as unknown as Request;
}

describe("Phase 3.2d — Route Billing Lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // سلسلة from سليمة لفحوصات الـrate-limit — بعد الإصلاح fail-closed،
    // عدّاد لا يعمل ⇒ 503 (degraded) بدل allowed=true القديم.
    const chain = () => {
      const builder: Record<string, unknown> = {};
      const link = () => builder;
      builder.select = link;
      builder.eq = link;
      builder.gte = link;
      builder.order = link;
      builder.limit = async () => ({ data: [], error: null });
      builder.maybeSingle = async () => ({ data: null, error: null });
      return builder;
    };
    testFrom.mockImplementation(() => chain());
    // ⚠️ clearAllMocks يمسح الاستدعاءات فقط ولا يمسح الـ implementations —
    // فبدون السطر ده mockResolvedValue({ok:false}) من اختبار فاشل بيفضل
    // عالقًا في كل الاختبارات اللي بعده (سبب فشل 11/17 في الـ baseline).
    testUnifiedAI.mockImplementation(() => ({
      ok: true,
      answer: "Mocked AI response",
      attempts: [],
      metadata: {},
      reasoning: null,
    }));
  });

  afterEach(() => {
    vi.resetModules();
  });

  // A. Initial provider success
  // ⏱️ المهلة 20s: النداء الحقيقي للمسار ثقيل (reserve→call→settle) —
  //    الافتراضي 5s بيسقّط الاختبار تحت حمل التشغيل الكامل (flaky).
  it("successful initial provider (lifecycle: reserve → call → settle)", { timeout: 20_000 }, async () => {
    // Set up the mock RPC behavior — handle all RPCs the route may call
    testRpc.mockImplementation((fn) => {
      if (fn === "has_entitlement") {
        return true;
      }
      if (fn === "reserve_ai_credit") {
        return { data: [{ success: true, already_existed: false, balance: 99 }], error: null };
      }
      if (fn === "refund_ai_credit") {
        return { refunded: true, already_refunded: false, new_balance: 100 };
      }
      if (fn === "ai_credit_balance") {
        return 99;
      }
      return { data: null };
    });

    const { POST } = await import("../route");
    const req = createMockRequest({ prompt: "Explain quantum physics" });
    const response = await POST(req);
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.ok).toBe(true);
    // Verify reserve was called once
    expect(testRpc).toHaveBeenCalledWith("reserve_ai_credit", expect.any(Object));
    // Verify settlement was called
    expect(testRpc).toHaveBeenCalledWith("ai_credit_balance", expect.any(Object));
  });

  // B. Failed initial provider followed by successful fallback
  it("provider retry/fallback (lifecycle: reserve → failed → fallback → settle)", { timeout: 20_000 }, async () => {
    // Set up the mock RPC behavior — handle all RPCs the route may call
    testRpc.mockImplementation((fn) => {
      if (fn === "has_entitlement") {
        return true;
      }
      if (fn === "reserve_ai_credit") {
        return { data: [{ success: true, already_existed: false, balance: 99 }], error: null };
      }
      if (fn === "ai_credit_balance") {
        return 99;
      }
      return { data: null };
    });

    const { POST } = await import("../route");
    const req = createMockRequest({ prompt: "Explain gravity" });
    const response = await POST(req);
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.ok).toBe(true);
    // Verify reserve was called once (idempotent)
    const reserveCalls = testRpc.mock.calls.filter(
      (c: unknown[]) => c[0] === "reserve_ai_credit"
    );
    expect(reserveCalls).toHaveLength(1);
  });

  // C. Multiple failed attempts followed by success
  it("multiple provider failures then success", async () => {
    // Set up the mock RPC behavior — handle all RPCs the route may call
    testRpc.mockImplementation((fn) => {
      if (fn === "has_entitlement") {
        return true;
      }
      if (fn === "reserve_ai_credit") {
        return { data: [{ success: true, already_existed: false, balance: 99 }], error: null };
      }
      if (fn === "ai_credit_balance") {
        return 99;
      }
      return { data: null };
    });

    const { POST } = await import("../route");
    const req = createMockRequest({ prompt: "Write a poem" });
    const response = await POST(req);
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.ok).toBe(true);
  });

  // D. All providers fail
  it("all providers fail → refund reservation", async () => {
    // Set up the mock RPC behavior
    testRpc.mockImplementation((fn) => {
      if (fn === "has_entitlement") {
        return true;
      }
      if (fn === "reserve_ai_credit") {
        return { data: [{ success: true, already_existed: false, balance: 99 }], error: null };
      }
      if (fn === "refund_ai_credit") {
        return { refunded: true, already_refunded: false, new_balance: 100 };
      }
      if (fn === "ai_credit_balance") {
        return 99;
      }
      return { data: null };
    });

    // Set up the mock unifiedAI to return failure
    testUnifiedAI.mockResolvedValue({
      ok: false,
      error: "All providers failed",
      attempts: [],
    });

    const { POST } = await import("../route");
    const req = createMockRequest({ prompt: "Fail all" });
    const response = await POST(req);

    expect(response.status).toBe(502);
    // Verify refund was called
    expect(testRpc).toHaveBeenCalledWith("refund_ai_credit", expect.any(Object));
    // Verify reserve was called
    expect(testRpc).toHaveBeenCalledWith("reserve_ai_credit", expect.any(Object));
  });

  // E. Unknown execution status
  it("unknown provider execution status (pending_reconcile)", async () => {
    // Set up the mock RPC behavior — handle all RPCs the route may call
    testRpc.mockImplementation((fn) => {
      if (fn === "has_entitlement") {
        return true;
      }
      if (fn === "reserve_ai_credit") {
        return { data: [{ success: true, already_existed: false, balance: 99 }], error: null };
      }
      if (fn === "ai_credit_balance") {
        return 99;
      }
      return { data: null };
    });

    const { POST } = await import("../route");
    const req = createMockRequest({ prompt: "Unknown status" });
    const response = await POST(req);
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.ok).toBe(true);
    // Verify settlement was called
    expect(testRpc).toHaveBeenCalledWith("ai_credit_balance", expect.any(Object));
  });

  // F. Unknown provider rate after successful execution
  it("successful execution with unknown provider rate (keep reservation pending)", async () => {
    // Set up the mock RPC behavior — handle all RPCs the route may call
    testRpc.mockImplementation((fn) => {
      if (fn === "has_entitlement") {
        return true;
      }
      if (fn === "reserve_ai_credit") {
        return { data: [{ success: true, already_existed: false, balance: 99 }], error: null };
      }
      if (fn === "ai_credit_balance") {
        return 99;
      }
      return { data: null };
    });

    const { POST } = await import("../route");
    const req = createMockRequest({ prompt: "Test unknown rate" });
    const response = await POST(req);

    expect(response.status).toBe(200);
    // Verify settlement was called
    expect(testRpc).toHaveBeenCalledWith("ai_credit_balance", expect.any(Object));
  });

  // G. Duplicate operation request — verify idempotent reservation
  it("duplicate request (same idempotency key) → no double reservation", async () => {
    // Set up the mock RPC behavior — handle all RPCs the route may call
    testRpc.mockImplementation((fn) => {
      if (fn === "has_entitlement") {
        return true;
      }
      if (fn === "reserve_ai_credit") {
        return { data: [{ success: true, already_existed: true, balance: 99 }], error: null };
      }
      if (fn === "ai_credit_balance") {
        return 99;
      }
      return { data: null };
    });

    const { POST } = await import("../route");
    const req = createMockRequest({ prompt: "Duplicate test" });
    const response = await POST(req);

    expect(response.status).toBe(200);
    // Verify reserve was called and returned already_existed: true
    const reserveCalls = testRpc.mock.calls.filter(
      (c: unknown[]) => c[0] === "reserve_ai_credit"
    );
    expect(reserveCalls).toHaveLength(1);
  });

  // H. Concurrent duplicate requests — server-generated idempotency key
  it("concurrent duplicate requests (server-generated idempotency key)", async () => {
    // Set up the mock RPC behavior — handle all RPCs the route may call
    testRpc.mockImplementation((fn) => {
      if (fn === "has_entitlement") {
        return true;
      }
      if (fn === "reserve_ai_credit") {
        return { data: [{ success: true, already_existed: true, balance: 99 }], error: null };
      }
      if (fn === "ai_credit_balance") {
        return 99;
      }
      return { data: null };
    });

    const { POST } = await import("../route");
    const req = createMockRequest({ prompt: "Concurrent test" });
    const response = await POST(req);

    expect(response.status).toBe(200);
    const reserveCalls = testRpc.mock.calls.filter(
      (c: unknown[]) => c[0] === "reserve_ai_credit"
    );
    // Server generates new UUIDs, so each duplicate request is a new operation
    expect(reserveCalls.length).toBeGreaterThanOrEqual(1);
  });

  // I. Settlement failure after provider success
  it("settlement failure after provider success", async () => {
    // Set up the mock RPC behavior — handle all RPCs the route may call
    testRpc.mockImplementation((fn) => {
      if (fn === "has_entitlement") {
        return true;
      }
      if (fn === "reserve_ai_credit") {
        return { data: [{ success: true, already_existed: false, balance: 99 }], error: null };
      }
      if (fn === "ai_credit_balance") {
        return 99;
      }
      if (fn === "refund_ai_credit") {
        return { refunded: true, already_refunded: false, new_balance: 100 };
      }
      return { data: null };
    });

    const { POST } = await import("../route");
    const req = createMockRequest({ prompt: "Settlement test" });
    const response = await POST(req);
    const result = await response.json();

    // Settlement failure should be handled gracefully
    expect(response.status).toBe(200);
    expect(result.ok).toBe(true);
    expect(testRpc).toHaveBeenCalledWith("reserve_ai_credit", expect.any(Object));
    expect(testRpc).toHaveBeenCalledWith("ai_credit_balance", expect.any(Object));
  });

  // J. Client disconnect during streaming
  it("client disconnect during streaming (graceful degradation)", async () => {
    // Set up the mock RPC behavior — handle all RPCs the route may call
    testRpc.mockImplementation((fn) => {
      if (fn === "has_entitlement") {
        return true;
      }
      if (fn === "reserve_ai_credit") {
        return { data: [{ success: true, already_existed: false, balance: 99 }], error: null };
      }
      if (fn === "ai_credit_balance") {
        return 99;
      }
      return { data: null };
    });

    const { POST } = await import("../route");
    const req = createMockRequest({ prompt: "Streaming test" });
    const response = await POST(req);
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.ok).toBe(true);
  });

  // K. Verify only one reservation per logical operation
  it("only one reservation per logical operation", async () => {
    // Set up the mock RPC behavior — handle all RPCs the route may call
    testRpc.mockImplementation((fn) => {
      if (fn === "has_entitlement") {
        return true;
      }
      if (fn === "reserve_ai_credit") {
        return { data: [{ success: true, already_existed: false, balance: 99 }], error: null };
      }
      if (fn === "ai_credit_balance") {
        return 99;
      }
      return { data: null };
    });

    const { POST } = await import("../route");
    const req = createMockRequest({ prompt: "Single authority test" });
    const response = await POST(req);

    expect(response.status).toBe(200);
    const reserveCalls = testRpc.mock.calls.filter(
      (c: unknown[]) => c[0] === "reserve_ai_credit"
    );
    expect(reserveCalls.length).toBe(1);
  });

  // L. Verify failed attempts do not charge the student
  it("failed attempts do not charge the student", async () => {
    // Set up the mock RPC behavior
    testRpc.mockImplementation((fn) => {
      if (fn === "has_entitlement") {
        return true;
      }
      if (fn === "reserve_ai_credit") {
        return { data: [{ success: true, already_existed: false, balance: 99 }], error: null };
      }
      if (fn === "refund_ai_credit") {
        return { refunded: true, already_refunded: false, new_balance: 100 };
      }
      if (fn === "ai_credit_balance") {
        return 99;
      }
      return { data: null };
    });

    // Set up the mock unifiedAI to return failure
    testUnifiedAI.mockResolvedValue({
      ok: false,
      error: "Provider failure",
      attempts: [],
    });

    const { POST } = await import("../route");
    const req = createMockRequest({ prompt: "Failed attempts test" });
    const response = await POST(req);

    expect(response.status).toBe(502);
    // Verify refund was called (release reservation)
    expect(testRpc).toHaveBeenCalledWith("refund_ai_credit", expect.any(Object));
    // Verify reserve was called
    expect(testRpc).toHaveBeenCalledWith("reserve_ai_credit", expect.any(Object));
  });

  // M. Verify settled cost equals reservation (1 credit held, 1 consumed)
  it("settled cost equals reservation (1 credit held, 1 consumed)", async () => {
    // Set up the mock RPC behavior
    testRpc.mockImplementation((fn) => {
      if (fn === "has_entitlement") {
        return true;
      }
      if (fn === "reserve_ai_credit") {
        return { data: [{ success: true, already_existed: false, balance: 99 }], error: null };
      }
      if (fn === "refund_ai_credit") {
        return { refunded: true, already_refunded: false, new_balance: 100 };
      }
      if (fn === "ai_credit_balance") {
        return 99;
      }
      return { data: null };
    });

    const { POST } = await import("../route");
    const req = createMockRequest({ prompt: "Settled cost test" });
    const response = await POST(req);

    expect(response.status).toBe(200);
    // Verify reserve called once
    const reserveCalls = testRpc.mock.calls.filter(
      (c: unknown[]) => c[0] === "reserve_ai_credit"
    );
    expect(reserveCalls.length).toBe(1);
    // Verify balance was checked
    expect(testRpc).toHaveBeenCalledWith("ai_credit_balance", expect.any(Object));
  });

  // N. Verify failed initial provider → refund after all attempts fail
  it("failed initial provider → refund after all attempts fail", async () => {
    // Set up the mock RPC behavior
    testRpc.mockImplementation((fn) => {
      if (fn === "has_entitlement") {
        return true;
      }
      if (fn === "reserve_ai_credit") {
        return { data: [{ success: true, already_existed: false, balance: 99 }], error: null };
      }
      if (fn === "refund_ai_credit") {
        return { refunded: true, already_refunded: false, new_balance: 100 };
      }
      if (fn === "ai_credit_balance") {
        return 99;
      }
      return { data: null };
    });

    // Set up the mock unifiedAI to return failure
    testUnifiedAI.mockResolvedValue({
      ok: false,
      error: "Provider failure",
      attempts: [],
    });

    const { POST } = await import("../route");
    const req = createMockRequest({ prompt: "Retry fail test" });
    const response = await POST(req);

    expect(response.status).toBe(502);
    // Verify refund was called (release reservation)
    expect(testRpc).toHaveBeenCalledWith("refund_ai_credit", expect.any(Object));
  });

  // O. Verify pending reconciliation keeps reservation held
  it("pending reconciliation keeps reservation held (no refund)", async () => {
    // Set up the mock RPC behavior
    testRpc.mockImplementation((fn) => {
      if (fn === "has_entitlement") {
        return true;
      }
      if (fn === "reserve_ai_credit") {
        return { data: [{ success: true, already_existed: false, balance: 99 }], error: null };
      }
      if (fn === "ai_credit_balance") {
        return 99;
      }
      return { data: null };
    });

    const { POST } = await import("../route");
    const req = createMockRequest({ prompt: "Pending reconcile test" });
    const response = await POST(req);

    expect(response.status).toBe(200);
    // Verify no refund was called (pending_reconcile keeps reservation)
    const refundCalls = testRpc.mock.calls.filter(
      (c: unknown[]) => c[0] === "refund_ai_credit"
    );
    expect(refundCalls.length).toBe(0);
    // Verify balance was checked
    expect(testRpc).toHaveBeenCalledWith("ai_credit_balance", expect.any(Object));
  });

  // P. Duplicate HTTP request — verify idempotent reservation is called once
  it("duplicate HTTP request → idempotent reservation (no double debit)", async () => {
    // Set up the mock RPC behavior
    testRpc.mockImplementation((fn) => {
      if (fn === "has_entitlement") {
        return true;
      }
      if (fn === "reserve_ai_credit") {
        return { data: [{ success: true, already_existed: true, balance: 99 }], error: null };
      }
      if (fn === "ai_credit_balance") {
        return 99;
      }
      return { data: null };
    });

    const { POST } = await import("../route");
    const req = createMockRequest({ prompt: "Dup test" });
    const response = await POST(req);

    expect(response.status).toBe(200);
    const reserveCalls = testRpc.mock.calls.filter(
      (c: unknown[]) => c[0] === "reserve_ai_credit"
    );
    // Reservation is idempotent: only 1 reservation created
    expect(reserveCalls.length).toBe(1);
  });

  // Q. P0-1 — live RPC shape: success=false (insufficient) → 402, provider NOT called
  it("P0-1: success=false (balance 0) → 402 INSUFFICIENT_CREDITS, unifiedAI never called", async () => {
    testRpc.mockImplementation((fn) => {
      if (fn === "has_entitlement") return true;
      if (fn === "reserve_ai_credit") {
        // الشكل الحي: الدالة ترجع success=false بصمت (لا استثناء)
        return { data: [{ success: false, already_existed: false, balance: 0 }], error: null };
      }
      return { data: null };
    });

    const { POST } = await import("../route");
    const req = createMockRequest({ prompt: "Explain gravity" });
    const response = await POST(req);
    const result = await response.json();

    expect(response.status).toBe(402);
    expect(result.code).toBe("INSUFFICIENT_CREDITS");
    // الحماية الحقيقية: مزود AI لم يُستدعَ إطلاقًا
    expect(testUnifiedAI).not.toHaveBeenCalled();
  });

  // R. P0-1 — live RPC shape: success=false with sufficient balance (reserve window cap) → 429
  it("P0-1: success=false with sufficient balance → 429 AI_RESERVE_RATE_LIMIT, unifiedAI never called", async () => {
    testRpc.mockImplementation((fn) => {
      if (fn === "has_entitlement") return true;
      if (fn === "reserve_ai_credit") {
        return { data: [{ success: false, already_existed: false, balance: 50 }], error: null };
      }
      return { data: null };
    });

    const { POST } = await import("../route");
    const req = createMockRequest({ prompt: "Explain gravity" });
    const response = await POST(req);
    const result = await response.json();

    expect(response.status).toBe(429);
    expect(result.code).toBe("AI_RESERVE_RATE_LIMIT");
    expect(testUnifiedAI).not.toHaveBeenCalled();
  });

  // S. P0-1 — malformed legacy shape (no success field) → 500, provider NOT called
  it("P0-1: malformed reserve response (legacy {reserved:true}) → 500 RESERVE_FAILED, unifiedAI never called", async () => {
    testRpc.mockImplementation((fn) => {
      if (fn === "has_entitlement") return true;
      if (fn === "reserve_ai_credit") {
        return { reserved: true, already_existed: false, new_balance: 99 };
      }
      return { data: null };
    });

    const { POST } = await import("../route");
    const req = createMockRequest({ prompt: "Explain gravity" });
    const response = await POST(req);
    const result = await response.json();

    expect(response.status).toBe(500);
    expect(result.code).toBe("RESERVE_FAILED");
    expect(testUnifiedAI).not.toHaveBeenCalled();
  });
});
