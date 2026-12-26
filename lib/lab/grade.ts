// lib/lab/grade.ts
//
// Phase 8 — المقيّم النقي (pure، صفر LLM، صفر I/O).
// يأخذ نتيجة تنفيذ المزود + test cases سيرفر-فقط، ويرجّع ملخص الدرجات.
//
// القاعدة الأمنية (نمط lesson_quiz_attempts): test cases وإجاباتها المتوقعة
// **لا تغادر السيرفر أبدًا** — ما يُرسل للعميل هو `buildClientRunSummary`:
// أسماء الاختبارات ونتيجة pass/fail فقط، ومخرجات التشغيل مقصوصة.
// أي نص من المزود (stderr/stdout) بيانات غير موثوقة — يدخل البرومبت إن دخل
// داخل untrustedEnvelope حصرًا (انظر runResultToUntrustedBlock).

import type { LabExecutionResult } from "./execution-provider";
import { LAB_LIMITS } from "./limits";

/* -------------------------------------------------------------------------- */
/* الأنواع                                                                     */
/* -------------------------------------------------------------------------- */

/** حالة اختبار واحدة — تُخزَّن سيرفر-فقط في lab_exercises.test_cases. */
export interface LabTestCase {
  /** اسم آمن للعرض (مثلاً "loop-3-to-5"). */
  name: string;
  /** مدخل قياسي لهذا الاختبار — كل اختبار = تنفيذ مستقل. */
  stdin?: string;
  /** المخرج المتوقع — مقارنة بعد التطبيع. */
  expectedStdout?: string;
  /** كود الخروج المتوقع (افتراضي 0). */
  expectExitCode?: number;
  /** مخفي = يظهر للطالب pass/fail فقط، بلا أي تفاصيل. */
  hidden?: boolean;
}

export interface LabTestOutcome {
  name: string;
  hidden: boolean;
  passed: boolean;
}

export type LabRunStatus = "ok" | "compile_error" | "runtime_error" | "timeout" | "provider_error";

export interface LabGradeSummary {
  runStatus: LabRunStatus;
  /** نجاح = كل الاختبارات (غير المخفية والمخفية) نجحت. */
  passed: boolean;
  testsTotal: number;
  testsPassed: number;
  outcomes: LabTestOutcome[];
  /** إجمالي زمن التنفيذ المقاس سيرفرًا (ms) — null إن لم يُقَس. */
  execMs: number | null;
  /** ملخص فشل حتمي قصير — من حالة التنفيذ، لا من محتوى الاختبارات. */
  failureSummary: string | null;
}

/* -------------------------------------------------------------------------- */
/* تطبيع المخرجات — مقارنة عادلة عبر أنظمة التشغيل                              */
/* -------------------------------------------------------------------------- */

/**
 * تطبيع المخرج للمقارنة: توحيد نهايات الأسطر، إزالة الفراغات الذيلية من كل
 * سطر، وإزالة الأسطر الفارغة الطرفية. المسافات البادئة داخل السطر **محفوظة**
 * (المسافة البادئة مخرج مطلوب أحيانًا).
 */
export function normalizeOutput(raw: string): string {
  const lines = (raw ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""));
  // إزالة الأسطر الفارغة الطرفية فقط — المسافات البادئة داخل السطر محفوظة.
  while (lines.length > 0 && lines[0] === "") lines.shift();
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.join("\n");
}

/* -------------------------------------------------------------------------- */
/* التقييم                                                                     */
/* -------------------------------------------------------------------------- */

