/**
 * 🎯 عقد خطأ 413 — «Request too large … TPM: Limit N, Requested M»
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * 🚨 **العرض اللي الملف ده بيقفله:**
 *
 *   الطالب يرفع محاضرة كبيرة أو يكتب رسالة طويلة → الطلب بيتجاوز حد TPM
 *   للموديل → Groq يرجّع 413. الكود القديم كان بيعتبره «provider temporarily
 *   unavailable» وبيجرّب نفس الحمولة الزائدة على موديلات بديل (هتفشل برضو
 *   لأن الحد على التوكنز مش على المزوّد) → الطالب يشوف «عطل فني مؤقت»
 *   من غير ما يفهم إن المشكلة في طول الرسالة/الملف.
 *
 * **العقود:**
 *   1. 413 على الموديل الأساسي ← تقليص الحمولة (سجل/نظام/رسالة) وإعادة المحاولة
 *      على **نفس** الموديل — مش fallback بموديل تاني بنفس الحمولة الزائدة.
 *   2. التقليص ينجح ← رد عادي `ok: true` والطلب التاني أصغر فعلًا من الأول.
 *   3. 413 على كل مستويات التقليص ← فشل برسالة عربية واضحة توضّح أن الرسالة/الملف
 *      أطول من الحد + كود `PAYLOAD_TOO_LARGE` — مش «provider unavailable».
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/ai/usage-accounting", () => ({
  recordAiUsage: vi.fn(async () => {}),
}));
vi.mock("@/lib/ai/usage-scheduler", () => ({
  scheduleUsageRecording: async (run: () => Promise<unknown>) => {
    await run();
  },
}));

import { unifiedAI } from "../unified-ai";

type CapturedCall = {
  url: string;
  model?: string;
  messages?: Array<{ role: string; content: string }>;
};

let captured: CapturedCall[] = [];
let responder: (callNo: number, url: string, init?: RequestInit) => unknown;

function installFetch() {
  let callNo = 0;
  globalThis.fetch = vi.fn(async (url: unknown, init?: RequestInit) => {
    callNo += 1;
    const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string; messages?: Array<{ role: string; content: string }> };
    captured.push({ url: String(url), model: body.model, messages: body.messages });
    return responder(callNo, String(url), init) as Response;
  }) as unknown as typeof fetch;
}

const okResponse = (content: string) => ({
  ok: true,
  status: 200,
  headers: { get: () => null },
  text: async () => "",
  json: async () => ({
    choices: [{ message: { content }, finish_reason: "stop" }],
    usage: { prompt_tokens: 10, completion_tokens: 10 },
  }),
});

/** رد 413 الحقيقي من Groq — بنفس شكل رسالة الخطأ اللي بتوصل في الإنتاج. */
const tooLargeResponse = () => ({
  ok: false,
  status: 413,
  headers: { get: () => null },
  text: async () =>
    JSON.stringify({
      error: {
        message:
          "Request too large for model `openai/gpt-oss-120b` in organization `org_test` service tier `on_demand` on tokens per minute (TPM): Limit 8000, Requested 9598, Please try again in 1m 8.528333333s.",
      },
    }),
  json: async () => ({}),
});

beforeEach(() => {
  captured = [];
  process.env.GROQ_API_KEY = "test-key";
  delete process.env.NVIDIA_API_KEY;
});

describe("خطأ 413 — تقليص تكيفي للحمولة بدل إعادة نفس الطلب", () => {
  it("✅ 413 على المحاولة الأولى ← تقليص الحمولة وإعادة على نفس الموديل ونجاح", async () => {
    // سجل محادثة كبير عشان التقليص يبان: المستوى 0 ميزانيته 9000 حرف،
    // والمستوى 1 بيقصّها لـ 4000.
    const bigTurn = { role: "user" as const, content: "د".repeat(2500) };
    responder = (callNo) => (callNo === 1 ? tooLargeResponse() : okResponse("اتظبطت بعد التقليص."));
    installFetch();

    const res = await unifiedAI({
      prompt: "اشرح لي المحاضرة",
      language: "ar",
      history: Array.from({ length: 12 }, () => ({ ...bigTurn })),
    });

    expect(res.ok).toBe(true);
    // محاولتان فقط: الأول 413، والتاني بعد التقليص — بلا أي fallback لموديل تاني.
    expect(captured.length).toBe(2);
    expect(captured[0].model).toBe(captured[1].model);
    const totalChars = (call: CapturedCall) =>
      (call.messages ?? []).reduce((sum, m) => sum + m.content.length, 0);
    // الطلب التاني بعد التقليص لازم يكون أصغر فعلًا من اللي ضرب الحد.
    expect(totalChars(captured[1])).toBeLessThan(totalChars(captured[0]));
  });

  it("✅ 413 على كل مستويات التقليص ← رسالة واضحة للطالب + كود PAYLOAD_TOO_LARGE بلا fallback", async () => {
    responder = () => tooLargeResponse();
    installFetch();

    const res = await unifiedAI({ prompt: "اشرح لي المحاضرة", language: "ar" });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      // الرسالة توضّح المشكلة الحقيقية: الرسالة/الملف أطول من الحد — مش «عطل مؤقت».
      expect(res.error).toContain("أطول من الحد المسموح");
      // الأرقام الحقيقية من رد المزوّد واصلة للطالب.
      expect(res.error).toContain("9598");
      expect(res.error).toContain("8000");
      expect(res.code).toBe("PAYLOAD_TOO_LARGE");
    }
    // مشكلة الحمولة مش بتتحل بموديل تاني — مفيش نداء fallback خالص:
    // 4 مستويات تقليص × محاولة واحدة على الموديل الأساسي فقط.
    const models = new Set(captured.map((c) => c.model));
    expect(models.size).toBe(1);
    expect(captured.length).toBe(4);
  });
});
