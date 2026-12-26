// lib/lab/__tests__/playground.test.ts
//
// اختبارات المختبر الحر (كتابة أي كود بأي لغة + تشغيله وعرض المخرجات):
//   • gradePlaygroundRun: نجاح / runtime / timeout / provider_error (بلا test cases).
//   • buildClientRunSummary: exitCode + stdout/stderr موجودين وآمنين.
//   • حدود stdin والرسائل.
//   • عقود الراوت /api/lab/playground (auth، مزوّد معزول، صفر console، حدود).
//   • ربط الواجهة: LabPlayground باللغات الخمسة، وLabDashboard بالتبويبين.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildClientRunSummary, gradePlaygroundRun } from "../grade";
import type { LabExecutionResult } from "../execution-provider";
import { LAB_ERRORS, LAB_LIMITS } from "../limits";

function execResult(partial: Partial<LabExecutionResult> = {}): LabExecutionResult {
  return {
    ok: true,
    stdout: "Hello\n",
    stderr: "",
    exitCode: 0,
    timedOut: false,
    failurePhase: null,
    ...partial,
  };
}

function read(rel: string): string {
  return readFileSync(join(process.cwd(), rel), "utf8");
}

describe("gradePlaygroundRun — تشغيل حر بلا test cases", () => {
  it("نجاح ⇒ ok + passed + صفر اختبارات", () => {
    const grade = gradePlaygroundRun(execResult(), 123);
    expect(grade.runStatus).toBe("ok");
    expect(grade.passed).toBe(true);
    expect(grade.testsTotal).toBe(0);
    expect(grade.testsPassed).toBe(0);
    expect(grade.outcomes).toEqual([]);
    expect(grade.execMs).toBe(123);
  });

  it("exit_code غير صفري ⇒ runtime_error وpassed=false", () => {
    const grade = gradePlaygroundRun(
      execResult({ ok: false, exitCode: 2, stderr: "boom\n" }),
      50,
    );
    expect(grade.runStatus).toBe("runtime_error");
    expect(grade.passed).toBe(false);
    expect(grade.failureSummary).toBeTruthy();
  });

  it("timeout ⇒ timeout", () => {
    const grade = gradePlaygroundRun(
      execResult({ ok: false, timedOut: true, exitCode: null, failurePhase: "runtime" }),
      5000,
    );
    expect(grade.runStatus).toBe("timeout");
    expect(grade.passed).toBe(false);
  });

  it("PROVIDER_FAILED ⇒ provider_error", () => {
    const grade = gradePlaygroundRun(
      execResult({ ok: false, exitCode: null, error: "PROVIDER_FAILED" }),
      10,
    );
    expect(grade.runStatus).toBe("provider_error");
    expect(grade.passed).toBe(false);
  });

  it("buildClientRunSummary يرجع stdout وstderr وexitCode مقصوصين", () => {
    const result = execResult({ exitCode: 3, stdout: "out\n", stderr: "err\n", ok: false });
    const summary = buildClientRunSummary(gradePlaygroundRun(result, 20), result);
    expect(summary.exitCode).toBe(3);
    expect(summary.stdout).toBe("out\n");
    expect(summary.stderr).toBe("err\n");
  });
});

describe("حدود المختبر الحر", () => {
  it("حد stdin موجود ورسالة STDIN_TOO_LARGE موجودة", () => {
    expect(LAB_LIMITS.maxStdinBytes).toBeGreaterThan(0);
    expect(LAB_ERRORS.STDIN_TOO_LARGE).toBeTruthy();
  });
});

describe("عقود راوت /api/lab/playground", () => {
  const route = read("app/api/lab/playground/route.ts");

  it("يتطلب مستخدم مسجّل + حد اندفاع مشترك + حد يومي", () => {
    expect(route).toContain('requireUser("message")');
    expect(route).toContain("lab-run:${user.id}");
    expect(route).toContain("lab-run-daily:${user.id}:${dayKey}");
    expect(route).toContain("LAB_RUN_DAILY_LIMIT_FREE");
    expect(route).toContain("LAB_RUN_DAILY_LIMIT_PREMIUM");
  });

  it("ينفّذ عبر المزوّد المعزول فقط — بلا تنفيذ محلي", () => {
    expect(route).toContain("getExecutionProvider()");
    expect(route).toContain("provider.execute({");
    expect(route).not.toContain("child_process");
    expect(route).not.toContain("eval(");
  });

  it("يستخدم buildClientRunSummary كمخرج وحيد + يتحقق من اللغة والحجم", () => {
    expect(route).toContain("gradePlaygroundRun(result, execMs)");
    expect(route).toContain("buildClientRunSummary(grade, result)");
    expect(route).toContain("isValidLanguage(language)");
    expect(route).toContain("isCodeWithinLimits(code)");
    expect(route).toContain("LAB_LIMITS.maxStdinBytes");
    expect(route).toContain("LAB_LIMITS.executionTimeoutMs");
    expect(route).toContain("export const maxDuration = 60");
  });

  it("أعطال البنية ترجع أخطاء واضحة بلا console", () => {
    expect(route).toContain("EXECUTION_NOT_CONFIGURED");
    expect(route).toContain("EXECUTION_PROVIDER_ERROR");
    expect(route).not.toMatch(/console\.(log|warn|error|info)\(/);
  });
});

describe("ربط واجهة المختبر الحر", () => {
  const playground = read("components/lab/LabPlayground.tsx");
  const dashboard = read("components/lab/LabDashboard.tsx");

  it("LabPlayground يدعم اللغات الخمسة ويرسل للمسار الصحيح", () => {
    for (const lang of ["python", "javascript", "java", "cpp", "c"]) {
      expect(playground).toContain(`value: "${lang}"`);
    }
    expect(playground).toContain('fetch("/api/lab/playground"');
    expect(playground).toContain("<CodeEditor");
    expect(playground).toContain("stdin");
  });

  it("LabDashboard فيه تبويبان: التمارين والمختبر الحر", () => {
    expect(dashboard).toContain('import { LabPlayground } from "@/components/lab/LabPlayground"');
    expect(dashboard).toContain("<LabPlayground executionConfigured={executionConfigured} />");
    expect(dashboard).toContain("🎯 تمارين المختبر");
    expect(dashboard).toContain("⌨️ اكتب وشغّل كودك");
  });
});
