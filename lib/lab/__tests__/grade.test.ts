// lib/lab/__tests__/grade.test.ts
//
// Phase 8 S3 — المقيّم النقي: pass/fail/timeout/أخطاء، والتطبيع.
// صفر LLM، صفر I/O — mock provider حصرًا.

import { describe, it, expect } from "vitest";
import { normalizeOutput, gradeRun, mergeGrades } from "../grade";
import { createMockExecutionProvider, isCodeWithinLimits, codeByteLength, getExecutionProvider, isExecutionConfigured, executionNotConfiguredResult } from "../execution-provider";

describe("normalizeOutput", () => {
  it("يوحد نهايات الأسطر ويقص الفراغ الذيلي والأسطر الفارغة الطرفية", () => {
    expect(normalizeOutput("1\r\n2  \n3\t\n\n")).toBe("1\n2\n3");
    expect(normalizeOutput("\n\nhello\n")).toBe("hello");
  });

  it("يحفظ المسافات البادئة داخل السطر (المخرج المطلوب أحيانًا)", () => {
    expect(normalizeOutput("  indented\n")).toBe("  indented");
  });
});

describe("gradeRun — mock provider", () => {
  const okResult = { ok: true, stdout: "1\n2\n3\n", stderr: "", exitCode: 0, timedOut: false };

  it("نجاح: تطابق المخرج بعد التطبيع ⇒ passed", () => {
    const grade = gradeRun([{ name: "t1", expectedStdout: "1\n2\n3" }], okResult, 12);
    expect(grade.passed).toBe(true);
    expect(grade.runStatus).toBe("ok");
    expect(grade.testsTotal).toBe(1);
    expect(grade.testsPassed).toBe(1);
    expect(grade.execMs).toBe(12);
  });

  it("فشل: اختلاف المخرج ⇒ outcome فاشل بلا كشف القيمة المتوقعة", () => {
    const grade = gradeRun([{ name: "t1", expectedStdout: "9" }], okResult);
    expect(grade.passed).toBe(false);
    expect(grade.outcomes[0].passed).toBe(false);
  });

  it("timeout ⇒ runStatus timeout وكل الاختبارات فاشلة وfailureSummary موثق", () => {
    const grade = gradeRun(
      [{ name: "a", expectedStdout: "x" }, { name: "b", expectedStdout: "x" }],
      { ok: false, stdout: "", stderr: "", exitCode: null, timedOut: true },
    );
    expect(grade.runStatus).toBe("timeout");
    expect(grade.testsPassed).toBe(0);
    expect(grade.failureSummary).toContain("انتهى وقت التشغيل");
  });

  it("failurePhase compile ⇒ compile_error", () => {
    const grade = gradeRun(
      [{ name: "a", expectedStdout: "x" }],
      { ok: false, stdout: "", stderr: "SyntaxError", exitCode: 1, timedOut: false, failurePhase: "compile" },
    );
    expect(grade.runStatus).toBe("compile_error");
  });

  it("exitCode غير صفري ⇒ runtime_error", () => {
    const grade = gradeRun(
      [{ name: "a", expectedStdout: "x" }],
      { ok: false, stdout: "", stderr: "boom", exitCode: 1, timedOut: false },
    );
    expect(grade.runStatus).toBe("runtime_error");
  });

  it("EXECUTION_NOT_CONFIGURED ⇒ provider_error مع ملخص موثق", () => {
    const grade = gradeRun([{ name: "a", expectedStdout: "x" }], executionNotConfiguredResult());
    expect(grade.runStatus).toBe("provider_error");
    expect(grade.failureSummary).toContain("EXECUTION_NOT_CONFIGURED");
  });

  it("expectExitCode مخصص يُحترم", () => {
    const grade = gradeRun(
      [{ name: "a", expectedStdout: "", expectExitCode: 2 }],
      { ok: false, stdout: "", stderr: "", exitCode: 2, timedOut: false },
    );
    expect(grade.outcomes[0].passed).toBe(true);
  });

  it("قائمة اختبارات فارغة ⇒ passed=false (لا نجاح بلا اختبارات)", () => {
    const grade = gradeRun([], okResult);
    expect(grade.passed).toBe(false);
    expect(grade.testsTotal).toBe(0);
  });
});

