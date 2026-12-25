// Phase 7 (V6) — بوابة الكريدت على أداة image داخل الـ agent (بلا مزودين حقيقيين).
// كل الاعتماديات الخارجية موك: ai-credit-guard + image-generator + بقية خدمات runner.
import { beforeEach, describe, expect, it, vi } from "vitest";

const guardMock = vi.hoisted(() => vi.fn());
const refundMock = vi.hoisted(() => vi.fn());
const imageGenMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/ai/ai-credit-guard", () => ({
  guardAiAccessAndReserve: guardMock,
  refundAiCreditIfNeeded: refundMock,
}));
vi.mock("@/lib/ai/image-generator", () => ({
  generateEducationalImage: imageGenMock,
}));
vi.mock("@/lib/ai/diagram-generator", () => ({ generateDiagram: vi.fn() }));
vi.mock("@/lib/ai/file-generator", () => ({ generateFile: vi.fn() }));
vi.mock("@/lib/ai/web-search", () => ({ webSearch: vi.fn() }));

import { runAgentActions, type AgentActionRunnerContext } from "@/lib/agent/action-runner";
import { CREDIT_COSTS } from "@/lib/ai/credit-pricing";

const imageAction = { tool: "image" as const, prompt: "رسم الجهاز الهضمي" };

const dummyAiComplete = async () => "";

function ctxWithCredits(): AgentActionRunnerContext {
  return {
    aiComplete: dummyAiComplete,
    credits: { supabase: {} as never, userId: "user-1" },
  };
}

function guardOk(refId = "ref-1") {
  guardMock.mockResolvedValue({ ok: true, refId });
}

function guardFail(status: number, message: string) {
  guardMock.mockResolvedValue({
    ok: false,
    response: new Response(JSON.stringify({ error: { message } }), { status }),
  });
}

beforeEach(() => {
  guardMock.mockReset();
  refundMock.mockReset();
  imageGenMock.mockReset();
});

describe("V6 — runImage خلف بوابة الكريدت", () => {
  it("يحجز بالسعر الموثق CREDIT_COSTS['image-gen-chat'] = 2 قبل التوليد", async () => {
    guardOk();
    imageGenMock.mockResolvedValue({ url: "data:image/png;base64,xxx", model: "flux" });
    const artifacts = await runAgentActions([imageAction], ctxWithCredits());
    expect(guardMock).toHaveBeenCalledTimes(1);
    expect(guardMock).toHaveBeenCalledWith(
      expect.anything(),
      "user-1",
      expect.any(String),
      { cost: CREDIT_COSTS["image-gen-chat"], isAnonymous: false, agentId: "image_generator" },
    );
    expect(CREDIT_COSTS["image-gen-chat"]).toBe(2);
    expect(imageGenMock).toHaveBeenCalledTimes(1);
    expect(artifacts[0]).toMatchObject({ kind: "image", url: "data:image/png;base64,xxx" });
    expect(refundMock).not.toHaveBeenCalled();
  });

  it("رفض الحجز (402) ⇒ artifact خطأ، بلا توليد وبلا استرجاع", async () => {
    guardFail(402, "وصلت لحد الكريدت المطلوب لتوليد الصورة.");
    const artifacts = await runAgentActions([imageAction], ctxWithCredits());
    expect(artifacts[0].kind).toBe("image");
    expect((artifacts[0] as { error?: string }).error).toContain("الكريدت");
    expect(imageGenMock).not.toHaveBeenCalled();
    expect(refundMock).not.toHaveBeenCalled();
  });

  it("فشل التوليد بعد الحجز ⇒ استرجاع الكريدت بنفس refId", async () => {
    guardOk("ref-42");
    imageGenMock.mockRejectedValue(new Error("provider down"));
    const artifacts = await runAgentActions([imageAction], ctxWithCredits());
    expect(imageGenMock).toHaveBeenCalledTimes(1);
    expect(refundMock).toHaveBeenCalledTimes(1);
    expect(refundMock).toHaveBeenCalledWith(expect.anything(), "user-1", "ref-42");
    expect((artifacts[0] as { error?: string }).error).toContain("provider down");
  });

  it("🚫 P0-2 — بلا منفذ كريدت (زائر بلا جلسة) ⇒ لا توليد إطلاقًا ومزود الصور لا يُستدعى", async () => {
    const artifacts = await runAgentActions([imageAction], { aiComplete: dummyAiComplete });
    expect(guardMock).not.toHaveBeenCalled();
    // الحماية الحقيقية: المزود المدفوع لم يُستدعَ — ليس مجرد رسالة خطأ
    expect(imageGenMock).not.toHaveBeenCalled();
    expect(artifacts[0].kind).toBe("image");
    expect((artifacts[0] as { error?: string }).error).toContain("تسجيل الدخول");
    expect(refundMock).not.toHaveBeenCalled();
  });

  it("🚪 P0-2 — زائر بحساب anonymous ⇒ البوابة تُستدعى بـ isAnonymous (Guest 5/24h)", async () => {
    guardOk();
    imageGenMock.mockResolvedValue({ url: "data:image/png;base64,zzz", model: "flux" });
    const ctx: AgentActionRunnerContext = {
      aiComplete: dummyAiComplete,
      credits: { supabase: {} as never, userId: "guest-1", isAnonymous: true },
    };
    const artifacts = await runAgentActions([imageAction], ctx);
    expect(guardMock).toHaveBeenCalledTimes(1);
    expect(guardMock).toHaveBeenCalledWith(
      expect.anything(),
      "guest-1",
      expect.any(String),
      { cost: CREDIT_COSTS["image-gen-chat"], isAnonymous: true, agentId: "image_generator" },
    );
    expect(imageGenMock).toHaveBeenCalledTimes(1);
    expect(artifacts[0]).toMatchObject({ kind: "image", url: "data:image/png;base64,zzz" });
  });

  it("أداة أخرى (quiz) لا تمر بالبوابة إطلاقًا", async () => {
    const quizAction = {
      tool: "quiz" as const,
      title: "اختبار",
      questions: [{ question: "س1", options: ["أ", "ب"], answerIndex: 0 }],
    };
    await runAgentActions([quizAction], ctxWithCredits());
    expect(guardMock).not.toHaveBeenCalled();
    expect(imageGenMock).not.toHaveBeenCalled();
  });
});
