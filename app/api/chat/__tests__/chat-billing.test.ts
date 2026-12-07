/**
 * 💳 اختبارات فوترة مسار الشات — app/api/chat/route.ts
 *
 * يثبت قرارات المنتج الملزمة:
 *   1) مستخدم Free بكريدتس كفاية يرسل رسالة — **بلا أي كوتة اشتراك**
 *      (لا consume_subscription_quota ولا MESSAGE_QUOTA_EXCEEDED في المسار).
 *   2) بلوغ الحد المنزلق (100/5h) مع كريدتس كفاية ⇒ CHAT_RATE_LIMIT_REACHED
 *      (مش خطأ اشتراك) والمزوّد لا يُستدعى.
 *   3) نقص الكريدتس ⇒ INSUFFICIENT_CREDITS (402) + استرجاع شغلة الرسالة.
 *   4) فشل المزوّد ⇒ استرجاع الكريدت + الشغلة (مرة واحدة لكل منهما).
 *   5) أخطاء مميّزة: PROVIDER_UNAVAILABLE / REQUEST_TIMEOUT / PROVIDER_ERROR.
 *   6) صلاحية الموديل ⇒ MODEL_ENTITLEMENT_REQUIRED قبل حجز أي شغلة أو كريدت.
 *   7) النجاح ⇒ تسوية 1 كريدت + تتبع يومي بالتوكنز الفعلية.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

/* ── mocks ── */
const mocks = vi.hoisted(() => ({
  slot: { allowed: true, used: 3, limit: 100, remaining: 97, resetAt: "2026-11-18T12:00:00Z", messageId: "slot-1", duplicate: false, idempotencyKey: "chat_slot:u:k" } as Record<string, unknown>,
  slotCalls: [] as Array<Record<string, unknown>>,
  slotRefunds: [] as Array<string | null>,
  dailyBumps: [] as Array<Record<string, unknown>>,
  guard: { ok: true, refId: "ref-1" } as Record<string, unknown>,
  guardCalls: [] as Array<Record<string, unknown>>,
  creditRefunds: [] as Array<string>,
  provider: { fail: null as null | { status: number; reasonCode?: string } },
  providerCalls: 0,
  accessibleModels: null as null | Array<unknown>,
}));

vi.mock("@/lib/api-guard", () => ({
  requireUser: async () => ({
    user: { id: "user-1", email: "free@example.com" },
    supabase: mocks.guardCalls && (globalThis as { __testSb?: unknown }).__testSb,
    response: null,
  }),
  checkRateLimit: async () => null,
  clampText: (s: string) => s,
}));

vi.mock("@/lib/ai/chat-usage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/chat-usage")>();
  return {
    ...actual,
    consumeChatMessageSlot: async (_sb: unknown, _userId: string, opts?: { idempotencyKey?: string }) => {
      mocks.slotCalls.push(opts ?? {});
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
  CURRENT_AI_MODEL: "openai/gpt-oss-20b",
  filterAccessibleModels: async (candidates: Array<unknown>) =>
    mocks.accessibleModels ?? candidates,
}));

vi.mock("@/lib/ai/routing", () => ({
  routeCandidates: () => [{ provider: "groq", model: "openai/gpt-oss-20b" }],
}));

vi.mock("@/lib/ai/model-state", () => ({ refreshModelStateCache: async () => {} }));

vi.mock("@/lib/ai/router", () => ({
  aiRouter: {
    completeChat: async () => {
      mocks.providerCalls++;
      if (mocks.provider.fail) {
        const { AiProviderError } = await import("@/lib/ai/types");
        throw new AiProviderError("provider down", mocks.provider.fail.status, "groq", (mocks.provider.fail.reasonCode as never) ?? "HTTP_STATUS");
      }
      return {
        payload: { choices: [{ message: { content: "الرد" } }] },
        content: "الرد",
        provider: "groq",
        model: "openai/gpt-oss-20b",
        usage: { promptTokens: 120, completionTokens: 50 },
      };
    },
  },
}));

vi.mock("@/lib/ai/operations", () => ({ recordAiOperation: async () => {} }));
vi.mock("@/lib/ai/agents", () => ({ suggestAgentFromText: () => null }));
vi.mock("@/lib/ai/usage-context", () => ({ resolveUsageRequestContext: () => ({ operationId: "op-1" }) }));

