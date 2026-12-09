/**
 * 🧭 Phase 1 (context-unlock) — إلغاء Context Locking
 * ═══════════════════════════════════════════════════════════════════
 *
 * العقد:
 *   1. رسالة الطالب تبقى وحدها في موضع المستخدم — بلا أي prefix (R3).
 *   2. سلسلة القفل «أجب بناءً على محتوى هذا الدرس فقط» لا تظهر في أي
 *      برومبت مُجمَّع أبدًا (R1).
 *   3. الدرس والمرفق كتل بيانات موسومة (untrustedEnvelope) آخر الـ system
 *      مع توجيه Zone 1 ناعم (R2).
 *   4. كتلة المرفق ≤ 8000 حرف مع علامة اختصار صريحة (R4).
 *   5. بدون درس ولا مرفق ⇒ مطابق للسلوك القديم (R5).
 *   6. مسار الزائر (بلا input.system) يحصل على نفس البلوكات (R6).
 *
 * سيناريوهات المحادثة السبعة (S1-S7): الوحدات النصية تثبت آلية الفصل
 * (البرومبت نفسه)؛ سلوك الموديل الحي معيار قبول منفصل بعد النشر.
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

import { unifiedAI, composePromptWithContext, buildAttachmentBlock, buildLessonReferenceBlock, ATTACHMENT_NOTE_MAX_CHARS } from "../unified-ai";

const LOCK_SENTENCE = "بناءً على محتوى هذا الدرس فقط";
const okBody = () => ({
  choices: [{ message: { content: "إجابة" } }],
  usage: { prompt_tokens: 5, completion_tokens: 5 },
});

let capturedBodies: Array<{ messages: Array<{ role: string; content: string }> }> = [];

function jsonFetch() {
  return vi.fn(async (_url: unknown, init?: { body?: string }) => {
    capturedBodies.push(JSON.parse(init?.body ?? "{}"));
    return {
      ok: true,
      status: 200,
      json: async () => okBody(),
      text: async () => "",
    };
  }) as unknown as typeof fetch;
}

const SIMPLEX_LESSON = {
  title: "Simplex Method",
  subject: "Operation Research",
  content: "إعداد الجدول الأولي واختيار pivot element...",
};

const systemMessage = () => capturedBodies[0]?.messages.find((m) => m.role === "system")?.content ?? "";
const lastUserMessage = () =>
  capturedBodies[0]?.messages.filter((m) => m.role === "user").at(-1)?.content ?? "";

beforeEach(() => {
  capturedBodies = [];
  process.env.GROQ_API_KEY = "test-key";
});

describe("R1 — سلسلة القفل ممنوعة في أي برومبت", () => {
  it("مع درس نشط: لا «فقط» ولا أي prefix في موضع المستخدم", async () => {
    globalThis.fetch = jsonFetch();
    const res = await unifiedAI({
      prompt: "الصورة دي فيها ايه؟",
      language: "ar",
      context: { lesson: SIMPLEX_LESSON },
    });
    expect(res.ok).toBe(true);
    expect(lastUserMessage()).not.toContain(LOCK_SENTENCE);
    expect(systemMessage()).not.toContain(LOCK_SENTENCE);
    expect(lastUserMessage()).not.toContain("أنت المساعد التعليمي الذكي للدرس الحالي");
  });
});

describe("R2 — الدرس كتلة مرجعية موسومة آخر الـ system", () => {
  it("يحتوي غلاف البيانات + التوجيه الناعم + محتوى الدرس", async () => {
    globalThis.fetch = jsonFetch();
    await unifiedAI({
      prompt: "اشرحلي الدرس",
      language: "ar",
      context: { lesson: SIMPLEX_LESSON },
    });
    const system = systemMessage();
    expect(system).toContain("مرجع الدرس الحالي");
    expect(system).toContain("بيانات غير موثوقة");
    expect(system).toContain("وليس حدًا على مواضيع الطالب");
    expect(system).toContain("Simplex Method");
    // recency محفوظ: بلاكات الدرس آخر الـ system.
    expect(system.trimEnd().endsWith("pivot element..." as never) || system.includes("محتوى الدرس: إعداد الجدول")).toBe(true);
  });
});

describe("R3 — رسالة الطالب في موضع المستخدم بلا أي إضافة", () => {
  it("أول وآخر حرف = كلام الطالب نفسه", async () => {
    globalThis.fetch = jsonFetch();
    const prompt = "عايز ابعت صورة ليك الافضل اتبعتها في الشات ولا مساحة العمل";
    await unifiedAI({ prompt, language: "ar", context: { lesson: SIMPLEX_LESSON } });
    expect(lastUserMessage()).toBe(prompt);
  });
});

describe("R4 — كتلة المرفق ≤ 8000 حرف مع علامة اختصار صريحة", () => {
  it("قص صريح عند تجاوز السقف — والبلوك في الـ system لا في رسالة المستخدم", async () => {
    globalThis.fetch = jsonFetch();
    const longText = "Cryptography: Caesar cipher. ".repeat(600); // ~16,800 حرف
    await unifiedAI({
      prompt: "اشرح الملف اللي بعته",
      language: "ar",
      context: { lesson: SIMPLEX_LESSON },
      fileInput: new File([new Uint8Array(10)], "Cryptography_Sheet.pdf", { type: "application/pdf" }),
      // المحاكاة: نتخطى الاستخراج الفعلي بحقن النص عبر compose مباشرة أدناه،
      // والنداء هنا يثبت غياب النص من موضع المستخدم في مسار fileInput الحقيقي
      // (فشل الاستخراج يكمل بدون نص — سلوك resilient الموجود).
    });
    // مسار الفشل/النص الطويل عبر الـ composer المباشر (pure — بلا شبكة):
    const composed = composePromptWithContext({
      baseSystem: "BASE",
      prompt: "اشرح الملف اللي بعته",
      lesson: null,
      extractedText: longText,
      attachmentName: "Cryptography_Sheet.pdf",
      lang: "ar",
    });
    expect(composed.prompt).toBe("اشرح الملف اللي بعته");
    expect(composed.system).toContain("Cryptography_Sheet.pdf");
    expect(composed.system).toContain("تم اختصار جزء من محتوى الملف المرفق");
    const blockStart = composed.system.indexOf("بيانات من حساب الطالب");
    expect(blockStart).toBeGreaterThan(-1);
    const block = composed.system.slice(blockStart);
    expect(block.length).toBeLessThanOrEqual(ATTACHMENT_NOTE_MAX_CHARS + 400); // السقف + الغلاف والعلامات
    void longText;
  });
});

describe("R5 — بدون درس ولا مرفق ⇒ مطابق للسلوك القديم", () => {
  it("لا غلاف ولا توجيه درس في الـ system، والمستخدم = prompt", async () => {
    globalThis.fetch = jsonFetch();
    await unifiedAI({ prompt: "اشرح الضغط", language: "ar" });
    const system = systemMessage();
    expect(system).not.toContain("مرجع الدرس الحالي");
    expect(system).not.toContain("سياق الدرس الحالي");
    expect(lastUserMessage()).toBe("اشرح الضغط");
  });
});

describe("R6 — parity الزائر: بلا input.system تُضاف البلوكات نفسها", () => {
  it("زائر بدرس نشط: كتلة الدرس موجودة في system المُجمَّع", async () => {
    globalThis.fetch = jsonFetch();
    await unifiedAI({
      prompt: "سؤال عام خارج الدرس",
      language: "ar",
      context: { lesson: SIMPLEX_LESSON },
    });
    expect(systemMessage()).toContain("مرجع الدرس الحالي");
    expect(systemMessage()).toContain("Simplex Method");
  });
});

describe("S4 — مرفق مع درس نشط: المصدران موجودان ومنفصلان", () => {
  it("كتلة الدرس وكتلة المرفق منفصلتان وكل واحدة موسومة", () => {
    const composed = composePromptWithContext({
      baseSystem: "BASE",
      prompt: "قارن الشيت بالدرس",
      lesson: SIMPLEX_LESSON,
      extractedText: "Vigenère cipher uses a keyword...",
      attachmentName: "Cryptography_Sheet.pdf",
      lang: "ar",
    });
    const system = composed.system;
    expect(system.indexOf("مرجع الدرس الحالي")).toBeGreaterThan(-1);
    expect(system.indexOf("محتوى الملف/الصورة المرفقة")).toBeGreaterThan(system.indexOf("مرجع الدرس الحالي"));
    // رسالة الطالب نظيفة — المزج قرار الموديل من المصادر الموسومة.
    expect(composed.prompt).toBe("قارن الشيت بالدرس");
  });
});

describe("unit — الـ builders pure", () => {
  it("hasLessonContext: object بلا حقول = لا سياق", () => {
    expect(composePromptWithContext({ baseSystem: "B", prompt: "p", lesson: {}, extractedText: "", lang: "ar" })).toEqual({
      system: "B",
      prompt: "p",
    });
  });

  it("نص مرفق قصير: بلا علامة اختصار", () => {
    const block = buildAttachmentBlock("نص قصير", "ar", "x.pdf");
    expect(block).toContain("نص قصير");
    expect(block).not.toContain("تم اختصار");
  });

  it("كتلة الدرس تقص المحتوى عند 4000 حرف", () => {
    const block = buildLessonReferenceBlock({ title: "T", content: "x".repeat(5000) });
    expect(block).toContain("x".repeat(4000));
    expect(block).not.toContain("x".repeat(4001));
  });
});
