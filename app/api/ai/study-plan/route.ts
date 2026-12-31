/**
 * /api/ai/study-plan — توليد خطط المذاكرة في استوديو ماجيكلي
 *
 *   POST { planType, subject, examDate?, dailyMinutes?, level?, notes? }
 *     → توليد خطة منظمة (JSON) عبر راوتر الـ AI + حفظها في ai_study_plans
 *   GET  → سجل خطط المستخدم (الأحدث أولًا)
 *   DELETE ?id=… → حذف خطة
 *
 * شكل plan_data متطابق مع schema الخطة في /api/ai/file/generate
 * (study_plan) عشان التصدير يمرّر نفس البيانات لـ generateFile زي ما هي.
 */
import { NextResponse } from "next/server";
import { aiRouter } from "@/lib/ai/router";
import { AiProviderError } from "@/lib/ai/types";
import { extractJson } from "@/lib/ai/structured";
import { recordAiOperation } from "@/lib/ai/operations";
import { checkRateLimit, clampText, requireUser } from "@/lib/api-guard";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { routeCandidates } from "@/lib/ai/routing";
import { filterAccessibleModels } from "@/lib/ai/model-access";
import { isSensitiveMemoryValue } from "@/lib/magic/memory";

const PLAN_TYPES = ["weekly", "exam_review", "mastery"] as const;
type PlanType = (typeof PLAN_TYPES)[number];

const PLAN_TYPE_AR: Record<PlanType, string> = {
  weekly: "خطة مذاكرة أسبوعية",
  exam_review: "خطة مراجعة قبل امتحان",
  mastery: "خطة إتقان مادة",
};

const PLAN_SCHEMA = `{
  "overview": "وصف مختصر لاستراتيجية الخطة في سطر أو سطرين",
  "daily_schedule": [{ "day": "اسم اليوم أو تاريخه", "focus": "محور اليوم", "tasks": [{ "subject": "المادة", "topic": "الموضوع المحدد", "duration_minutes": 45, "priority": "عالية|متوسطة|منخفضة" }] }],
  "tips": ["نصيحة عملية واحدة لكل عنصر"]
}`;

function planTitle(planType: PlanType, subject: string): string {
  return `${PLAN_TYPE_AR[planType]}${subject ? ` — ${subject}` : ""}`.slice(0, 120);
}

/**
 * سياق ماجيك المرشد — الذاكرة الدائمة للطالب (هدفه، نقاط ضعفه، جدوله،
 * أسلوبه المفضل) بتتقرا من ai_memories وبتتنسّق الخطة على مقاسه.
 * قراءة فقط وغير حاجزة: لو فشلت الخطة تتعمل عادي من غير سياق.
 */
const MENTOR_MEMORY_KINDS = ["goal", "weak_topic", "strength", "schedule", "preferred_style"] as const;

async function mentorContext(supabase: import("@supabase/supabase-js").SupabaseClient, userId: string): Promise<string> {
  try {
    const { data } = await supabase
      .from("ai_memories")
      .select("kind, value")
      .eq("user_id", userId)
      .in("kind", MENTOR_MEMORY_KINDS as unknown as string[])
      .order("updated_at", { ascending: false })
      .limit(12);
    if (!data || data.length === 0) return "";
    const kindAr: Record<string, string> = {
      goal: "هدفه التعليمي",
      weak_topic: "موضوع ضعيف عنده",
      strength: "نقطة قوة عنده",
      schedule: "جدوله اللي قاله",
      preferred_style: "أسلوبه المفضل في الشرح",
    };
    const lines = data
      .filter((m) => !isSensitiveMemoryValue(m.value))
      .map((m) => `- ${kindAr[m.kind] ?? m.kind}: ${String(m.value).slice(0, 200)}`);
    return [
      "سياق ماجيك المرشد (من ذاكرته الدائمة مع الطالب — وازن الخطة عليه واربط المهام بيها لما يناسب):",
      ...lines,
    ].join("\n");
  } catch {
    return "";
  }
}

