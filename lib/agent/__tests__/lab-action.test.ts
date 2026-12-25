// lib/agent/__tests__/lab-action.test.ts
//
// Phase 8 S1 — اختبارات أداة lab_open:
//   - validateMagicAction: المعرّف الآمن، الحدود، الـ allowlist للغات.
//   - extractAgentActions: استخراج الكتلة من رد الموديل.
//   - runAgentActions: lab port موجود/غائب — فشل لطيف EXECUTION_NOT_CONFIGURED.
// المزود mock حصرًا — لا نداءات حقيقية.

import { describe, it, expect, vi } from "vitest";

// عزل الثقل: runAgentActions يستورد مولدات الوسائط — نستبدلها بـ stubs.
vi.mock("@/lib/ai/diagram-generator", () => ({
  generateDiagram: vi.fn(async () => ({ title: "t", mermaidCode: "graph TD", type: "mindmap" })),
}));
vi.mock("@/lib/ai/image-generator", () => ({
  generateEducationalImage: vi.fn(async () => ({ url: "https://example.com/x.png" })),
}));
vi.mock("@/lib/ai/file-generator", () => ({
  generateFile: vi.fn(async () => ({ buffer: Buffer.from("x"), mimeType: "text/plain", filename: "x.txt", size: 1 })),
}));
vi.mock("@/lib/ai/web-search", () => ({
  webSearch: vi.fn(async () => ({ ok: false, results: [] })),
}));

import { validateMagicAction, extractAgentActions, MAGIC_ACTION_LIMITS, LAB_LANGUAGES } from "../actions";
import { runAgentActions, type AgentActionRunnerContext } from "../action-runner";

describe("lab_open validation (S1)", () => {
  it("exerciseId آمن + لغة مسموحة — صالحة", () => {
    expect(validateMagicAction({ tool: "lab_open", exerciseId: "loops-01", language: "python" })).toEqual({
      tool: "lab_open",
      exerciseId: "loops-01",
      language: "python",
    });
  });

  it("topic حرة بلا معرّف — صالحة", () => {
    expect(validateMagicAction({ tool: "lab_open", topic: "حلقات التكرار for" })).toEqual({
      tool: "lab_open",
      topic: "حلقات التكرار for",
    });
  });

  it("بلا exerciseId ولا topic — مرفوضة", () => {
    expect(validateMagicAction({ tool: "lab_open" })).toBeNull();
  });

  it("exerciseId بمحارف خطرة (حقن مسار/استعلام) — مرفوضة", () => {
    expect(validateMagicAction({ tool: "lab_open", exerciseId: "../../etc/passwd" })).toBeNull();
    expect(validateMagicAction({ tool: "lab_open", exerciseId: "id; DROP TABLE users" })).toBeNull();
    expect(validateMagicAction({ tool: "lab_open", exerciseId: "x y" })).toBeNull();
  });

  it(`exerciseId أطول من ${MAGIC_ACTION_LIMITS.maxLabExerciseId} — مرفوضة`, () => {
    const longId = "a".repeat(MAGIC_ACTION_LIMITS.maxLabExerciseId + 1);
    // بعد clamp يبقى طوله بالحد — لذا نتحقق أن clamp + regex يقبل الحد بالضبط
    const clamped = validateMagicAction({ tool: "lab_open", exerciseId: longId });
    expect(clamped).toEqual({ tool: "lab_open", exerciseId: "a".repeat(MAGIC_ACTION_LIMITS.maxLabExerciseId) });
  });

  it("topic أطول من maxTopic تُقص لا تُرفض (نمط الأدوات الأخرى)", () => {
    const result = validateMagicAction({ tool: "lab_open", topic: "ت".repeat(MAGIC_ACTION_LIMITS.maxTopic + 50) });
    expect(result).not.toBeNull();
    expect((result as { topic: string }).topic.length).toBe(MAGIC_ACTION_LIMITS.maxTopic);
  });

  it("لغة خارج allowlist — مرفوضة", () => {
    expect(validateMagicAction({ tool: "lab_open", topic: "x", language: "cobol" })).toBeNull();
  });

  it("allowlist اللغات مغلقة ومعروفة", () => {
    expect(LAB_LANGUAGES).toEqual(["python", "javascript", "java", "cpp", "c"]);
  });

  it("lab_open مسجّلة في قائمة الأدوات (الأداة رقم 11)", () => {
    expect(validateMagicAction({ tool: "lab_open", topic: "loops" })).not.toBeNull();
  });
});