function statusOf(
  result: LabExecutionResult,
  /** بعض التمارين تتوقع exitCode غير صفري عمدًا — لا يُعد runtime_error. */
  nonZeroExitIsExpected: boolean,
): { runStatus: LabRunStatus; failureSummary: string | null } {
  if (result.error === "EXECUTION_NOT_CONFIGURED") {
    return { runStatus: "provider_error", failureSummary: "بيئة التنفيذ غير مضبوطة — EXECUTION_NOT_CONFIGURED." };
  }
  if (result.error === "CODE_TOO_LARGE") {
    return { runStatus: "provider_error", failureSummary: "الكود أكبر من الحد المسموح — CODE_TOO_LARGE." };
  }
  if (result.error === "PROVIDER_FAILED") {
    return { runStatus: "provider_error", failureSummary: "فشل نداء بيئة التنفيذ — PROVIDER_FAILED." };
  }
  if (result.timedOut) {
    return { runStatus: "timeout", failureSummary: `انتهى وقت التشغيل (الحد ${LAB_LIMITS.executionTimeoutMs}ms).` };
  }
  if (result.failurePhase === "compile") {
    return { runStatus: "compile_error", failureSummary: "فشل الترجمة — اقرأ رسالة الخطأ وحدد السطر." };
  }
  if (result.failurePhase === "runtime") {
    return { runStatus: "runtime_error", failureSummary: "خطأ أثناء التشغيل — راجع رسالة الخطأ." };
  }
  if (result.exitCode !== null && result.exitCode !== 0 && !nonZeroExitIsExpected) {
    return { runStatus: "runtime_error", failureSummary: "خطأ أثناء التشغيل — راجع رسالة الخطأ." };
  }
  return { runStatus: "ok", failureSummary: null };
}

/**
 * تقييم نتيجة تنفيذ واحدة مقابل قائمة الاختبارات.
 * ملاحظة: كل اختبار يحتاج تنفيذًا مستقلًا بـ stdin الخاص به — الراوت ينفّذ
 * الحلقة ويمرر النتيجة الأخيرة/المجمعة هنا؛ للاختبارات ذات stdin مختلف،
 * يُستدعى gradeRun مرة لكل نتيجة ويُدمج عبر mergeGrades.
 */
export function gradeRun(
  testCases: LabTestCase[],
  result: LabExecutionResult,
  execMs: number | null = null,
): LabGradeSummary {
  const cases = testCases.slice(0, LAB_LIMITS.maxTestsPerExercise);
  const nonZeroExitIsExpected =
    result.exitCode !== null &&
    result.exitCode !== 0 &&
    cases.some((tc) => (typeof tc.expectExitCode === "number" ? tc.expectExitCode : 0) === result.exitCode);
  const { runStatus, failureSummary } = statusOf(result, nonZeroExitIsExpected);

  const outcomes: LabTestOutcome[] = cases.map((tc, i) => ({
    // 🔒 Phase 4: الاختبار المخفي يرجع **تسمية عامة** (hidden-N) فقط — لا
    //    اسمه الأصلي ولا stdin ولا expectedStdout (كانت أسماء البذور تكشف
    //    المدخل/المخرج المتوقع عبر outcome.name).
    name: tc.hidden ? `hidden-${i + 1}` : tc.name,
    hidden: Boolean(tc.hidden),
    passed: false,
  }));
  if (runStatus === "ok") {
    for (let i = 0; i < cases.length; i++) {
      const tc = cases[i];
      const expectedExit = typeof tc.expectExitCode === "number" ? tc.expectExitCode : 0;
      const exitOk = (result.exitCode ?? 0) === expectedExit;
      const stdoutOk = normalizeOutput(result.stdout) === normalizeOutput(tc.expectedStdout ?? "");
      outcomes[i].passed = exitOk && stdoutOk;
    }
  }

  const testsPassed = outcomes.filter((o) => o.passed).length;
  return {
    runStatus,
    passed: outcomes.length > 0 && testsPassed === outcomes.length,
    testsTotal: outcomes.length,
    testsPassed,
    outcomes,
    execMs,
    failureSummary,
  };
}

/**
 * تقييم تشغيل حر (المختبر الحر — بلا test cases): بيرجّع حالة التشغيل
 * وسرعة التنفيذ فقط، بلا أي اختبارات. `passed` هنا = التشغيل نفسه نجح
 * (exit 0 من غير timeout/compile/runtime/provider error).
 */
export function gradePlaygroundRun(
  result: LabExecutionResult,
  execMs: number | null = null,
): LabGradeSummary {
  const { runStatus, failureSummary } = statusOf(result, false);
  return {
    runStatus,
    passed: runStatus === "ok",
    testsTotal: 0,
    testsPassed: 0,
    outcomes: [],
    execMs,
    failureSummary,
  };
}

