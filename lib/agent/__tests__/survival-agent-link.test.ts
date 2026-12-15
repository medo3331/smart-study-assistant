/**
 * 🧭 Phase 5 — ربط زنقة الفاينل بـ Magic Agent
 * ------------------------------------------------------------
 * الأدوات الجديدتان (survival_status / study_day): العقد، التحقق،
 * والتعليمات. وحساب الوضع الصادق من خطط فعلية (computeSurvivalStatuses).
 */
import { describe, expect, it } from "vitest";

import {
  AGENT_ACTION_INSTRUCTIONS,
  MAGIC_ACTION_TOOLS,
  validateMagicAction,
} from "../actions";

import { computeSurvivalStatuses, formatSurvivalStatusBlock } from "@/lib/magic/final-survival-context";
import type { ExamPlan } from "@/lib/exam-plans";

function plan(partial: {
  subject: string;
  examDate: string;
  days: Array<{ studyDate: string; isDone: boolean; title?: string }>;
}): ExamPlan {
  return {
    id: "plan-1",
    subject: partial.subject,
    examDate: partial.examDate,
    sourceText: null,
    isArchived: false,
    createdAt: "2026-01-01T00:00:00Z",
    days: partial.days.map((d, i) => ({
      id: `day-${i}`,
      dayNumber: i + 1,
      studyDate: d.studyDate,
      kind: "content" as const,
      title: d.title ?? `يوم ${i + 1}`,
      description: "",
      isDone: d.isDone,
      lectureIds: [],
      documentIds: [],
    })),
  };
}

describe("عقد الأدوات — survival_status وstudy_day", () => {
  it("الأداتان مسجّلتان في MAGIC_ACTION_TOOLS", () => {
    expect(MAGIC_ACTION_TOOLS).toContain("survival_status");
    expect(MAGIC_ACTION_TOOLS).toContain("study_day");
  });

  it("التحقق: أداة بلا مدخلات تُقبل", () => {
    expect(validateMagicAction({ tool: "survival_status" })).toEqual({ tool: "survival_status" });
    expect(validateMagicAction({ tool: "study_day" })).toEqual({ tool: "study_day" });
  });

  it("التحقق: مدخلات زائدة تُتجاهل — الأداة قراءة فقط", () => {
    const cleaned = validateMagicAction({ tool: "survival_status", subject: "اختراق?" });
    expect(cleaned).toEqual({ tool: "survival_status" });
  });

  it("التعليمات بتشرح الأداتين للنموذج", () => {
    expect(AGENT_ACTION_INSTRUCTIONS).toContain("survival_status");
    expect(AGENT_ACTION_INSTRUCTIONS).toContain("study_day");
  });
});

describe("computeSurvivalStatuses — أرقام صادقة من خطط فعلية", () => {
  const today = "2026-01-15";

  it("يوم فات وما اتعملش ⇒ متأخر + مهمة اللحاق هي أقرب يوم فايت", () => {
    const [s] = computeSurvivalStatuses(
      [
        plan({
          subject: "Cryptography",
          examDate: "2026-01-23",
          days: [
            { studyDate: "2026-01-13", isDone: false, title: "محاضرة 1" },
            { studyDate: "2026-01-14", isDone: true, title: "محاضرة 2" },
            { studyDate: "2026-01-15", isDone: false, title: "محاضرة 3" },
          ],
        }),
      ],
      today
    );
    expect(s.subject).toBe("Cryptography");
    expect(s.daysLeft).toBe(8);
    expect(s.overdueDays).toBe(1);
    expect(s.progressPct).toBe(33);
    // todaysDay: اليوم بالظبط موجود فهو مهمة الحالية.
    expect(s.nextTask).toBe("محاضرة 3");
  });

  it("مفيش خطة ⇒ مفيش ادعاء وضع", () => {
    expect(computeSurvivalStatuses([], today)).toEqual([]);
    expect(formatSurvivalStatusBlock([])).toContain("لا توجد خطط");
  });

  it("التاريخ فات ⇒ daysLeft سالب وموضّح في النص", () => {
    const [s] = computeSurvivalStatuses(
      [plan({ subject: "X", examDate: "2026-01-10", days: [{ studyDate: "2026-01-09", isDone: true }] })],
      today
    );
    expect(s.daysLeft).toBe(-5);
    expect(formatSurvivalStatusBlock([s])).toContain("فات");
  });

  it("مهمة اليوم المنجزة ⇒ nextTask null (صدق — مش هنرشّح شغل مخلّص)", () => {
    const [s] = computeSurvivalStatuses(
      [plan({ subject: "Y", examDate: "2026-01-20", days: [{ studyDate: "2026-01-15", isDone: true, title: "مراجعة" }] })],
      today
    );
    expect(s.nextTask).toBeNull();
    expect(s.overdueDays).toBe(0);
  });
});
