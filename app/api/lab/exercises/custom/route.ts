// app/api/lab/exercises/custom/route.ts
//
// POST { topic, language, difficulty? } → generated exercise saved to the
// authenticated user's own lab_exercises rows. AI output is validated before
// persistence; test_cases/hints remain server-only.

import { NextResponse } from "next/server";
import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { getCreditCost } from "@/lib/ai/credit-pricing";
import { CURRENT_AI_MODEL } from "@/lib/ai/model-access";
import { resolveUsageRequestContext } from "@/lib/ai/usage-context";
import { runAiTask } from "@/lib/ai/tasks/runner";
import {
  buildCustomExerciseMessages,
  isCustomLabLanguage,
  normalizeCustomTopic,
  parseCustomExercise,
} from "@/lib/lab/custom-exercise";
import {
  buildClientExercise,
  clampDifficulty,
  getLabExerciseSafe,
} from "@/lib/lab/exercises";
import { LAB_BURST_WINDOW_MS } from "@/lib/lab/limits";

export const maxDuration = 60;

const CUSTOM_GENERATE_BURST_LIMIT = 3;

type CustomBody = {
  topic?: unknown;
  language?: unknown;
  difficulty?: unknown;
};

function errorJson(message: string, code: string, status: number) {
  return NextResponse.json({ error: { message, code } }, { status });
}

export async function POST(req: Request) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const body = (await req.json().catch(() => null)) as CustomBody | null;
  const topic = normalizeCustomTopic(body?.topic);
  const language = body?.language;
  const difficulty = clampDifficulty(body?.difficulty) ?? 1;

  if (topic.length < 3) {
    return errorJson("اكتب اسم موضوع واضح (3 أحرف على الأقل).", "INVALID_TOPIC", 400);
  }
  if (!isCustomLabLanguage(language)) {
    return errorJson("اختار لغة مدعومة: Python أو JavaScript أو Java أو C++ أو C.", "INVALID_LANGUAGE", 400);
  }

  const admin = createServiceClient();

  // Idempotent: إذا الموضوع متولد من قبل لنفس المستخدم، ارجعه بدون خصم.
  const { data: existing, error: existingError } = await admin
    .from("lab_exercises")
    .select("id")
    .eq("user_id", user.id)
    .eq("topic_name", topic)
    .eq("language", language)
    .eq("difficulty", difficulty)
    .maybeSingle();
  if (existingError) {
    return errorJson(
      "نظام الموضوعات المخصصة لسه مش مفعّل على قاعدة البيانات.",
      "CUSTOM_EXERCISES_NOT_READY",
      503,
    );
  }
  if (existing?.id) {
    const row = await getLabExerciseSafe(supabase, existing.id);
    if (row) return NextResponse.json({ exercise: buildClientExercise(row), existing: true });
  }

  const limited = await checkRateLimit(
    `lab-custom:${user.id}`,
    CUSTOM_GENERATE_BURST_LIMIT,
    LAB_BURST_WINDOW_MS,
    "message",
  );
  if (limited) return limited;

  const guard = await guardAiAccessAndReserve(supabase, user.id, CURRENT_AI_MODEL, {
    cost: getCreditCost("lab-exercise-generate"),
  });
  if (!guard.ok) return guard.response;

  const usage = resolveUsageRequestContext(req, user.id, { feature: "lab_exercise_generate" });

  try {
    const result = await runAiTask("chat", {
      usage,
      messages: buildCustomExerciseMessages({ topic, language, difficulty }),
      options: { temperature: 0.4, maxTokens: 2_500 },
    });
    const generated = parseCustomExercise(result.content, { topic, language, difficulty });
    if (!generated) {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      return errorJson(
        "الـAI رجّع شكل غير صالح للتمرين — جرب تاني.",
        "INVALID_GENERATED_EXERCISE",
        502,
      );
    }

    const { data: inserted, error: insertError } = await admin
      .from("lab_exercises")
      .insert({
        user_id: user.id,
        domain_id: "programming",
        topic_name: topic,
        difficulty,
        language,
        title: generated.title,
        brief: generated.brief,
        starter_code: generated.starterCode,
        test_cases: generated.testCases,
        hints: generated.hints,
        tests_count: generated.testCases.length,
        hints_count: generated.hints.length,
        source: "llm",
        version: 1,
      })
      .select("id")
      .single();

    if (insertError || !inserted?.id) {
      // سباق مزدوج: لو صف مشابه اتحفظ في نفس اللحظة، ارجعه بدل إرجاع خطأ.
      const { data: duplicate } = await admin
        .from("lab_exercises")
        .select("id")
        .eq("user_id", user.id)
        .eq("topic_name", topic)
        .eq("language", language)
        .eq("difficulty", difficulty)
        .maybeSingle();
      if (duplicate?.id) {
        const row = await getLabExerciseSafe(supabase, duplicate.id);
        if (row) return NextResponse.json({ exercise: buildClientExercise(row), existing: true });
      }
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      console.warn("[lab/custom] insert failed:", insertError?.message ?? "no row");
      return errorJson("تعذّر حفظ التمرين — جرب تاني.", "CUSTOM_EXERCISE_SAVE_FAILED", 500);
    }

    return NextResponse.json({
      exercise: {
        id: inserted.id,
        domainId: "programming",
        topic,
        difficulty,
        language,
        title: generated.title,
        brief: generated.brief,
        starterCode: generated.starterCode,
        testsCount: generated.testCases.length,
        hintsCount: generated.hints.length,
        source: "llm",
        version: 1,
      },
      existing: false,
    });
  } catch (error) {
    await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
    console.warn("[lab/custom] generation failed:", (error as Error).message);
    return errorJson("خدمة توليد التمارين غير متاحة دلوقتي — جرب بعد قليل.", "CUSTOM_EXERCISE_GENERATION_FAILED", 502);
  }
}
