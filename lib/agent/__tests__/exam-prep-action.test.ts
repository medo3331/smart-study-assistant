/**
 * ⚡ اختبارات أداة exam_prep — زنقة الفاينل (Onboarding هجين)
 *
 * يثبت:
 *   1) validateMagicAction: المادة + تاريخ ISO إلزاميان — التاريخ اللي مش
 *      ISO يُرفض (ممنوع تخمين التاريخ إطلاقًا)، والحقول الاختيارية تُقص.
 *   2) runExamPrep: زائر بلا port ⇒ خطأ لطيف (لا كتابة في القاعدة) —
 *      نفس نمط runCreatePath، وبنجاح الـport بيرجّع daysCount.
 *   3) AGENT_ACTION_INSTRUCTIONS بتشرح الأداة للنموذج (الأسئلة سؤال سؤال).
 */

import { describe, it, expect, vi } from "vitest";

import {
  validateMagicAction,
  AGENT_ACTION_INSTRUCTIONS,
  type ExamPrepCreatedArtifact,
} from "../actions";
import { runAgentActions, type AgentActionRunnerContext } from "../action-runner";

describe("validateMagicAction — exam_prep", () => {
  it("مادة + تاريخ ISO صحيح ⇒ تتحقق مع الحقول الاختيارية", () => {
    expect(
      validateMagicAction({
        tool: "exam_prep",
        subject: "الفيزياء",
        examDate: "2026-12-30",
        targetGrade: "امتياز",
        topics: "الكهربية والمغناطيسية",
      })
    ).toEqual({
      tool: "exam_prep",
      subject: "الفيزياء",
      examDate: "2026-12-30",
      targetGrade: "امتياز",
      topics: "الكهربية والمغناطيسية",
    });
  });

  it("بدون الحقول الاختيارية ⇒ سليمة (الوكيل يقدر ينشئ بأقل بيانات)", () => {
    expect(validateMagicAction({ tool: "exam_prep", subject: "رياضة", examDate: "2026-12-25" })).toEqual({
      tool: "exam_prep",
      subject: "رياضة",
      examDate: "2026-12-25",
    });
  });

  it("تاريخ مش ISO ⇒ رفض صارم (ممنوع تخمين التاريخ)", () => {
    expect(
      validateMagicAction({ tool: "exam_prep", subject: "فيزياء", examDate: "بعد أسبوعين" })
    ).toBeNull();
    expect(
      validateMagicAction({ tool: "exam_prep", subject: "فيزياء", examDate: "30-12-2026" })
    ).toBeNull();
    expect(
      validateMagicAction({ tool: "exam_prep", subject: "فيزياء", examDate: "2026-13-40" })
    ).toBeNull();
  });

  it("مادة ناقصة أو فاضية ⇒ رفض", () => {
    expect(validateMagicAction({ tool: "exam_prep", examDate: "2026-12-30" })).toBeNull();
    expect(validateMagicAction({ tool: "exam_prep", subject: "  ", examDate: "2026-12-30" })).toBeNull();
  });

  it("targetGrade أطول من حد normalizeExamPrepInput (30) ⇒ يُقص مش يرفض", () => {
    const a = validateMagicAction({
      tool: "exam_prep",
      subject: "فيزياء",
      examDate: "2026-12-30",
      targetGrade: "غ".repeat(50),
    });
    expect(a && "targetGrade" in a && a.targetGrade).toHaveLength(30);
  });
});

describe("runAgentActions — exam_prep", () => {
  const action = { tool: "exam_prep" as const, subject: "الفيزياء", examDate: "2026-12-30" };

  it("زائر بلا port ⇒ خطأ لطيف بدون أي استدعاء (لا كتابة في القاعدة)", async () => {
    const create = vi.fn();
    // بلا port نهائيًا (زائر):
    const artifacts = await runAgentActions([action], {} as AgentActionRunnerContext);
    expect(artifacts).toHaveLength(1);
    const a = artifacts[0] as ExamPrepCreatedArtifact;
    expect(a.kind).toBe("exam_prep_created");
    expect(a.error).toBeTruthy();
    expect(a.daysCount).toBeUndefined();
    expect(create).not.toHaveBeenCalled();
  });

  it("نجاح الـport ⇒ daysCount بيرجع للعرض", async () => {
    const create = vi.fn().mockResolvedValue({ ok: true, daysCount: 10 });
    const ctx = { examPrep: { create } } as unknown as AgentActionRunnerContext;
    const artifacts = await runAgentActions([action], ctx);
    const a = artifacts[0] as ExamPrepCreatedArtifact;
    expect(a.error).toBeUndefined();
    expect(a.daysCount).toBe(10);
    expect(create).toHaveBeenCalledWith({ subject: "الفيزياء", examDate: "2026-12-30", targetGrade: undefined, topics: undefined });
  });

  it("فشل الـport (مثلاً تاريخ فات) ⇒ artifact خطأ لطيف مش استثناء", async () => {
    const create = vi.fn().mockResolvedValue({ ok: false, error: "تاريخ الامتحان لازم يكون النهاردة أو بعده." });
    const ctx = { examPrep: { create } } as unknown as AgentActionRunnerContext;
    const artifacts = await runAgentActions([action], ctx);
    const a = artifacts[0] as ExamPrepCreatedArtifact;
    expect(a.error).toContain("تاريخ الامتحان");
    expect(a.daysCount).toBeUndefined();
  });

  it("رمى الـport استثناء ⇒ artifact خطأ لطيف (try/catch مستقل لكل أداة)", async () => {
    const create = vi.fn().mockRejectedValue(new Error("boom"));
    const ctx = { examPrep: { create } } as unknown as AgentActionRunnerContext;
    const artifacts = await runAgentActions([action], ctx);
    expect((artifacts[0] as ExamPrepCreatedArtifact).error).toBe("boom");
  });
});

describe("AGENT_ACTION_INSTRUCTIONS — توجيه الـOnboarding الهجين", () => {
  it("بتشرح exam_prep وقاعدة اسأل-قبل-ما-تنشئ", () => {
    const text = AGENT_ACTION_INSTRUCTIONS;
    expect(text).toContain("exam_prep");
    expect(text).toContain("زنقة الفاينل");
    expect(text).toContain("اسأل قبل ما تنشئ");
    expect(text).toContain("ممنوع تخمّن التاريخ");
  });
});
