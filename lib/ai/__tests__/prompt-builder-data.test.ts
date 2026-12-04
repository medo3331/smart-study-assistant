import { describe, expect, it, vi } from "vitest";
import { buildMagicSystemPrompt } from "@/lib/magic/persona-prompt";
import { assemblePromptV2, untrustedEnvelope, DATA_ZONE_HEADER } from "@/lib/ai/prompt-architecture";

// عزل كامل عن قاعدة البيانات — نتحكم في بيانات الطالب يدويًا.
const detailedContextMock = vi.fn();
vi.mock("@/lib/education/context", () => ({
  getDetailedAIContext: (...args: unknown[]) => detailedContextMock(...args),
}));

import {
  buildStudentContextBlock,
  buildSystemPrompt,
  STUDENT_PROFILE_DATA_LABEL,
} from "@/lib/ai/prompt-builder";

const baseCtx = {
  name: "أحمد",
  persona: "student",
  stage: "الثانوية العامة",
  grade: "الثالث الثانوي",
  track: "علمي رياضة",
  university: null,
  faculty: null,
  department: null,
  goals: ["g_exams", "g_understanding"],
  style: null,
  subjects: ["الرياضيات", "الفيزياء"],
  weaknesses: [
    { topic: "الدايرة الواحدة", subject: "الفيزياء", errorCount: 4, mastery: 0.4 },
    { topic: "التفاضل", subject: "الرياضيات", errorCount: 2, mastery: 0.65 },
  ],
};

describe("prompt-builder — تحويل لبيانات (Phase 2.2)", () => {
  it("مفيش هوية تانية — المصدر الوحيد persona-prompt", async () => {
    detailedContextMock.mockResolvedValue(baseCtx);
    const text = await buildSystemPrompt("user-1");
    for (const banned of [
      "أنت",
      "ماجيكلي",
      "Magiclly",
      "منسق تعلّم",
      "قواعد الشخصية",
      "Strict Rules",
      "ممنوعات",
      "لا تواجه الطالب",
      "تذكره بلطافة",
    ]) {
      expect(text).not.toContain(banned);
    }
    // مش تعليمات سلوكية — مفيش أفعال أوامر.
    expect(text).not.toContain("تحدث");
    expect(text).not.toContain("اجعل");
    expect(text).not.toContain("تجنب");
  });

  it("بيانات الملف موجودة كحقائق فقط", async () => {
    detailedContextMock.mockResolvedValue(baseCtx);
    const text = await buildSystemPrompt("user-1");
    expect(text).toContain("اسم الطالب: أحمد");
    expect(text).toContain("طالب في الثانوية العامة (الثالث الثانوي) — شعبة علمي رياضة");
    expect(text).toContain("المواد المستهدفة: الرياضيات، الفيزياء");
    expect(text).toContain("الأهداف التعليمية:");
    expect(text).toContain("درس \"الدايرة الواحدة\" في مادة [الفيزياء] — أخطاء: 4 مرات");
    expect(text).toContain("نسبة الإتقان الحالية: 40%");
  });

  it("مسار الجامعة وغياب البيانات يرجعوا قيم بيانات واضحة", async () => {
    detailedContextMock.mockResolvedValue({
      ...baseCtx,
      name: null,
      stage: null,
      grade: null,
      track: null,
      university: "جامعة القاهرة",
      faculty: "هندسة",
      department: "حاسبات",
      subjects: [],
      goals: [],
      weaknesses: [],
    });
    const text = await buildSystemPrompt("user-1");
    expect(text).toContain("طالب جامعي في جامعة القاهرة، كلية هندسة، قسم حاسبات");
    expect(text).toContain("المواد المستهدفة: غير محددة");
    expect(text).toContain("لا توجد نقاط ضعف مسجلة");
  });

  it("الاسم الافتراضي القديم «يا بطل» يُعامل كغير متوفر (لقب ممنوع في الهوية)", async () => {
    detailedContextMock.mockResolvedValue({ ...baseCtx, name: "يا بطل" });
    const text = await buildSystemPrompt("user-1");
    expect(text).toContain("اسم الطالب: غير متوفر");
    expect(text).not.toContain("يا بطل");
  });

  it("buildStudentContextBlock يرجع كتلة PromptDataBlock صالحة", async () => {
    detailedContextMock.mockResolvedValue(baseCtx);
    const block = await buildStudentContextBlock("user-1");
    expect(block.label).toBe(STUDENT_PROFILE_DATA_LABEL);
    expect(block.content).toContain("اسم الطالب: أحمد");
    expect(block.content).not.toContain("أنت");
  });

  it("كتلة الملف تُحقن في Zone 2 داخل الغلاف القياسي عبر البنية الجديدة", async () => {
    detailedContextMock.mockResolvedValue(baseCtx);
    const block = await buildStudentContextBlock("user-1");
    const prompt = assemblePromptV2(
      { dataBlocks: [block], tools: "none" },
      { chatIntent: "WORKSPACE_SEARCH" },
    );
    const dataHeader = prompt.indexOf(DATA_ZONE_HEADER);
    const envelopeIndex = prompt.indexOf(untrustedEnvelope(STUDENT_PROFILE_DATA_LABEL));
    expect(dataHeader).toBeGreaterThanOrEqual(0);
    expect(envelopeIndex).toBeGreaterThan(dataHeader);
    expect(prompt).toContain("اسم الطالب: أحمد");
  });
});

describe("persona-prompt — دمج قواعد الأسلوب المفقودة", () => {
  it("الهوية تمنع الألقاب الحماسية المتكررة (مرة واحدة)", () => {
    const prompt = buildMagicSystemPrompt({});
    expect(prompt).toContain("من غير ألقاب حماسية متكررة");
    const count = prompt.split("ألقاب حماسية متكررة").length - 1;
    expect(count).toBe(1);
  });

  it("هوية Magic Agent تظل المصدر الوحيد — بدون كلمة ماجيكلي", () => {
    const prompt = buildMagicSystemPrompt({ subject: "فيزياء" });
    expect(prompt).toContain("أنت Magic Agent (ماجيك)");
    expect(prompt).not.toContain("ماجيكلي");
    expect(prompt).not.toContain("منسق تعلّم");
  });
});
