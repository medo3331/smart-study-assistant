/**
 * 💬 اختبارات سياسة المحادثة المشتركة — app/api/ai/route.ts (Phase 2)
 *
 * يثبت قرارات المنتج الملزمة لمهام المحادثة (chat/tutor/explain):
 *   1) **لا كوتة اشتراك** للمهام المحادثية — العدّاد المشترك consume_chat_message_slot
 *      (نفس عدّاد /api/chat و /api/unified-ai) ثم المحفظة الموحدة (الحارس).
 *   2) بلوغ الحد المنزلق ⇒ 429 CHAT_RATE_LIMIT_REACHED بمحاذاة سيرفرية (retryAt)
 *      والمزوّد لا يُستدعى — وليس رسالة اشتراك.
 *   3) تعذر التحقق من النافذة (degraded) ⇒ 503 CHAT_LIMIT_UNAVAILABLE — fail-closed.
 *   4) المهام غير المحادثية (summarize) تحتفظ بكوتة الاشتراك القديمة ولا تستهلك شغللة.
 *   5) فشل المزوّد لمهمة محادثية ⇒ استرجاع الكريدت + الشغلة + تتبع يومي مسترجع
 *      (مرة واحدة لكل منهما) — وبلا مساس بكوتة الاشتراك.
 *   6) نجاح البث (stream) ⇒ نفس الفوترة + تتبع يومي.
 *   7) نقص الكريدتس ⇒ 402 INSUFFICIENT_CREDITS + استرجاع الشغلة.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

/* ── mocks ── */
const mocks = vi.hoisted(() => ({
  slot: { allowed: true, used: 3, limit: 100, remaining: 97, resetAt: "2026-11-18T12:00:00Z", messageId: "slot-1", duplicate: false, idempotencyKey: "chat_slot:u:k" } as Record<string, unknown>,
  slotCalls: 0,
  slotRefunds: [] as Array<string | null>,
  dailyBumps: [] as Array<Record<string, unknown>>,
  guard: { ok: true, refId: "ref-1" } as Record<string, unknown>,
  guardCalls: [] as Array<Record<string, unknown>>,
  creditRefunds: [] as Array<string>,
  quotaCalls: [] as Array<Record<string, unknown>>,
  quotaRefunds: [] as Array<unknown>,
  runAiTask: { fail: false } as { fail: boolean },
  accessibleModels: null as null | Array<unknown>,
  streamChunks: [] as Array<unknown>,
  streamFail: false,
}));

vi.mock("@/lib/api-guard", () => ({
  requireUser: async () => ({
    user: { id: "user-1", email: "free@example.com" },
    supabase: (globalThis as { __testSb?: unknown }).__testSb,
    response: null,
  }),
  checkRateLimit: async () => null,
  clampText: (s: string) => s,
}));

vi.mock("@/lib/policy", () => ({
  resolveActor: async () => ({ isOwner: false }),
}));

vi.mock("@/lib/ai/usage-context", () => ({
  resolveUsageRequestContext: () => ({ operationId: "op-1" }),
}));

vi.mock("@/lib/ai/chat-usage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/chat-usage")>();
  return {
    ...actual,
    consumeChatMessageSlot: async () => {
      mocks.slotCalls++;
      return mocks.slot;
    },
    refundChatMessageSlot: async (_sb: unknown, _userId: string, messageId: string | null) => {
      mocks.slotRefunds.push(messageId ?? null);
    },
    bumpChatDailyUsage: async (_sb: unknown, _userId: string, bump: Record<string, unknown>) => {
      mocks.dailyBumps.push(bump);
    },
  };
});

vi.mock("@/lib/ai/quota-check", () => ({
  checkSubscriptionQuota: async (userId: string, feature: string, isOwner: boolean) => {
    mocks.quotaCalls.push({ userId, feature, isOwner });
    return {
      allowed: true,
      idempotencyKey: `quota:${userId}:${feature}`,
      used: 1,
      limit: 50,
      remaining: 49,
    };
  },
  refundSubscriptionQuota: async (_userId: string, _feature: string, key: unknown) => {
    mocks.quotaRefunds.push(key);
  },
}));

