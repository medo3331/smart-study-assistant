// app/api/lab/run/route.ts
//
// Phase 8 — تشغيل كود الطالب معزولًا وتقييمه سيرفر-فقط.
//
// القواعد (تقرير Phase 8 + قرار المستخدم):
//   - لا تنفيذ كود على سيرفر التطبيق — التنفيذ حصرًا عبر ExecutionProvider
//     خارجي (mock للتطوير، أو piston عبر PISTON_API_URL بقرار المستخدم
//     Phase 4؛ غياب الإعداد ⇒ فشل لطيف 503 مع EXECUTION_NOT_CONFIGURED
//     وrefund كامل).
//   - test cases لا تغادر السيرفر أبدًا (نمط lesson_quiz_attempts) — الرد
//     يمر حصرًا عبر buildClientRunSummary.
//   - الكريدت: 1 لكل تشغيل (CREDIT_COSTS["lab-run"]) — reserve قبل التنفيذ،
//     refund عند الفشل البنيوي (مزود غير مضبوط/تمرين مفقود/خطأ غير متوقع).
//     فشل اختبارات الكود نفسه **تشغيل مشروع** — لا refund عنه.
//   - السقوف: اندفاع 8/5 دقائق (LAB_RUN_BURST_LIMIT) + يومي 20 مجاني /
//     100 مدفوع (مرجعية FREE/PREMIUM_DAILY_LIMIT) بعدّ lab_attempts.

import { NextResponse } from "next/server";
import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { getCreditCost } from "@/lib/ai/credit-pricing";
import { CURRENT_AI_MODEL } from "@/lib/ai/model-access";
import { isPremiumUser } from "@/lib/ai/rate-limit";
import {
  executeLabCode,
  getExecutionProvider,
  isCodeWithinLimits,
  type LabExecutionResult,
} from "@/lib/lab/execution-provider";
import {
  buildClientRunSummary,
  gradeRun,
  mergeGrades,
  type LabGradeSummary,
  type LabTestCase,
} from "@/lib/lab/grade";
import {
  dailyRunCount,
  getLabExerciseForRun,
  isValidExerciseId,
  type LabExerciseRow,
} from "@/lib/lab/exercises";
import { buildCodingEvidenceParams } from "@/lib/lab/evidence";
import {
  LAB_BURST_WINDOW_MS,
  LAB_ERRORS,
  LAB_LIMITS,
  LAB_RUN_BURST_LIMIT,
  LAB_RUN_DAILY_LIMIT_FREE,
  LAB_RUN_DAILY_LIMIT_PREMIUM,
} from "@/lib/lab/limits";

/** مهلة الدالة — كل اختبار نداء خارجي منفصل (تشغيل بالتوازي محدود). */
export const maxDuration = 60;

/** أقصى عدد اختبارات بتشتغل بالتوازي — يقلل زمن التشغيل من غير ضرب المزود. */
const LAB_RUN_CONCURRENCY = 4;

type RunBody = {
  exerciseId?: unknown;
  code?: unknown;
};

function errorJson(message: string, code: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: { message, code, ...(extra ?? {}) } }, { status });
}