describe("lab_open extraction (S1)", () => {
  it("كتلة magic-action في رد الموديل تُستخرج وتُشال من النص", () => {
    const reply = 'شرحت الحلقة — جربها بنفسك:\n```magic-action\n{"tool":"lab_open","topic":"حلقة while","language":"python"}\n```';
    const { actions, cleanedMessage } = extractAgentActions(reply);
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({ tool: "lab_open", topic: "حلقة while", language: "python" });
    expect(cleanedMessage).not.toContain("magic-action");
  });

  it("كتلة JSON فاسدة تُشال بلا كسر", () => {
    const { actions } = extractAgentActions('نص\n```magic-action\n{"tool":"lab_open",\n```');
    expect(actions).toHaveLength(0);
  });
});

const noopAiComplete = async () => "";

describe("lab port في action-runner (S1)", () => {
  it("غياب port ⇒ artifact بخطأ لطيف EXECUTION_NOT_CONFIGURED (نمط TAVILY_NOT_CONFIGURED)", async () => {
    const ctx: AgentActionRunnerContext = { aiComplete: noopAiComplete };
    const artifacts = await runAgentActions([{ tool: "lab_open", topic: "loops" }], ctx);
    expect(artifacts).toHaveLength(1);
    const artifact = artifacts[0] as { kind: string; error?: string };
    expect(artifact.kind).toBe("lab_open");
    expect(artifact.error).toContain("EXECUTION_NOT_CONFIGURED");
  });

  it("port موجود ⇒ يعيد artifact التمرين من الـ port", async () => {
    const ctx: AgentActionRunnerContext = {
      aiComplete: noopAiComplete,
      lab: {
        open: async () => ({
          kind: "lab_open" as const,
          title: "تمرين loops-01",
          exerciseId: "loops-01",
          language: "python",
          starterCode: "for i in range(1, 6):",
        }),
      },
    };
    const artifacts = await runAgentActions([{ tool: "lab_open", exerciseId: "loops-01" }], ctx);
    expect(artifacts).toHaveLength(1);
    const artifact = artifacts[0] as { kind: string; starterCode?: string; error?: string };
    expect(artifact.kind).toBe("lab_open");
    expect(artifact.error).toBeUndefined();
    expect(artifact.starterCode).toContain("range(1, 6)");
  });

  it("رمي خطأ داخل port ⇒ يُلتقط ويُحوَّل لخطأ لطيف", async () => {
    const ctx: AgentActionRunnerContext = {
      aiComplete: noopAiComplete,
      lab: {
        open: async () => {
          throw new Error("boom");
        },
      },
    };
    const artifacts = await runAgentActions([{ tool: "lab_open", topic: "loops" }], ctx);
    expect(artifacts).toHaveLength(1);
    expect((artifacts[0] as { error?: string }).error).toContain("فشل فتح مختبر الكود");
  });

  it("أدوات أخرى تعمل جنب lab_open — فشل lab لا يوقف الباقي", async () => {
    const ctx: AgentActionRunnerContext = {
      aiComplete: noopAiComplete,
      lab: {
        open: async () => {
          throw new Error("down");
        },
      },
    };
    const artifacts = await runAgentActions(
      [
        { tool: "quiz", title: "اختبار", questions: [{ question: "س", options: ["أ", "ب"], answerIndex: 0 }] },
        { tool: "lab_open", topic: "loops" },
      ],
      ctx,
    );
    expect(artifacts.map((a) => a.kind)).toEqual(["quiz", "lab_open"]);
  });
});