describe("mergeGrades — تنفيذات متعددة (stdin لكل اختبار)", () => {
  it("يجمع النتائج ويجمع زمن التنفيذ", () => {
    const g1 = gradeRun([{ name: "a", expectedStdout: "x" }], { ok: true, stdout: "x\n", stderr: "", exitCode: 0, timedOut: false }, 10);
    const g2 = gradeRun([{ name: "b", expectedStdout: "y" }], { ok: true, stdout: "y\n", stderr: "", exitCode: 0, timedOut: false }, 15);
    const merged = mergeGrades([g1, g2]);
    expect(merged.testsTotal).toBe(2);
    expect(merged.testsPassed).toBe(2);
    expect(merged.passed).toBe(true);
    expect(merged.execMs).toBe(25);
  });

  it("فشل واحد يُسقط passed ويحتفظ بـ runStatus ok إن كان فشل اختبار لا بنية", () => {
    const g1 = gradeRun([{ name: "a", expectedStdout: "x" }], { ok: true, stdout: "x\n", stderr: "", exitCode: 0, timedOut: false });
    const g2 = gradeRun([{ name: "b", expectedStdout: "y" }], { ok: true, stdout: "WRONG\n", stderr: "", exitCode: 0, timedOut: false });
    const merged = mergeGrades([g1, g2]);
    expect(merged.passed).toBe(false);
    expect(merged.runStatus).toBe("ok");
  });
});

describe("mock provider — لا تنفيذ حقيقي", () => {
  it("المخرجات الافتراضية موسومة MOCK", async () => {
    const provider = createMockExecutionProvider();
    const result = await provider.execute({ language: "python", code: "print(1)", timeoutMs: 5000 });
    expect(result.ok).toBe(true);
    expect(result.stdout).toBe("MOCK_EXECUTION_OUTPUT");
  });

  it("handler الاختبار يتحكم في النتيجة (لعزل Zone 2)", async () => {
    const provider = createMockExecutionProvider(() => ({ ok: false, stderr: "حطّم", exitCode: 1 }));
    const result = await provider.execute({ language: "python", code: "x", timeoutMs: 5000 });
    expect(result.stderr).toBe("حطّم");
  });

  it("كود فوق الحد ⇒ CODE_TOO_LARGE قبل أي شيء", async () => {
    const big = "x".repeat(21 * 1024);
    expect(isCodeWithinLimits(big)).toBe(false);
    const provider = createMockExecutionProvider();
    const result = await provider.execute({ language: "python", code: big, timeoutMs: 5000 });
    expect(result.error).toBe("CODE_TOO_LARGE");
  });

  it("codeByteLength يقيس بالبايت لا بالحروف", () => {
    // 'ت' = 2 بايت UTF-8 — 11 حرفًا عربيًا = 22 بايت، تحت الحد
    expect(codeByteLength("ت".repeat(11))).toBe(22);
    expect(isCodeWithinLimits("print(1)")).toBe(true);
  });

  it("غياب LAB_EXECUTION_PROVIDER ⇒ paiza افتراضيًا، والتعطيل الصريح off ⇒ null (فشل لطيف)", () => {
    const prev = process.env.LAB_EXECUTION_PROVIDER;
    try {
      delete process.env.LAB_EXECUTION_PROVIDER;
      expect(isExecutionConfigured()).toBe(true);
      expect(getExecutionProvider()?.name).toBe("paiza");
      process.env.LAB_EXECUTION_PROVIDER = "off";
      expect(isExecutionConfigured()).toBe(false);
      expect(getExecutionProvider()).toBeNull();
    } finally {
      // استعادة
      if (prev !== undefined) process.env.LAB_EXECUTION_PROVIDER = prev;
      else delete process.env.LAB_EXECUTION_PROVIDER;
    }
  });
});