vi.mock("@/lib/ai/ai-credit-guard", () => ({
  guardAiAccessAndReserve: async (_sb: unknown, userId: string, model: string, opts?: Record<string, unknown>) => {
    mocks.guardCalls.push({ userId, model, opts });
    if (!mocks.guard.ok) {
      return {
        ok: false,
        response: new Response(
          JSON.stringify({ ok: false, error: "رصيد AI Credits لا يكفي. اشترِ حزمة من المتجر.", code: "INSUFFICIENT_CREDITS" }),
          { status: 402, headers: { "Content-Type": "application/json" } }
        ),
      };
    }
    return { ok: true, refId: "ref-1" };
  },
  refundAiCreditIfNeeded: async (_sb: unknown, _userId: string, refId: string) => {
    mocks.creditRefunds.push(refId);
  },
}));

vi.mock("@/lib/ai/model-access", () => ({
  filterAccessibleModels: async (candidates: Array<unknown>) =>
    mocks.accessibleModels ?? candidates,
}));

vi.mock("@/lib/ai/routing", () => ({
  routeCandidates: () => [{ provider: "groq", model: "openai/gpt-oss-20b" }],
}));

vi.mock("@/lib/ai/openrouter-image", () => ({
  OPENROUTER_IMAGE_MODELS: { "flux-2-pro": "fal-ai/flux-2-pro" },
}));

vi.mock("@/lib/ai/router", () => ({
  isImplementedAiTask: (task: unknown) =>
    typeof task === "string" && ["chat", "tutor", "explain", "summarize", "quiz"].includes(task),
  runAiTask: async () => {
    if (mocks.runAiTask.fail) throw new Error("provider exploded");
    return {
      task: "chat",
      content: "الرد",
      provider: "groq",
      model: "openai/gpt-oss-20b",
      usage: { promptTokens: 120, completionTokens: 50 },
    };
  },
  toAiPublicError: () => ({ code: "PROVIDER_ERROR", message: "حصل خطأ أثناء الاتصال بالمساعد. حاول تاني.", retryable: true }),
  generateImageWithFallback: async () => { throw new Error("not used here"); },
  generateVideoWithFallback: async () => { throw new Error("not used here"); },
}));

vi.mock("@/lib/ai/streaming-fallback", () => ({
  streamWithFallback: async function* () {
    for (const chunk of mocks.streamChunks) yield chunk;
    if (mocks.streamFail) throw new Error("stream provider exploded");
  },
}));

vi.mock("@/lib/ai/operations", () => ({ recordAiOperation: async () => {} }));

import { POST } from "@/app/api/ai/route";

/** Supabase mock — rpc(has_entitlement) وسلاسل مرنة، بلا شبكة. */
function makeSupabase() {
  const chain = () => {
    const t = {
      select: () => t,
      eq: () => t,
      order: () => t,
      limit: () => t,
      maybeSingle: async () => ({ data: null, error: null }),
      then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(resolve),
    };
    return t;
  };
  return { from: () => chain(), rpc: async () => ({ data: null, error: null }) };
}

(globalThis as { __testSb?: unknown }).__testSb = makeSupabase();