vi.mock("@/lib/magicly-ai", () => ({
  MAGICLY_MODES: ["teaching"],
  parseMode: () => "teaching",
  getStudentContext: async () => ({}),
  getStudentWeaknesses: async () => [],
  getStudyToolFacts: async () => "",
  buildAdaptiveDirectives: () => ({ domain: "general", domainSource: "default", levelDirective: false }),
  buildMagiclySystemPrompt: () => "SYS",
  rememberSessionContext: async () => {},
}));
vi.mock("@/lib/ai/workspace-source-context", () => ({ buildWorkspaceSourceContext: async () => ({ ok: false }) }));
vi.mock("@/lib/ai/exam-sources", () => ({ userHasExamSources: async () => false }));
vi.mock("@/lib/workspace/digest", () => ({ getWorkspaceDigest: async () => null }));
vi.mock("@/lib/ai/chat-intent", () => ({ classifyChatIntent: () => ({ intent: "GENERAL" }) }));
vi.mock("@/lib/ai/understanding", () => ({
  buildFeedbackDirective: () => null,
  isBareContinuationMessage: () => false,
  isThanksMessage: () => false,
  isUnderstoodMessage: () => false,
  sanitizeActiveSourceHint: () => ({}),
  detectTaskHint: () => null,
  isReExplainRequest: () => false,
  recordAdaptiveOutcome: () => {},
}));
vi.mock("@/lib/ai/prompt-builder", () => ({ buildStudentContextBlock: async () => null }));
vi.mock("@/lib/ai/prompt-architecture", () => ({
  selectStrategy: () => "teaching",
  temperatureForStrategy: () => 0.5,
}));
vi.mock("@/lib/exam-request", () => ({
  containsExamSignal: () => false,
  buildExamAnswer: () => "",
  buildExamHref: () => "",
  detectExamRequestFromHistory: () => ({ active: false }),
}));
vi.mock("@/lib/ai/student-retrieval", () => ({
  formatStudentSnippets: () => "",
  getRecentQuestions: async () => [],
  retrieveStudentSnippets: async () => [],
}));

import { POST } from "@/app/api/chat/route";

/** Supabase mock سلسل مرن لـ saveTurn (conversations/messages) — بلا شبكة. */
function makeSupabase() {
  const chain = () => {
    const t = {
      select: () => t,
      eq: () => t,
      gt: () => t,
      order: () => t,
      limit: () => t,
      insert: () => t,
      update: () => t,
      maybeSingle: async () => ({ data: null, error: null }),
      single: async () => ({ data: { id: "conv-9" }, error: null }),
      then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(resolve),
    };
    return t;
  };
  return { from: () => chain(), rpc: async () => ({ data: null, error: null }) };
}

(globalThis as { __testSb?: unknown }).__testSb = makeSupabase();

function chatRequest(messages: Array<{ role: string; content: string }> = [{ role: "user", content: "اشرحلي" }]) {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages }),
  });
}

async function readJson(res: Response) {
  return (await res.json()) as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.slot = { allowed: true, used: 3, limit: 100, remaining: 97, resetAt: "2026-11-18T12:00:00Z", messageId: "slot-1", duplicate: false, idempotencyKey: "chat_slot:u:k" };
  mocks.guard = { ok: true, refId: "ref-1" };
  mocks.provider = { fail: null };
  mocks.providerCalls = 0;
  mocks.accessibleModels = null;
  mocks.slotCalls = [];
  mocks.slotRefunds = [];
  mocks.dailyBumps = [];
  mocks.guardCalls = [];
  mocks.creditRefunds = [];
});