export async function POST(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const limited = await checkRateLimit(`study-plan:${user.id}`, 6, 60_000, "message");
    if (limited) return limited;

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const planType = PLAN_TYPES.includes(body?.planType as PlanType)
      ? (body?.planType as PlanType)
      : null;
    const subject = clampText(body?.subject, 120).trim();
    const examDate = typeof body?.examDate === "string" ? body.examDate.slice(0, 10) : "";
    const dailyMinutes = Number(body?.dailyMinutes);
    const level = clampText(body?.level, 40).trim();
    const notes = clampText(body?.notes, 2000).trim();

    if (!planType || subject.length < 2) {
      return NextResponse.json(
        { error: { message: "اختَر نوع الخطة واكتب المادة (حرفين على الأقل)." } },
        { status: 400 }
      );
    }
    if (planType === "exam_review" && !/^\d{4}-\d{2}-\d{2}$/.test(examDate)) {
      return NextResponse.json(
        { error: { message: "خطة المراجعة محتاجة تاريخ امتحان صحيح." } },
        { status: 400 }
      );
    }

    const candidates = routeCandidates("study_plan");
    const hasEnt = async (k: string, v: string) => {
      const { data } = await supabase.rpc("has_entitlement", { p_user_id: user.id, p_kind: k, p_value: v });
      return Boolean(data);
    };
    const accessible = await filterAccessibleModels(candidates, hasEnt);
    if (accessible.length === 0 && candidates.length > 0) {
      return NextResponse.json(
        { error: { message: "هذه المهمة تتطلب صلاحية. اشترِها من المتجر.", code: "MODEL_ACCESS_REQUIRED" } },
        { status: 403 }
      );
    }
    let guard: Awaited<ReturnType<typeof guardAiAccessAndReserve>> | { ok: true; refId: string } =
      await guardAiAccessAndReserve(supabase, user.id, accessible[0]?.model ?? "openai/gpt-oss-120b");
    if (!guard.ok) {
      const isInsufficient = guard.response?.status === 402;
      if (isInsufficient) {
        const { count: existingPlans } = await supabase
          .from("study_plans")
          .select("id", { count: "exact", head: true })
          .eq("user_id", user.id);
        if ((existingPlans ?? 0) === 0) {
          guard = { ok: true, refId: "" };
        } else {
          return guard.response;
        }
      } else {
        return guard.response;
      }
    }

    let planData: Record<string, unknown>;
    try {
      const magic = await mentorContext(supabase, user.id);
      const daysHint =
        planType === "exam_review"
          ? "عدد الأيام = الأيام المتبقية حتى تاريخ الامتحان (بحد أقصى 14 يومًا)، ورتّب الأولوية للأقرب للامتحان."
          : planType === "mastery"
            ? "7-10 أيام بتدرّج من الأساسيات للمواضيع المتقدمة."
            : "7 أيام (أسبوع كامل).";
      const userPrompt = [
        `أنشئ ${PLAN_TYPE_AR[planType]} واضحة وقابلة للتنفيذ.`,
        `المادة: ${subject}`,
        planType === "exam_review" ? `تاريخ الامتحان: ${examDate}` : "",
        dailyMinutes > 0 ? `الوقت المتاح للمذاكرة: ${dailyMinutes} دقيقة يوميًا — مجموع مدد مهام اليوم لا يتجاوزه.` : "",
        level ? `مستوى الطالب في المادة: ${level} — وازن توزيع المواضيع عليه.` : "",
        notes ? `مواضيع ضعيفة أو ملاحظات من الطالب: ${notes}` : "",
        magic || "",
        daysHint,
        "اللغة: العربية. لا تخترع حقائق غير مؤكدة؛ المواضيع العامة للمادة كافية.",
        "الشكل المطلوب (JSON فقط بدون أي نص خارج الـ JSON وبدون code blocks):",
        PLAN_SCHEMA,
      ]
        .filter(Boolean)
        .join("\n");

      const completion = await aiRouter.completeChat("study_plan", {
        messages: [
          {
            role: "system",
            content:
              "أنت مخطط مذاكرة تعليمي خبير. أرجع JSON صالح فقط بدون أي نص خارج الـ JSON وبدون code blocks. التزم بالشكل المطلوب حرفيًا.",
          },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.4,
      });

      await recordAiOperation(supabase, {
        userId: user.id,
        provider: completion.provider,
        model: completion.model,
        taskType: "study_plan",
        status: "completed",
        usage: completion.usage,
        contentLength: completion.content.length,
      });

      const parsed = extractJson(completion.content) as Record<string, unknown> | null;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !parsed.daily_schedule) {
        throw new Error("الموديل أرجع بيانات غير صالحة — جرّب مرة تانية.");
      }
      planData = parsed as Record<string, unknown>;
    } catch (e) {
      await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
      throw e;
    }

    const title = planTitle(planType, subject);
    const { data: inserted, error: insertError } = await supabase
      .from("ai_study_plans")
      .insert({
        user_id: user.id,
        title,
        plan_type: planType,
        subject,
        exam_date: planType === "exam_review" ? examDate : null,
        daily_minutes: Number.isFinite(dailyMinutes) && dailyMinutes > 0 ? Math.round(dailyMinutes) : null,
        level: level || null,
        notes: notes || null,
        plan_data: planData,
      })
      .select("id, title, plan_type, subject, exam_date, daily_minutes, level, plan_data, created_at")
      .single();

    if (insertError) {
      return NextResponse.json(
        { error: { message: "الخطة اتعملت بس تعذّر حفظها — جرّب تعيد التوليد.", details: insertError.message } },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true, plan: inserted });
  } catch (error) {
    if (error instanceof AiProviderError) {
      return NextResponse.json(
        { error: { message: error.status === 429 ? "مزوّد الـ AI مشغول حاليًا. حاول تاني بعد شوية." : "تعذّر إنشاء الخطة حاليًا." } },
        { status: error.status === 429 ? 429 : 502 }
      );
    }
    console.error("study-plan error:", error);
    return NextResponse.json({ error: { message: "حصل خطأ غير متوقع أثناء إنشاء الخطة." } }, { status: 500 });
  }
}

export async function GET() {
  try {
    const { supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const { data, error } = await supabase
      .from("ai_study_plans")
      .select("id, title, plan_type, subject, exam_date, daily_minutes, level, plan_data, created_at")
      .eq("is_archived", false)
      .order("created_at", { ascending: false })
      .limit(30);

    if (error) {
      return NextResponse.json({ error: { message: "تعذّر جلب سجل الخطط." } }, { status: 500 });
    }
    return NextResponse.json({ ok: true, plans: data ?? [] });
  } catch (error) {
    console.error("study-plan GET error:", error);
    return NextResponse.json({ error: { message: "حصل خطأ غير متوقع." } }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const id = new URL(req.url).searchParams.get("id");
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
      return NextResponse.json({ error: { message: "معرّف الخطة غير صالح." } }, { status: 400 });
    }

    const { error } = await supabase.from("ai_study_plans").delete().eq("id", id).eq("user_id", user.id);
    if (error) {
      return NextResponse.json({ error: { message: "تعذّر حذف الخطة." } }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("study-plan DELETE error:", error);
    return NextResponse.json({ error: { message: "حصل خطأ غير متوقع." } }, { status: 500 });
  }
}