export async function POST(req: Request) {
  // 1) المختبر للمسجّلين فقط (الزائر يرى الخطأ اللطيف في الـ artifact).
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  // 2) حد الاندفاع قبل أي حساب — نمط checkRateLimit المركزي.
  const limited = await checkRateLimit(`lab-run:${user.id}`, LAB_RUN_BURST_LIMIT, LAB_BURST_WINDOW_MS, "message");
  if (limited) return limited;

  // 3) المدخلات.
  const body = (await req.json().catch(() => null)) as RunBody | null;
  const exerciseId = typeof body?.exerciseId === "string" ? body.exerciseId : "";
  const code = typeof body?.code === "string" ? body.code : "";

  if (!isValidExerciseId(exerciseId)) {
    return errorJson("معرّف التمرين غير صالح.", "INVALID_EXERCISE_ID", 400);
  }
  if (!code.trim()) {
    return errorJson("الكود فاضي — اكتب حلّك الأول.", "EMPTY_CODE", 400);
  }
  if (!isCodeWithinLimits(code)) {
    return errorJson(LAB_ERRORS.CODE_TOO_LARGE, "CODE_TOO_LARGE", 413);
  }

  // 4) السقف اليومي (مرجعية FREE/PREMIUM_DAILY_LIMIT) — قبل reserve.
  const premium = await isPremiumUser(supabase, user.id);
  const dailyLimit = premium ? LAB_RUN_DAILY_LIMIT_PREMIUM : LAB_RUN_DAILY_LIMIT_FREE;
  const usedToday = await dailyRunCount(supabase, user.id);
  if (usedToday >= dailyLimit) {
    return errorJson(LAB_ERRORS.DAILY_LIMIT, "LAB_DAILY_LIMIT", 429, { limit: dailyLimit });
  }

  // 5) reserve كريدت واحد (سعر السيرفر هو المصدر الوحيد — client لا يرسل cost).
  const guard = await guardAiAccessAndReserve(supabase, user.id, CURRENT_AI_MODEL, {
    cost: getCreditCost("lab-run"),
  });
  if (!guard.ok) return guard.response;

  try {
    // 6) التمرين كاملًا (test_cases سيرفر-فقط) — **service role حصرًا**: بعد
    //    المنح العمودي (Phase 4 M1) عميل المستخدم لا يقرأ test_cases/hints.
    const exercise = await getLabExerciseForRun(createServiceClient(), exerciseId);
    if (!exercise) {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      return errorJson(LAB_ERRORS.NOT_FOUND, "EXERCISE_NOT_FOUND", 404);
    }
    // التمارين المولّدة لحسابات أخرى ممنوعة حتى لو عرف الطالب معرّفها.
    if (exercise.user_id && exercise.user_id !== user.id) {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      return errorJson(LAB_ERRORS.NOT_FOUND, "EXERCISE_NOT_FOUND", 404);
    }

    // 6b) تمرين بلا اختبارات ⇒ خطأ تحقق آمن مع refund — وليس 502 مزيف.
    const cases: LabTestCase[] = (exercise.test_cases ?? []).slice(0, LAB_LIMITS.maxTestsPerExercise);
    if (cases.length === 0) {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      return errorJson("التمرين بلا اختبارات محفوظة — تواصل مع الدعم.", "EXERCISE_HAS_NO_TESTS", 422);
    }

    // 7) مزود التنفيذ — mock أو piston (PISTON_API_URL) حسب env؛ غيابه ⇒ refund + 503 لطيف.
    const provider = getExecutionProvider();
    if (!provider) {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      return errorJson(LAB_ERRORS.NOT_CONFIGURED, "EXECUTION_NOT_CONFIGURED", 503);
    }
    const execProvider = provider;

    // 8) تنفيذ لكل اختبار (stdin خاص بكل واحد) بالتوازي المحدود + تقييم نقي.
    //    (cases مُتحقَّق منه في 6b — كل اختبار = تنفيذ مستقل، والترتيب محفوظ.)
    const language = exercise.language || "python";
    const results: LabExecutionResult[] = new Array(cases.length);
    const execStartedAt = Date.now();
    let nextIndex = 0;
    let providerThrew = false;

    async function runWorker(): Promise<void> {
      while (!providerThrew) {
        const i = nextIndex++;
        if (i >= cases.length) return;
        try {
          results[i] = (await executeLabCode({
            language,
            code,
            stdin: cases[i].stdin,
            timeoutMs: LAB_LIMITS.executionTimeoutMs,
          }, execProvider)).result;
        } catch {
          providerThrew = true;
          return;
        }
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(LAB_RUN_CONCURRENCY, cases.length) }, () => runWorker()),
    );
    if (providerThrew) {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      return errorJson(LAB_ERRORS.NOT_CONFIGURED, "EXECUTION_PROVIDER_FAILED", 502);
    }
    const execMsTotal = Date.now() - execStartedAt;
    const grades: LabGradeSummary[] = cases.map((tc, i) => gradeRun([tc], results[i], null));

    const merged = mergeGrades(grades);
    merged.execMs = execMsTotal;

    // فشل بنية (مزود/حجم/مهلة بنية) ⇒ لا يُحاسب الطالب على عطل خارجي.
    if (merged.runStatus === "provider_error") {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      return errorJson(merged.failureSummary || LAB_ERRORS.NOT_CONFIGURED, "EXECUTION_PROVIDER_ERROR", 502);
    }

    // 9) أدلة الإتقان — صف واحد لكل تشغيل (يغذي Phase 9 لاحقًا).
    // الكتابة عبر service role حصرًا: سياسات الكتابة للعملاء مرفوضة على
    // lab_attempts (منع تزوير الأدلة عبر REST — مراجعة تكامل الجولة الثانية).
    const lastResult = results[results.length - 1];
    const failureResult =
      results.find((_, i) => merged.outcomes[i] && !merged.outcomes[i].passed) ?? lastResult;

    const { data: attemptRow, error: insertError } = await createServiceClient()
      .from("lab_attempts")
      .insert({
        user_id: user.id,
        exercise_id: exercise.id,
        code,
        run_status: merged.runStatus,
        tests_total: merged.testsTotal,
        tests_passed: merged.testsPassed,
        passed: merged.passed,
        hints_used: 0,
        exec_ms: merged.execMs ?? null,
      })
      .select("id")
      .single();

    if (insertError || !attemptRow) {
      // فشل كتابة الدليل ⇒ فشل بنية ⇒ refund (الطالب لا يدفع عن عطلنا).
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      return errorJson("تعذّر تسجيل المحاولة — جرب تاني.", "ATTEMPT_WRITE_FAILED", 500);
    }

    // 9b) دليل إتقان coding_exercise (best-effort): source_id = معرّف المحاولة
    // (idempotent عبر unique(user_id, evidence_type, source_id, topic_name)) ثم
    // refresh_user_skill_mastery — الكاتب الموحد الوحيد لـ user_weaknesses.
    // user.id من الجلسة المصادقة فقط، وفشل الأدلة لا يفسد result المحفوظ
    // (نفس نمط exam-sessions answers).
    try {
      const evidence = buildCodingEvidenceParams({
        userId: user.id,
        attemptId: attemptRow.id,
        topicName: exercise.topic_name,
        difficulty: exercise.difficulty,
        testsTotal: merged.testsTotal,
        testsPassed: merged.testsPassed,
      });
      if (evidence) {
        const admin = createServiceClient();
        const { error: evidenceError } = await admin.rpc("record_skill_evidence", evidence);
        if (evidenceError) {
          console.warn("[lab/run] evidence skipped:", evidenceError.message);
        } else {
          const { error: refreshError } = await admin.rpc("refresh_user_skill_mastery", {
            p_user: user.id,
          });
          if (refreshError) {
            console.warn("[lab/run] mastery refresh skipped:", refreshError.message);
          }
        }
      }
    } catch (e) {
      console.warn("[lab/run] evidence wiring failed:", (e as Error).message);
    }

    // 10) الرد الآمن — buildClientRunSummary هو المخرج الوحيد المسموح:
    //     بلا expectedStdout، بلا stdin، بلا test cases، وبلا أي تفاصيل مخفية.
    return NextResponse.json({
      attemptId: attemptRow.id,
      result: buildClientRunSummary(merged, failureResult),
    });
  } catch (e) {
    await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
    console.warn("[lab/run] unexpected failure:", (e as Error).message);
    return errorJson("حصل خطأ غير متوقع في المختبر — جرب تاني.", "LAB_RUN_FAILED", 500);
  }
}

/** للتحقق النوعي: النوع يمنع تمرير LabExerciseRow كامل في أي رد (سطر توثيق حي). */
export type _ServerOnlyExerciseRow = LabExerciseRow;