describe("مسار الشات — المستخدم Free والمحفظة الموحدة", () => {
  it("Free بكريدتس كفاية ⇒ 200 + تسوية كريدت واحد + تتبع يومي — وبلا أي كوتة اشتراك", async () => {
    const res = await POST(chatRequest());
    expect(res.status).toBe(200);
    const data = await readJson(res);
    const billing = data.billing as Record<string, unknown>;
    expect(billing.creditsSettled).toBe(1);
    expect(billing.creditsRefunded).toBe(0);
    expect((billing.rolling as Record<string, unknown>).remaining).toBe(97);
    expect(mocks.providerCalls).toBe(1);
    // التتبع اليومي: كريدتس مستهلكة + توكنز فعلية مقاسة من المزوّد
    expect(mocks.dailyBumps[0]).toMatchObject({ creditsConsumed: 1, inputTokens: 120, outputTokens: 50 });
    // 🔒 لا كوتة اشتراك إطلاقًا في مسار الشات
    expect(mocks.guardCalls).toHaveLength(1);
  });

  it("قراءة المصدر: راوت الشات لم يعد يستورد كوتة الاشتراك القديمة", () => {
    const src = readFileSync(path.resolve("app/api/chat/route.ts"), "utf8");
    expect(src).not.toContain("checkSubscriptionQuota(");
    expect(src).not.toContain('from "@/lib/ai/quota-check"');
    expect(src).not.toContain('rpc("consume_subscription_quota"');
    expect(src).not.toContain("refundSubscriptionQuota");
    expect(src).not.toContain("MESSAGE_QUOTA_EXCEEDED");
  });

  it("بلوغ الحد المنزلق (100/5h) مع كريدتس ⇒ 429 CHAT_RATE_LIMIT_REACHED والمزوّد لا يُستدعى", async () => {
    mocks.slot = { allowed: false, kind: "limit_reached", used: 100, limit: 100, remaining: 0, resetAt: "2026-11-18T14:30:00Z", reasonAr: "وصلت الحد المؤقت للرسايل" };
    const res = await POST(chatRequest());
    expect(res.status).toBe(429);
    const data = await readJson(res);
    const err = data.error as Record<string, unknown>;
    expect(err.code).toBe("CHAT_RATE_LIMIT_REACHED");
    expect(err.retryAt).toBe("2026-11-18T14:30:00Z");
    expect(String(err.message)).not.toContain("اشتر");
    expect(mocks.providerCalls).toBe(0);
    expect(mocks.guardCalls).toHaveLength(0); // لا حجز كريدت قبل الحد
  });

  it("نقص الكريدتس ⇒ 402 INSUFFICIENT_CREDITS + استرجاع شغلة الرسالة + لا مزوّد", async () => {
    mocks.guard = { ok: false };
    const res = await POST(chatRequest());
    expect(res.status).toBe(402);
    const data = await readJson(res);
    expect(data.code).toBe("INSUFFICIENT_CREDITS"); // عقد الحارس: الكود في جسم الاستجابة الأعلى
    expect(mocks.providerCalls).toBe(0);
    expect(mocks.slotRefunds).toEqual(["slot-1"]);
    expect(mocks.creditRefunds).toEqual([]);
  });

  it("صلاحية الموديل ⇒ 403 MODEL_ENTITLEMENT_REQUIRED قبل أي شغلة أو كريدت", async () => {
    mocks.accessibleModels = [];
    const res = await POST(chatRequest());
    expect(res.status).toBe(403);
    const data = await readJson(res);
    expect((data.error as Record<string, unknown>).code).toBe("MODEL_ENTITLEMENT_REQUIRED");
    expect(mocks.slotCalls).toHaveLength(0);
    expect(mocks.guardCalls).toHaveLength(0);
    expect(mocks.providerCalls).toBe(0);
  });
});

describe("فشل المزوّد — استرجاع مرة واحدة وأخطاء مميّزة", () => {
  it("خطأ عام ⇒ 502 PROVIDER_ERROR + استرجاع الكريدت والشغلة + تتبع مسترجع", async () => {
    mocks.provider = { fail: { status: 500 } };
    const res = await POST(chatRequest());
    expect(res.status).toBe(502);
    const data = await readJson(res);
    expect((data.error as Record<string, unknown>).code).toBe("PROVIDER_ERROR");
    expect(mocks.creditRefunds).toEqual(["ref-1"]);
    expect(mocks.slotRefunds).toEqual(["slot-1"]);
    expect(mocks.dailyBumps[0]).toMatchObject({ creditsConsumed: 0, creditsRefunded: 1 });
  });

  it("المزوّد مشغول ⇒ 503 PROVIDER_UNAVAILABLE", async () => {
    mocks.provider = { fail: { status: 503 } };
    const res = await POST(chatRequest());
    expect(res.status).toBe(503);
    const data = await readJson(res);
    expect((data.error as Record<string, unknown>).code).toBe("PROVIDER_UNAVAILABLE");
  });

  it("انتهاء المهلة ⇒ 504 REQUEST_TIMEOUT", async () => {
    mocks.provider = { fail: { status: 500, reasonCode: "TIMEOUT" } };
    const res = await POST(chatRequest());
    expect(res.status).toBe(504);
    const data = await readJson(res);
    expect((data.error as Record<string, unknown>).code).toBe("REQUEST_TIMEOUT");
  });

  it("حد مزوّد ⇒ 429 PROVIDER_RATE_LIMIT (مش رسالة اشتراك)", async () => {
    mocks.provider = { fail: { status: 429 } };
    const res = await POST(chatRequest());
    expect(res.status).toBe(429);
    const data = await readJson(res);
    expect((data.error as Record<string, unknown>).code).toBe("PROVIDER_RATE_LIMIT");
  });
});
