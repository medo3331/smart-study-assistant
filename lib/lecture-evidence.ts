/**
 * 📥 محمّل أدلة الإتقان لخطة مادة — server-only
 * ═══════════════════════════════════════════════════════════════════
 * مصدر واحد للحقيقة: استخراج buildLectureMastery من مسار reschedule
 * عشان صفحة زنقة الفاينل (Phase 4) تستخدم **نفس** الأدلة بنفس الطريقة.
 *
 * ⚠️ إصلاح واقعي: lesson_quiz_attempts بيتسجّل بحالة passed/failed
 *   (app/api/lesson-quiz/submit) — الفلتر القديم status='completed'
 *   ما كان بيجيب ولا صف ⇒ الإتقان من اختبارات الدروس كان ضايع.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import type { ExamPlan } from "./exam-plans";
import {
  lectureEvidenceFromAiSessions,
  lectureEvidenceFromQuizzes,
  lectureMastery,
  type LectureEvidence,
} from "./final-survival";

export async function buildLectureMastery(
  supabase: SupabaseClient,
  userId: string,
  plan: ExamPlan
): Promise<{ mastery: ReturnType<typeof lectureMastery>; titles: Map<string, string> }> {
  const planLectures = [...new Set(plan.days.flatMap((d) => d.lectureIds))];
  if (planLectures.length === 0) return { mastery: [], titles: new Map<string, string>() };

  const dayLectureMap = new Map(
    plan.days.filter((d) => d.lectureIds.length > 0).map((d) => [d.id, d.lectureIds])
  );

  const evidence: LectureEvidence[] = [];

  const [quizRes, aiRes, titlesRes] = await Promise.all([
    supabase
      .from("lesson_quiz_attempts")
      .select("day_id, score, total")
      .eq("user_id", userId)
      // المحاولات المكتملة حالتها passed/failed (تصحيح سيرفري) — 'completed' لا وجود لها.
      .in("status", ["passed", "failed"])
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

  return { mastery: lectureMastery(evidence, planLectures), titles };
}
