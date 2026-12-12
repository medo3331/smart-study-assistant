/**
 * /api/lesson/whiteboard — الدرس المرئي على السبورة (Magicly Visual Tutor).
 *
 * المبدأ: **توليد مرة واحدة** — الـ AI بيولّد الدرس كله JSON واحد
 * (فصول → مقاطع → عناصر رسم مع cues)، بيتحفظ في `lesson_content.whiteboard`،
 * والتشغيل والرسم كله محلي في المتصفح (whiteboard timeline + SVG).
 *
 * مصادر الشرح (MVP): نص الشرح المخزَّن للدرس + مادة الدرس المرفوعة
 * (source_material) + التفريغ — اللي هما أصلاً مستخرجين من ملفات الطالب.
 *
 * المحاسبة: كريدت واحد لكل توليد عبر الـ guard الموحد (حجز/استرجاع idempotent)
 * — إعادة التشغيل والقراءة صفر تكلفة.
 */
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireUser, checkRateLimit, clampText } from "@/lib/api-guard";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { getCreditCost } from "@/lib/ai/credit-pricing";
import { routeCandidates } from "@/lib/ai/routing";
import { filterAccessibleModels } from "@/lib/ai/model-access";
import { aiRouter } from "@/lib/ai/router";
import { AiProviderError, type AiChatMessage } from "@/lib/ai/types";
import { recordAiOperation } from "@/lib/ai/operations";
import { resolveUsageRequestContext } from "@/lib/ai/usage-context";
import { extractSegments } from "@/lib/lesson/citations";
import { readSourceMaterial } from "@/lib/lesson/source-material";
import {
  buildWhiteboardMessages,
  parseWhiteboardGeneration,
} from "@/lib/lesson/whiteboard/generate";
import { readWhiteboardLesson, type WhiteboardLesson } from "@/lib/lesson/whiteboard/types";

export const maxDuration = 60;

function badRequest(message: string, code: string) {
  return NextResponse.json({ error: { message, code } }, { status: 400 });
}

async function loadDay(supabase: SupabaseClient, userId: string, dayId: string) {
  const { data } = await supabase
    .from("study_days")
    .select("id, topic, description, config_id")
    .eq("id", dayId)
    .eq("user_id", userId)
    .maybeSingle();
  return data ?? null;
}

async function loadSubject(supabase: SupabaseClient, configId: string): Promise<string> {
  const { data } = await supabase
    .from("study_configs")
    .select("subject")
    .eq("id", configId)
    .maybeSingle();
  return typeof data?.subject === "string" ? data.subject.trim().slice(0, 120) : "";
}

/** أطول نص شرح مخزَّن — أي وضع موجود بيكفي (الشرح المرئي مش مربوط بوضع معين). */
function storedExplanationText(explanation: unknown): string {
  if (!explanation || typeof explanation !== "object" || Array.isArray(explanation)) return "";
  const longest = Object.values(explanation as Record<string, unknown>)
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .sort((a, b) => b.length - a.length)[0];
  return longest ?? "";
}

/** نص مصدر الدرس: الشرح المخزَّن → مادة الملف المرفوع → التفريغ → الوصف → الموضوع. */
function buildSourceText(row: Record<string, unknown> | null, description: string, topic: string): string {
  const material = readSourceMaterial(row?.source_material);
  const materialText = (material?.units ?? [])
    .map((u) => u.text)
    .filter(Boolean)
    .join("\n\n");
  const transcriptText = extractSegments(row?.transcript)
    .slice(0, 80)
    .map((s) => s.text)
    .join(" ");
  return [
    storedExplanationText(row?.explanation),
    materialText,
    transcriptText,
    description,
    topic,
  ]
    .filter((part) => typeof part === "string" && part.trim())
    .join("\n\n")
    // ⚠️ 6k مش 20k: مولّد السبورة بيطلب maxTokens كبير (JSON الرسم) —
    // ومزوّدات الخطة المجانية عندها حد TPM ضيق (Groq مجاني = 8k tokens/دقيقة
    // للـ gpt-oss-20b). مصدر أقصر = طلب أخف بينجح بدل 429 دايمًا.
    .slice(0, 6_000);
}