function aiRequest(body: Record<string, unknown>) {
  return new Request("http://localhost/api/ai", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function chatBody(task = "chat", extra: Record<string, unknown> = {}) {
  return aiRequest({ task, messages: [{ role: "user", content: "اشرحلي النقطة دي" }], ...extra });
}

async function readJson(res: Response) {
  return (await res.json()) as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.slot = { allowed: true, used: 3, limit: 100, remaining: 97, resetAt: "2026-11-18T12:00:00Z", messageId: "slot-1", duplicate: false, idempotencyKey: "chat_slot:u:k" };
  mocks.guard = { ok: true, refId: "ref-1" };
  mocks.runAiTask = { fail: false };
  mocks.accessibleModels = null;
  mocks.streamChunks = [{ type: "delta", text: "مرحبا" }];
  mocks.streamFail = false;
  mocks.slotCalls = 0;
  mocks.slotRefunds = [];
  mocks.dailyBumps = [];
  mocks.guardCalls = [];
  mocks.creditRefunds = [];
  mocks.quotaCalls = [];
  mocks.quotaRefunds = [];
});

describe("مهام المحادثة — المحفظة الموحدة والعدّاد المشترك", () => {
  it("chat ⇒ شغللة واحدة من العدّاد المشترك + حارس بـ skipUserWindowLimit + بلا كوتة اشتراك", async () => {
    const res = await POST(chatBody("chat"));
    expect(res.status).toBe(200);
    const data = await readJson(res);
    expect(data.success).toBe(true);
    expect(mocks.slotCalls).toBe(1);
    expect(mocks.quotaCalls).toHaveLength(0); // 🔒 كوتة الاشتراك القديمة مش في المسار
    expect(mocks.guardCalls).toHaveLength(1);
    expect(mocks.guardCalls[0].opts).toMatchObject({ skipUserWindowLimit: true });
    // التتبع اليومي: كريدتس مستهلكة + توكنز فعلية
    expect(mocks.dailyBumps[0]).toMatchObject({ creditsConsumed: 1, inputTokens: 120, outputTokens: 50 });
  });

  it("tutor و explain ⇒ نفس السياسة (عدّاد مشترك، بلا كوتة)", async () => {
    for (const task of ["tutor", "explain"]) {
      const res = await POST(chatBody(task));
      expect(res.status).toBe(200);
      expect(mocks.quotaCalls).toHaveLength(0);
    }
    expect(mocks.slotCalls).toBe(2);
  });

  it("بلوغ الحد المنزلق (100/5h) مع كريدتس ⇒ 429 CHAT_RATE_LIMIT_REACHED + retryAt والمزوّد لا يُستدعى", async () => {
    mocks.slot = { allowed: false, kind: "limit_reached", used: 100, limit: 100, remaining: 0, resetAt: "2026-11-18T14:30:00Z", reasonAr: "وصلت الحد المؤقت للرسايل" };
    const res = await POST(chatBody("chat"));
    expect(res.status).toBe(429);
    const data = await readJson(res);
    const err = data.error as Record<string, unknown>;
    expect(err.code).toBe("CHAT_RATE_LIMIT_REACHED");
    expect(err.retryAt).toBe("2026-11-18T14:30:00Z");
    expect(err.remaining).toBe(0);
    expect(String(err.message)).not.toContain("اشتر"); // لا رسالة اشتراك
    expect(mocks.guardCalls).toHaveLength(0);
    expect(mocks.quotaCalls).toHaveLength(0);
  });

  it("تعذر التحقق من النافذة (degraded) ⇒ 503 CHAT_LIMIT_UNAVAILABLE — fail-closed بلا مزوّد", async () => {
    mocks.slot = { allowed: false, kind: "degraded", reasonAr: "تعذر التحقق من حد الرسائل المؤقت حاليًا." };
    const res = await POST(chatBody("tutor"));
    expect(res.status).toBe(503);
    const data = await readJson(res);
    expect((data.error as Record<string, unknown>).code).toBe("CHAT_LIMIT_UNAVAILABLE");
    expect(mocks.guardCalls).toHaveLength(0);
  });

  it("نقص الكريدتس ⇒ 402 INSUFFICIENT_CREDITS + استرجاع الشغلة + لا مزوّد", async () => {
    mocks.guard = { ok: false };
    const res = await POST(chatBody("explain"));
    expect(res.status).toBe(402);
    const data = await readJson(res);
    expect(data.code).toBe("INSUFFICIENT_CREDITS");
    expect(mocks.slotRefunds).toEqual(["slot-1"]);
    expect(mocks.creditRefunds).toEqual([]);
  });

  it("صلاحية الموديل ⇒ 403 MODEL_ENTITLEMENT_REQUIRED + استرجاع الشغلة (لا شغللة معلّقة)", async () => {
    mocks.accessibleModels = [];
    const res = await POST(chatBody("chat"));
    expect(res.status).toBe(403);
    const data = await readJson(res);
    expect((data.error as Record<string, unknown>).code).toBe("MODEL_ENTITLEMENT_REQUIRED");
    // الشغلة اتحجزت قبل فحص الصلاحية (ترتيب /api/ai) — لازم تترجع فورًا.
    expect(mocks.slotCalls).toBe(1);
    expect(mocks.slotRefunds).toEqual(["slot-1"]);
    expect(mocks.guardCalls).toHaveLength(0);
  });
});

describe("فشل المزوّد — استرجاع مرة واحدة وفق السياسة", () => {
  it("فشل لمهمة محادثية ⇒ استرجاع الكريدت + الشغلة + تتبع مسترجع — وبلا مساس بكوتة الاشتراك", async () => {
    mocks.runAiTask = { fail: true };
    const res = await POST(chatBody("chat"));
    expect(res.status).toBe(500);
    const data = await readJson(res);
    expect((data.error as Record<string, unknown>).code).toBe("PROVIDER_ERROR");
    expect(mocks.creditRefunds).toEqual(["ref-1"]);
    expect(mocks.slotRefunds).toEqual(["slot-1"]);
    expect(mocks.quotaRefunds).toHaveLength(0);
    expect(mocks.dailyBumps[0]).toMatchObject({ creditsConsumed: 0, creditsRefunded: 1 });
  });

  it("summarize (غير محادثية) ⇒ كوتة الاشتراك القديمة محفوظة وبلا شغللة", async () => {
    const res = await POST(chatBody("summarize"));
    expect(res.status).toBe(200);
    expect(mocks.slotCalls).toBe(0);
    expect(mocks.quotaCalls).toHaveLength(1);
    expect(mocks.quotaCalls[0]).toMatchObject({ userId: "user-1", feature: "message" });
    expect(mocks.guardCalls[0].opts).toMatchObject({ skipUserWindowLimit: false });
  });

  it("فشل summarize ⇒ استرجاع كوتة الاشتراك فقط — لا شغللة ولا تتبع محادثة", async () => {
    mocks.runAiTask = { fail: true };
    const res = await POST(chatBody("summarize"));
    expect(res.status).toBe(500);
    expect(mocks.quotaRefunds).toHaveLength(1);
    expect(mocks.slotRefunds).toEqual([]);
    expect(mocks.dailyBumps).toHaveLength(0);
  });
});

describe("وضع البث (SSE) — نفس الفوترة والسياسة", () => {
  it("بث ناجح لمهمة محادثية ⇒ 200 SSE + تتبع يومي بلا استرجاع", async () => {
    const res = await POST(chatBody("chat", { stream: true }));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("[DONE]");
    expect(mocks.quotaCalls).toHaveLength(0);
    expect(mocks.dailyBumps[0]).toMatchObject({ creditsConsumed: 1 });
    expect(mocks.creditRefunds).toEqual([]);
    expect(mocks.slotRefunds).toEqual([]);
  });

  it("فشل البث ⇒ استرجاع الكريدت + الشغلة + تتبع مسترجع", async () => {
    mocks.streamFail = true;
    const res = await POST(chatBody("tutor", { stream: true }));
    expect(res.status).toBe(200); // الخطأ جوّه الـ SSE — بعد الإغلاق
    await res.text();
    expect(mocks.creditRefunds).toEqual(["ref-1"]);
    expect(mocks.slotRefunds).toEqual(["slot-1"]);
    expect(mocks.dailyBumps[0]).toMatchObject({ creditsConsumed: 0, creditsRefunded: 1 });
  });
});
