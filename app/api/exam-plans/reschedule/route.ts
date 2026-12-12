/* ======================================================================
   POST /api/exam-plans/reschedule — التكييف عند التأخر ⚡
   ----------------------------------------------------------------------
   الطالب اتأخر على خطته (أيام فاتت وما اتعملتش) ⇒ بنعيد توزيع الأيام
   المتأخرة من النهاردة — deterministic عبر rescheduleOverdueDays:
     • الأيام المنجزة والquiz مايتحركوش، والامتحان تاريخه ثابت.
     • مفيش مساحة ⇒ 409 مع رسالة صادقة (ممنوع نكدس على يوم الامتحان).
   الملكية: الخطة بتتقري بفلتر user_id (تحت RLS) — الوكيل/العميل ما
   بيبعتش غير planId.
   ====================================================================== */

import { NextResponse } from "next/server";

import { checkRateLimit, requireUser } from "@/lib/api-guard";
import {
  applyReschedule,
  fetchAllExamPlans,
  todayISO,
  type ExamPlan,
} from "@/lib/exam-plans";
import {
  lectureEvidenceFromAiSessions,
  lectureEvidenceFromQuizzes,
  lectureMastery,
  type LectureEvidence,
} from "@/lib/final-survival";
import { adaptiveReschedule } from "@/lib/exam-plan-replanner";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 🧠 إتقان محاضرات الخطة من مصدرين حقيقيين — قراءة فشلها مش بيفشل
 * التوزيع: بيرجع [] والسلوك يرجع للتوزيع الأصلي بنفس الترتيب.
 */
async function buildLectureMastery(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  userId: string,
  plan: ExamPlan
) {
  const planLectures = [
    ...new Set(plan.days.flatMap((d) => d.lectureIds)),
  ];
  if (planLectures.length === 0) return { mastery: [], titles: new Map<string, string>() };

  const dayLectureMap = new Map(
    plan.days.filter((d) => d.lectureIds.length > 0).map((d) => [d.id, d.lectureIds])
  );

  // محاضرات مفيش إثبات عليها خالص — بنجيب عناوينها للسبب المقروء برضه.
  const evidence: LectureEvidence[] = [];

  const [quizRes, aiRes, titlesRes] = await Promise.all([
    supabase
      .from("lesson_quiz_attempts")
      .select("day_id, score, total")
      .eq("user_id", userId)
      .eq("status", "completed")
      .order("completed_at", { ascending: false })
      .limit(200),
    supabase
      .from("ai_diagnostic_sessions")
      .select("source_lecture_ids, score_percentage")
      .eq("user_id", userId)
      .eq("status", "completed")
      .eq("mode", "diagnostic")
      .order("completed_at", { ascending: false })
      .limit(100),
    supabase.from("lectures").select("id, title").in("id", planLectures),
  ]);

  const quizRows = ((quizRes.data ?? []) as Array<{
    day_id: string | null;
    score: number | null;
    total: number | null;
  }>).map((r) => ({ dayId: r.day_id, score: r.score ?? 0, total: r.total ?? 0 }));
  evidence.push(...lectureEvidenceFromQuizzes(quizRows, dayLectureMap));

  // جلسات التشخيص للمادة نفسها بس — جلسات مادة تانية مالهاش وزن هنا.
  const aiRows = ((aiRes.data ?? []) as Array<{
    source_lecture_ids: unknown;
    score_percentage: number | null;
  }>)
    .map((r) => ({
      lectureIds: Array.isArray(r.source_lecture_ids)
        ? r.source_lecture_ids.filter((x): x is string => typeof x === "string")
        : [],
      scorePct:
        typeof r.score_percentage === "number" && Number.isFinite(r.score_percentage)
          ? Math.round(r.score_percentage)
          : null,
    }))
    .filter((r) => r.lectureIds.length > 0);
  evidence.push(...lectureEvidenceFromAiSessions(aiRows));

  const titles = new Map(
    ((titlesRes.data ?? []) as Array<{ id: string; title: string }>).map((l) => [l.id, l.title])
  );

  return {
    mastery: lectureMastery(evidence, planLectures),
    titles,
  };
}

export async function POST(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const limited = await checkRateLimit("plan-reschedule:" + user.id, 10, 60_000, "message");
    if (limited) return limited;

    const body = (await req.json().catch(() => null)) as { planId?: unknown } | null;
    const planId = typeof body?.planId === "string" ? body.planId : "";
    if (!UUID_RE.test(planId)) {
      return NextResponse.json({ error: { message: "معرّف الخطة غير صالح." } }, { status: 400 });
    }

    // خطط المستخدم فقط (fetchAllExamPlans بفلتر user_id تحت RLS) —
    // معرّف غريب ⇒ 404 بدل الكتابة في خطة حد تاني.
    const plans = await fetchAllExamPlans(supabase, user.id);
    if (plans.error) {
      return NextResponse.json({ error: { message: plans.error.message } }, { status: 500 });
    }
    const plan: ExamPlan | undefined = plans.data.find((p) => p.id === planId);
    if (!plan) {
      return NextResponse.json({ error: { message: "الخطة غير موجودة." } }, { status: 404 });
    }

    const today = todayISO();
    // 🧠 التوزيع التكيفي: فشل قراءة الإتقان مش بيفشل التوزيع — mastery
    // فاضية ⇒ نفس سلوك التوزيع الأصلي بالدرجات (بلا ترتيب حسب النتايج).
    const { mastery, titles } = await buildLectureMastery(supabase, user.id, plan);
    const result = adaptiveReschedule(plan.days, plan.examDate, today, mastery, titles);
    if (!result.changed) {
      return NextResponse.json(
        { changed: false, message: result.message ?? "مفيش أيام متأخرة محتاجة إعادة توزيع." },
        { status: 409 }
      );
    }

    const applied = await applyReschedule(supabase, user.id, planId, result.days);
    if (applied.error) {
      return NextResponse.json({ error: { message: applied.error.message } }, { status: 500 });
    }
    return NextResponse.json({
      changed: true,
      message: result.message,
      days: result.days,
      reasons: result.reasons,
    });
  } catch (err) {
    console.error("plan reschedule error:", err);
    return NextResponse.json({ error: { message: "حصل خطأ غير متوقع." } }, { status: 500 });
  }
}
