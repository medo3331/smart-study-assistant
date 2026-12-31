// app/api/lab/playground/route.ts
//
// المختبر الحر — تشغيل كود يكتبه الطالب بنفسه (بلا تمرين أو test cases):
//   POST { language, code, stdin? } → { result: ClientRunSummary, language }
//
// القواعد:
//   - لا تنفيذ على سيرفر التطبيق — نفس مزوّد التنفيذ المعزول (Paiza/Piston/Mock).
//   - للمسجّلين فقط (requireUser) + حد اندفاع مشترك مع تمارين المختبر
//     (نفس مفتاح `lab-run:${user.id}`) + حد يومي 20 مجاني / 100 مدفوع.
//   - مجاني بالكامل (صفر كريدت): المختبر الحر مكان للتجربة والاختبار الذاتي.
//   - الكود ≤ 20KB والمدخلات ≤ 16KB؛ المخرجات مقصوصة عبر buildClientRunSummary.
//   - الصفر تسجيل لكود الطالب أو مخرجاته.

import { NextResponse } from "next/server";
import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { isPremiumUser } from "@/lib/ai/rate-limit";
import {
  codeByteLength,
  executeLabCode,
  getExecutionProvider,
  isCodeWithinLimits,
} from "@/lib/lab/execution-provider";
import { isValidLanguage } from "@/lib/lab/exercises";
import { buildClientRunSummary, gradePlaygroundRun } from "@/lib/lab/grade";
import {
  LAB_BURST_WINDOW_MS,
  LAB_ERRORS,
  LAB_LIMITS,
  LAB_RUN_BURST_LIMIT,
  LAB_RUN_DAILY_LIMIT_FREE,
  LAB_RUN_DAILY_LIMIT_PREMIUM,
} from "@/lib/lab/limits";

/** مهلة الدالة — تشغيل اختبار واحد عبر مزوّد خارجي. */
export const maxDuration = 60;

type PlaygroundBody = {
  language?: unknown;
  code?: unknown;
  stdin?: unknown;
};

function errorJson(message: string, code: string, status: number) {
  return NextResponse.json({ error: { message, code } }, { status });
}

export async function POST(req: Request) {
  // 1) للمسجّلين فقط.
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  // 2) حد الاندفاع (مشترك مع تمارين المختبر — منع تجاوز الحد بتبديل المسار).
  const limited = await checkRateLimit(
    `lab-run:${user.id}`,
    LAB_RUN_BURST_LIMIT,
    LAB_BURST_WINDOW_MS,
    "message",
  );
  if (limited) return limited;

  // 3) المدخلات.
  const body = (await req.json().catch(() => null)) as PlaygroundBody | null;
  const language = typeof body?.language === "string" ? body.language.trim() : "";
  const code = typeof body?.code === "string" ? body.code : "";
  const stdin = typeof body?.stdin === "string" ? body.stdin : "";

  if (!isValidLanguage(language)) {
    return errorJson("اللغة غير مدعومة — اختار Python أو JavaScript أو Java أو C++ أو C.", "INVALID_LANGUAGE", 400);
  }
  if (!code.trim()) {
    return errorJson("الكود فاضي — اكتب كودك الأول.", "EMPTY_CODE", 400);
  }
  if (!isCodeWithinLimits(code)) {
    return errorJson(LAB_ERRORS.CODE_TOO_LARGE, "CODE_TOO_LARGE", 413);
  }
  if (codeByteLength(stdin) > LAB_LIMITS.maxStdinBytes) {
    return errorJson(LAB_ERRORS.STDIN_TOO_LARGE, "STDIN_TOO_LARGE", 413);
  }

  // 4) السقف اليومي (20 مجاني / 100 مدفوع) — عدّاد يومي بالـ UTC.
  const premium = await isPremiumUser(supabase, user.id);
  const dailyLimit = premium ? LAB_RUN_DAILY_LIMIT_PREMIUM : LAB_RUN_DAILY_LIMIT_FREE;
  const dayKey = new Date().toISOString().slice(0, 10);
  const dailyLimited = await checkRateLimit(
    `lab-run-daily:${user.id}:${dayKey}`,
    dailyLimit,
    24 * 60 * 60_000,
    "message",
  );
  if (dailyLimited) {
    return errorJson(LAB_ERRORS.DAILY_LIMIT, "LAB_DAILY_LIMIT", 429);
  }

  // 5) مزوّد التنفيذ المعزول.
  const provider = getExecutionProvider();
  if (!provider) {
    return errorJson(LAB_ERRORS.NOT_CONFIGURED, "EXECUTION_NOT_CONFIGURED", 503);
  }

  const startedAt = Date.now();
  let result;
  try {
    result = (await executeLabCode({
      language,
      code,
      stdin,
      timeoutMs: LAB_LIMITS.executionTimeoutMs,
    }, provider)).result;
  } catch {
    return errorJson("فشل نداء بيئة التنفيذ — جرب تاني.", "EXECUTION_PROVIDER_FAILED", 502);
  }
  const execMs = Date.now() - startedAt;

  // أعطال البنية ليست خطأ الطالب.
  if (result.error === "CODE_TOO_LARGE") {
    return errorJson(LAB_ERRORS.CODE_TOO_LARGE, "CODE_TOO_LARGE", 413);
  }
  if (result.error === "EXECUTION_NOT_CONFIGURED") {
    return errorJson(LAB_ERRORS.NOT_CONFIGURED, "EXECUTION_NOT_CONFIGURED", 503);
  }
  if (result.error === "PROVIDER_FAILED") {
    return errorJson("بيئة التنفيذ مش متاحة حاليًا — جرب تاني.", "EXECUTION_PROVIDER_ERROR", 502);
  }

  // 6) الرد الآمن الموحّد.
  const grade = gradePlaygroundRun(result, execMs);
  return NextResponse.json({
    language,
    result: buildClientRunSummary(grade, result),
  });
}