/** دمج تقييمات تنفيذات متعددة (اختبار لكل stdin) في ملخص واحد. */
export function mergeGrades(grades: LabGradeSummary[]): LabGradeSummary {
  if (grades.length === 0) {
    return { runStatus: "provider_error", passed: false, testsTotal: 0, testsPassed: 0, outcomes: [], execMs: null, failureSummary: "لا نتائج تنفيذ." };
  }
  const outcomes = grades.flatMap((g) => g.outcomes);
  const testsPassed = outcomes.filter((o) => o.passed).length;
  const firstBad = grades.find((g) => g.runStatus !== "ok");
  return {
    runStatus: firstBad ? firstBad.runStatus : "ok",
    passed: outcomes.length > 0 && testsPassed === outcomes.length,
    testsTotal: outcomes.length,
    testsPassed,
    outcomes,
    execMs: grades.reduce<number | null>((acc, g) => (g.execMs == null ? acc : (acc ?? 0) + g.execMs), null),
    failureSummary: firstBad ? firstBad.failureSummary : null,
  };
}

/* -------------------------------------------------------------------------- */
/* الملخص الآمن للعميل — لا test cases، لا قيم متوقعة، لا تفاصيل مخفية          */
/* -------------------------------------------------------------------------- */

export interface ClientRunSummary {
  runStatus: LabRunStatus;
  passed: boolean;
  testsTotal: number;
  testsPassed: number;
  /** pass/fail فقط — حتى للاختبارات الظاهرة لا تُرسل القيم المتوقعة. */
  outcomes: LabTestOutcome[];
  execMs: number | null;
  failureSummary: string | null;
  /** كود خروج العملية (null لو مش متاح/انتهى timeout). */
  exitCode: number | null;
  /** مخرجات التشغيل مقصوصة — نص خام غير موثوق من المزود. */
  stdout: string;
  stderr: string;
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, max) + "\n… (تم قطع المخرجات)";
}

/**
 * الملخص الذي يغادر السيرفر إلى العميل — **المخرج الوحيد المسموح** من مسار
 * التشغيل. لا يحتوي ولا بحرف على expectedStdout/stdin أو أي حقل من test cases.
 */
export function buildClientRunSummary(grade: LabGradeSummary, result: LabExecutionResult): ClientRunSummary {
  return {
    runStatus: grade.runStatus,
    passed: grade.passed,
    testsTotal: grade.testsTotal,
    testsPassed: grade.testsPassed,
    outcomes: grade.outcomes.map((o) => ({ name: o.name, hidden: o.hidden, passed: o.passed })),
    execMs: grade.execMs,
    failureSummary: grade.failureSummary,
    exitCode: result.exitCode ?? null,
    stdout: truncate(result.stdout ?? "", LAB_LIMITS.maxStdoutChars),
    stderr: truncate(result.stderr ?? "", LAB_LIMITS.maxStderrChars),
  };
}

/* -------------------------------------------------------------------------- */
/* Zone 2 — نص نتيجة التشغيل ككتلة غير موثوقة (نمط Phase 4.1)                   */
/* -------------------------------------------------------------------------- */

/**
 * محتوى كتلة بيانات غير موثوقة لنتيجة التشغيل — **يُمرر دائمًا عبر
 * untrustedEnvelope** في prompt-architecture (dataBlocks/lateDataBlocks).
 * هذه الدالة تصيغ المحتوى فقط؛ الغلاف نفسه من lib/ai/prompt-architecture —
 * ممنوع حقن النص الخام في Zone 1 أو بعد نهاية Zone 2.
 */
export function runResultToUntrustedBlock(summary: ClientRunSummary): string {
  const lines: string[] = [
    `الحالة: ${summary.runStatus} — اختبارات ناجحة: ${summary.testsPassed}/${summary.testsTotal}`,
  ];
  if (summary.failureSummary) lines.push(`ملاحظة النظام: ${summary.failureSummary}`);
  if (summary.stderr.trim()) lines.push(`رسالة الخطأ (من بيئة التنفيذ — بيانات خام):\n${summary.stderr}`);
  else if (summary.stdout.trim()) lines.push(`مخرجات التشغيل (بيانات خام):\n${summary.stdout}`);
  return lines.join("\n");
}
