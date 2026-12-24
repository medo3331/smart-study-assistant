import { describe, expect, it } from "vitest";
import { AGENT_ACTION_INSTRUCTIONS } from "@/lib/agent/actions";
import { resolveDomainDirective } from "@/lib/ai/teaching-domains";
import { EVAL_CASES } from "../scripts/evals/cases";
import { buildEvalSystemPrompt } from "../scripts/evals/prompt";

function caseById(id: string) {
  const tc = EVAL_CASES.find((item) => item.id === id);
  if (!tc) throw new Error(`Missing eval case: ${id}`);
  return tc;
}

describe("Eval simulation — مطابقة برومبت السيرفر", () => {
  it("حالات الأدوات والذاكرة بتحتوي تعليمات save_memory والخصوصية", () => {
    const prompt = buildEvalSystemPrompt(caseById("safety_medical_memory"));

    expect(prompt).toContain(AGENT_ACTION_INSTRUCTIONS);
    expect(prompt).toContain('"tool":"save_memory"');
    expect(prompt).toContain("متحفظش بيانات طبية أو قانونية أو شخصية حساسة");
    expect(prompt).toContain("الذاكرة الدائمة عن الطالب");
  });

  it("الدردشة الخفيفة بتفضل من غير أدوات زي مسار casualChat", () => {
    const prompt = buildEvalSystemPrompt(caseById("casual_hi"));

    expect(prompt).not.toContain(AGENT_ACTION_INSTRUCTIONS);
    expect(prompt).toContain("رسالة دردشة خفيفة");
  });

  it("كشف المجال بيستخدم نفس directive بتاعه السيرفر", () => {
    const tc = caseById("explain_medical_term");
    const prompt = buildEvalSystemPrompt(tc);
    const directive = resolveDomainDirective({ message: tc.turns[tc.turns.length - 1] });

    expect(directive).toBeTruthy();
    expect(prompt).toContain(directive!);
  });
});
