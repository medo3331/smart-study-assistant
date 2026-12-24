// lib/lab/__tests__/safe-projection.test.ts
//
// Phase 4 — اختبارات العقود الآمنة بعد hardening M1:
//   1. buildClientExercise: العدّادات من الأعمدة الآمنة، ولا تسريب لنصوص
//      test_cases/hints حتى مع صف كامل.
//   2. gradeRun/buildClientRunSummary: الاختبار المخفي يرجع تسمية عامة
//      (hidden-N) — never اسمه ولا stdin ولا expectedStdout.

import { describe, it, expect } from "vitest";
import { buildClientExercise, type LabExerciseRow } from "../exercises";
import { gradeRun, buildClientRunSummary, type LabTestCase } from "../grade";
import type { LabExecutionResult } from "../execution-provider";

const FULL_ROW: LabExerciseRow = {
  id: "11111111-1111-1111-1111-111111111111",
  domain_id: "programming",
  topic_name: "loops-sum",
  difficulty: 1,
  language: "python",
  title: "مجموع الأرقام",
  brief: "اجمع من 1 إلى N",
  starter_code: "n = int(input())",
  test_cases: [
    { name: "sum-1-to-5", stdin: "5\n", expectedStdout: "15" },
    { name: "hidden-sum-1-to-7", stdin: "7\n", expectedStdout: "28", hidden: true },
  ],
  hints: ["تلميح سري أول", "تلميح سري ثانٍ"],
  tests_count: 2,
  hints_count: 2,
  source: "curated",
  version: 1,
};

describe("buildClientExercise — أعمدة آمنة فقط (Phase 4 M1)", () => {
  it("العدّادات من الأعمدة الآمنة tests_count/hints_count", () => {
    const client = buildClientExercise(FULL_ROW);
    expect(client.testsCount).toBe(2);
    expect(client.hintsCount).toBe(2);
  });

  it("لا تسريب: JSON الكامل بلا نصوص hints أو test_cases", () => {
    const serialized = JSON.stringify(buildClientExercise(FULL_ROW));
    expect(serialized).not.toContain("test_cases");
    expect(serialized).not.toContain("expectedStdout");
    expect(serialized).not.toContain("تلميح سري");
    expect(serialized).not.toContain("hidden-sum-1-to-7");
  });

  it("Fallback لأطوال JSONB عند غياب عدّادات عمودية (مسارات سيرفر قديمة)", () => {
    const { tests_count, hints_count, ...rest } = FULL_ROW;
    void tests_count;
    void hints_count;
    const client = buildClientExercise(rest);
    expect(client.testsCount).toBe(2);
    expect(client.hintsCount).toBe(2);
  });
});

describe("الاختبار المخفي — تسمية عامة بلا تسريب (Phase 4)", () => {
  const cases: LabTestCase[] = [
    { name: "sum-1-to-5", stdin: "5\n", expectedStdout: "15" },
    { name: "hidden-sum-1-to-7", stdin: "7\n", expectedStdout: "28", hidden: true },
  ];
  const okResult: LabExecutionResult = {
    ok: true,
    stdout: "15",
    stderr: "",
    exitCode: 0,
    timedOut: false,
  };

  it("الاسم المخفي الأصلي لا يظهر في أي outcome — تسمية hidden-N فقط", () => {
    const grade = gradeRun(cases, okResult);
    const hidden = grade.outcomes.find((o) => o.hidden);
    expect(hidden?.name).toBe("hidden-2"); // فهرس عام، وليس "hidden-sum-1-to-7"
    expect(grade.outcomes[0].name).toBe("sum-1-to-5"); // الظاهر يحتفظ باسمه
  });

  it("الملخص الآمن للعميل لا يحوي اسم المخفي ولا stdin ولا expectedStdout", () => {
    const grade = gradeRun(cases, okResult);
    const summary = buildClientRunSummary(grade, okResult);
    const serialized = JSON.stringify(summary);
    expect(serialized).not.toContain("hidden-sum-1-to-7");
    expect(serialized).not.toContain("7\\n"); // stdin المخفي
    expect(serialized).not.toContain("28"); // expectedStdout المخفي
    expect(serialized).toContain("hidden-2");
  });

  it("التسمية العامة حتمية ومتسقة بين مرات التقييم", () => {
    const a = gradeRun(cases, okResult).outcomes.find((o) => o.hidden)?.name;
    const b = gradeRun(cases, okResult).outcomes.find((o) => o.hidden)?.name;
    expect(a).toBe(b);
    expect(a).toMatch(/^hidden-\d+$/);
  });
});