export async function GET(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const limited = await checkRateLimit(`lesson-whiteboard:read:${user.id}`, 60, 60_000, "message");
    if (limited) return limited;

    const url = new URL(req.url);
    const dayId = clampText(url.searchParams.get("dayId") ?? "", 64).trim();
    if (!dayId) return badRequest("مفيش معرّف درس.", "BAD_DAY");

    const day = await loadDay(supabase, user.id, dayId);
    if (!day) {
      return NextResponse.json({ error: { message: "الدرس غير موجود.", code: "NOT_FOUND" } }, { status: 404 });
    }

    const { data: row } = await supabase
      .from("lesson_content")
      .select("whiteboard")
      .eq("user_id", user.id)
      .eq("day_id", dayId)
      .maybeSingle();

    return NextResponse.json({ ok: true, whiteboard: readWhiteboardLesson(row?.whiteboard) ?? null });
  } catch (error) {
    console.error("lesson-whiteboard GET error:", error);
    return NextResponse.json(
      { error: { message: "حصل خطأ غير متوقع.", code: "INTERNAL_ERROR" } },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const dayId = typeof body?.dayId === "string" ? clampText(body.dayId, 64).trim() : "";
    if (!dayId) return badRequest("مفيش معرّف درس.", "BAD_DAY");
    const force = body?.force === true;

    const limited = await checkRateLimit(`lesson-whiteboard:${user.id}`, 10, 60_000, "message");
    if (limited) return limited;

    const day = await loadDay(supabase, user.id, dayId);
    if (!day) {
      return NextResponse.json({ error: { message: "الدرس غير موجود.", code: "NOT_FOUND" } }, { status: 404 });
    }
    const topic = typeof day.topic === "string" && day.topic.trim() ? day.topic.trim().slice(0, 200) : "الدرس";

    // كاش: درس مرئي محفوظ من غير force ⇒ رجّعه بلا أي تكلفة.
    if (!force) {
      const { data: cached } = await supabase
        .from("lesson_content")
        .select("whiteboard")
        .eq("user_id", user.id)
        .eq("day_id", dayId)
        .maybeSingle();
      const saved = readWhiteboardLesson(cached?.whiteboard);
      if (saved) return NextResponse.json({ ok: true, whiteboard: saved, cached: true });
    }

    // مصدر الشرح لازم يكون موجود — مفيش شرح مرئي من الهوا.
    const { data: row } = await supabase
      .from("lesson_content")
      .select("explanation, transcript, source_material")
      .eq("user_id", user.id)
      .eq("day_id", dayId)
      .maybeSingle();
    const sourceText = buildSourceText(
      (row ?? null) as Record<string, unknown> | null,
      typeof day.description === "string" ? day.description : "",
      topic
    );
    if (sourceText.trim().length < 60) {
      return badRequest(
        "الدرس لسه مالوش محتوى كافي للشرح المرئي — ولّد الشرح النصي الأول أو ارفع مادة للدرس.",
        "NO_SOURCE"
      );
    }

    const subject = await loadSubject(supabase, day.config_id);
    const usage = resolveUsageRequestContext(req, user.id);

    // حجز كريدت واحد — نفس نمط راوتات التوليد (server-generated requestId).
    const candidates = routeCandidates("chat");
    const hasEnt = async (k: string, v: string) => {
      const { data } = await supabase.rpc("has_entitlement", { p_user_id: user.id, p_kind: k, p_value: v });
      return Boolean(data);
    };
    const accessible = await filterAccessibleModels(candidates, hasEnt);
    if (accessible.length === 0 && candidates.length > 0) {
      return NextResponse.json(
        { error: { message: "الميزة دي محتاجة صلاحية. اشترِها من المتجر.", code: "MODEL_ACCESS_REQUIRED" } },
        { status: 403 }
      );
    }
    const guard = await guardAiAccessAndReserve(supabase, user.id, accessible[0]?.model ?? "openai/gpt-oss-120b", {
      cost: getCreditCost("whiteboard"),
    });
    if (!guard.ok) return guard.response;

    try {
      const baseMessages = buildWhiteboardMessages({ topic, subject, sourceText, lang: "ar" });

      const completion = await aiRouter.completeChat("chat", {
        messages: baseMessages,
        temperature: 0.2,
        maxTokens: 6000,
        usage,
      });

      let parsed = parseWhiteboardGeneration(completion.content ?? "");
      let finalCompletion = completion;

      // محاولة تصحيح واحدة — نفس نمط cited retry في lesson-content.
      if (!parsed.ok) {
        console.warn("lesson-whiteboard: رفض التحقق — إعادة محاولة واحدة:", parsed.error);
        const retryMessages: AiChatMessage[] = [
          ...baseMessages,
          { role: "assistant", content: completion.content ?? "" },
          {
            role: "user",
            content:
              "الـ JSON اللي فات فيه مشاكل: " +
              parsed.error +
              " — أعد توليد الـ JSON كاملًا صحيحًا بنفس القواعد، وتأكد إن كل cue موجودة حرفيًا في narration مقطعها.",
          },
        ];
        const retry = await aiRouter.completeChat("chat", {
          messages: retryMessages,
          temperature: 0.2,
          maxTokens: 6000,
          usage,
        });
        const retryParsed = parseWhiteboardGeneration(retry.content ?? "");
        if (retryParsed.ok) {
          parsed = retryParsed;
          finalCompletion = retry;
        }
      }

      if (!parsed.ok) {
        console.error("lesson-whiteboard: فشل التحقق بعد المحاولتين:", parsed.error);
        return NextResponse.json(
          { error: { message: "الشرح المرئي ماتولّدش بشكل صالح — جرّب تاني.", code: "INVALID_AI_OUTPUT" } },
          { status: 502 }
        );
      }

      const lesson: WhiteboardLesson = parsed.lesson;

      void recordAiOperation(supabase, {
        userId: user.id,
        provider: finalCompletion.provider,
        model: finalCompletion.model,
        taskType: "chat",
        status: "completed",
        usage: finalCompletion.usage,
        contentLength: finalCompletion.content?.length ?? 0,
      });

      // حفظ مع الدرس — إعادة التشغيل بعدين بلا أي تكلفة. فشل الحفظ ما يمنعش العرض.
      const now = new Date().toISOString();
      const { error: saveError } = await supabase.from("lesson_content").upsert(
        {
          user_id: user.id,
          day_id: dayId,
          whiteboard: lesson,
          updated_at: now,
        },
        { onConflict: "user_id,day_id" }
      );
      if (saveError) {
        console.warn("lesson-whiteboard: الحفظ فشل (migration ناقصة؟):", saveError.message);
      }

      return NextResponse.json({ ok: true, whiteboard: lesson, cached: false, saved: !saveError });
    } catch (e) {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      throw e;
    }
  } catch (error) {
    if (error instanceof AiProviderError) {
      const isRate = error.status === 429;
      return NextResponse.json(
        {
          error: {
            message: isRate
              ? "الخدمة مشغولة دلوقتي. حاول تاني بعد شوية."
              : "حصل خطأ أثناء توليد الشرح المرئي. حاول تاني.",
            code: isRate ? "PROVIDER_RATE_LIMIT" : "PROVIDER_ERROR",
          },
        },
        { status: isRate ? 429 : 502 }
      );
    }
    console.error("lesson-whiteboard POST error:", error);
    return NextResponse.json(
      { error: { message: "حصل خطأ غير متوقع أثناء توليد الشرح المرئي.", code: "INTERNAL_ERROR" } },
      { status: 500 }
    );
  }
}
