import { NextResponse } from "next/server";
import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { todayISO } from "@/lib/exam-plans";
import { validateWeeklyPlanDraft } from "@/lib/agent/weekly-plan-draft";

/**
 * اعتماد مسودة الخطة الأسبوعية من شات Magic.
 * لا نداء AI هنا ولا خصم كريدت مزدوج: التوليد اتحاسب عليه في unified-ai.
 * الحفظ بيتم في ai_study_plans الموجود، والطالب هو اللي اعتمد المسودة.
 */
export async function POST(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("success");
    if (authError) return authError;

    const limited = await checkRateLimit(`agent-weekly-plan:${user.id}`, 10, 60_000, "success");
    if (limited) return limited;

    const body = await req.json().catch(() => null);
    const validation = validateWeeklyPlanDraft(body);
    if (!validation.draft) {
      return NextResponse.json({ success: false, error: validation.error }, { status: 400 });
    }
    const draft = validation.draft;
    const today = todayISO();
    if (draft.startDate < today) {
      return NextResponse.json(
        { success: false, error: "تاريخ بداية الخطة مش ممكن يكون في الماضي." },
        { status: 400 },
      );
    }

    // Idempotency best-effort من غير migration: نفس العنوان ونفس تاريخ البداية
    // يرجّع الخطة الموجودة بدال ما يخلق نسخة مكررة عند إعادة الضغط.
    const existing = await supabase
      .from("ai_study_plans")
      .select("id, title, plan_data")
      .eq("user_id", user.id)
      .eq("plan_type", "weekly")
      .eq("title", draft.title)
      .limit(20);
    if (!existing.error) {
      const duplicate = (existing.data ?? []).find((row: { id: string; plan_data: unknown }) => {
        const planData = row.plan_data as { meta?: { startDate?: unknown } } | null;
        return planData?.meta?.startDate === draft.startDate;
      });
      if (duplicate) {
        return NextResponse.json({
          success: true,
          planId: duplicate.id,
          duplicated: true,
          href: "/dashboard/planner#weekly-study-plan",
        });
      }
    }

    const planData = {
      overview:
        draft.overview ||
        `خطة مذاكرة أسبوعية تبدأ ${draft.startDate}، بوقت متاح ${draft.dailyMinutes} دقيقة يوميًا.`,
      daily_schedule: draft.days.map((day) => ({
        day: day.date,
        focus: day.focus,
        tasks: day.tasks.map((task) => ({
          ...(draft.subject ? { subject: draft.subject } : {}),
          topic: task.topic,
          duration_minutes: task.durationMinutes,
          ...(task.startTime ? { start_time: task.startTime } : {}),
          ...(task.priority ? { priority: task.priority } : {}),
        })),
      })),
      tips: draft.tips,
      meta: { source: "magic-chat", startDate: draft.startDate },
    };

    const { data, error } = await supabase
      .from("ai_study_plans")
      .insert({
        user_id: user.id,
        title: draft.title,
        plan_type: "weekly",
        subject: draft.subject ?? null,
        exam_date: null,
        daily_minutes: draft.dailyMinutes,
        level: null,
        notes: null,
        plan_data: planData,
      })
      .select("id")
      .single();

    if (error || !data) {
      console.error("agent-weekly-plan:", error);
      return NextResponse.json(
        { success: false, error: "تعذّر حفظ الخطة في حسابك. حاول مرة تانية." },
        { status: 500 },
      );
    }

    return NextResponse.json({
      success: true,
      planId: data.id,
      duplicated: false,
      href: "/dashboard/planner#weekly-study-plan",
    });
  } catch (error) {
    console.error("agent-weekly-plan:", error);
    return NextResponse.json({ success: false, error: "حصل خطأ غير متوقع أثناء حفظ الخطة." }, { status: 500 });
  }
}
