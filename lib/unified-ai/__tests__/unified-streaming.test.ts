/**
 * ⚡ بث موحّد عبر كل المزوّدات (Groq / NVIDIA / OpenRouter / Gemini)
 *
 * يثبت أن unifiedAI يمرّر onDelta إلى محوّل البث الخاص بالمزوّد الأساسي
 * (بدل ما يبث Groq بس)، وأن الأساسي لو بثّ جزءًا ثم فشل فالـ fallback
 * ما يبثّش فوق نفس الفقاعة.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  streamCalls: [] as Array<{ model?: string; input: Record<string, unknown> }>,
  mode: "ok" as "ok" | "fail-after-delta",
}));
const adapter = vi.hoisted(() => ({
  name: "nvidia" as const,
  async *streamChat(input: Record<string, unknown>) {
    h.streamCalls.push({ model: input.model as string | undefined, input });
    yield { type: "text", value: "الرد " };
    if (h.mode === "fail-after-delta") {
      throw new Error("stream interrupted");
    }
    yield { type: "text", value: "كامل" };
    yield { type: "end", provider: "nvidia", model: input.model, usage: { promptTokens: 5, completionTokens: 3 } };
  },
}));
vi.mock("@/lib/ai/streaming", () => ({
  streamingAdapterFor: () => adapter,
}));

import { unifiedAI } from "../unified-ai";

const NVIDIA_MODEL = "nvidia/nemotron-3.5-lightning-30b-a3b";

beforeEach(() => {
  h.streamCalls.length = 0;
  h.mode = "ok";
  process.env.NVIDIA_API_KEY = "nvidia-test";
  process.env.GROQ_API_KEY = "groq-test";
  // أي نداء HTTP مباشر (غير البث) يعني إن المسار ما استخدمش الـ adapter.
  globalThis.fetch = vi.fn(async () => {
    throw new Error("non-streaming fetch should not be called when onDelta is set");
  }) as unknown as typeof fetch;
});

describe("unifiedAI — بث موحّد", () => {
  it("يبثّ على دفعات عبر adapter المزوّد الأساسي ويرجّع النص الكامل", async () => {
    const deltas: string[] = [];
    const res = await unifiedAI({
      prompt: "اشرح DHCP",
      model: NVIDIA_MODEL,
      onDelta: (d) => deltas.push(d),
    });

    expect(res.ok).toBe(true);
    if (res.ok) expect(res.answer).toBe("الرد كامل");
    expect(deltas).toEqual(["الرد ", "كامل"]);
    expect(h.streamCalls).toHaveLength(1);
    expect(h.streamCalls[0].model).toBe(NVIDIA_MODEL);
  });

  it("لو الأساسي بثّ جزءًا ثم فشل، الـ fallback لا يكرّر البث في نفس الفقاعة", async () => {
    h.mode = "fail-after-delta";
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
      status: 429,
      headers: { get: () => "0" },
      text: async () => "rate limited",
      json: async () => ({}),
    })) as unknown as typeof fetch;

    const deltas: string[] = [];
    const res = await unifiedAI({
      prompt: "اشرح DHCP",
      model: NVIDIA_MODEL,
      onDelta: (d) => deltas.push(d),
    });

    expect(res.ok).toBe(false);
    expect(deltas).toEqual(["الرد "]);
    expect(h.streamCalls).toHaveLength(1);
  });
});
