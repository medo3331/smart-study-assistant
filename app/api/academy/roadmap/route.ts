// app/api/academy/roadmap/route.ts
//
// Phase 4 — roadmap أكاديمية البرمجة: المنهج + الإتقان الحقيقي + الدرس الحالي.
//
//   GET → {
//     lessons: [{ ...lesson, status: completed|current|upcoming, masteryPercent }],
//     currentLessonId, masteryItems, placementLevel (null افتراضيًا)
//   }
//
// الأمنية:
//   - requireUser + قراءة skill_evidence بعميل المستخدم نفسه + eq صريح على
//     user.id وdomain=programming — RLS تضمن ملكية الصفوف وعزل المجال.
//   - لا نسب تقدم مخترَعة: masteryPercent من correct/attempts الحقيقية فقط
//     (skillMasteryViewFromRows)، وnull عند عدم كفاية البيانات.
//   - placementLevel: query صريح (?level=...) يغلب، وإلا يستخدم المستوى
//     المحفوظ في programming_academy_profiles (owner read) — للتحقق فقط،
//     بلا ثقة أو كتابة من العميل.

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-guard";
import {
  buildAcademyRoadmap,
  listAcademyLessons,
  listAcademyProjects,
  type AcademyLevel,
} from "@/lib/academy/curriculum";
import {
  skillMasteryViewFromRows,
  type UserWeaknessRow,
} from "@/lib/skill-mastery-view";

const LEVELS: ReadonlySet<string> = new Set(["beginner", "elementary", "intermediate"]);

export async function GET(req: Request) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const url = new URL(req.url);
  const rawLevel = url.searchParams.get("level");
  const explicitLevel: AcademyLevel | null =
    rawLevel && LEVELS.has(rawLevel) ? (rawLevel as AcademyLevel) : null;

  // المستوى المحفوظ من ملف الأكاديمية (owner read عبر RLS + eq صريح على user.id).
  // query صريح يغلب المحفوظ؛ وإلا نستخدم المحفوظ إن وُجد.
  let savedLevel: AcademyLevel | null = null;
  let savedStartingLessonId: string | null = null;
  try {
    const { data: profile, error } = await supabase
      .from("programming_academy_profiles")
      .select("level, starting_lesson_id")
      .eq("user_id", user.id)
      .maybeSingle();
    if (error) throw error;
    if (profile && typeof profile.level === "string" && LEVELS.has(profile.level)) {
      savedLevel = profile.level as AcademyLevel;
      savedStartingLessonId =
        typeof profile.starting_lesson_id === "string" ? profile.starting_lesson_id : null;
    }
  } catch {
    // فشل قراءة الملف المحفوظ لا يسقط الـ roadmap — يكمل بدون مستوى محفوظ.
  }
  const placementLevel = explicitLevel ?? savedLevel;

  // الإتقان الحقيقي من أدلة coding_exercise فقط. user_weaknesses لا يحتفظ
  // بـdomain، لذلك نقرأ skill_evidence مباشرة ونجمع الموضوعات داخل المجال
  // programming؛ هذا يمنع أدلة اللغة/الرياضيات من إكمال دروس البرمجة.
  let masteryItems: ReturnType<typeof skillMasteryViewFromRows> = [];
  try {
    const { data: evidenceRows, error } = await supabase
      .from("skill_evidence")
      .select("topic_name, attempts, correct, domain, evidence_type")
      .eq("user_id", user.id)
      .eq("domain", "programming")
      .eq("evidence_type", "coding_exercise")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw error;

    const rows = (evidenceRows ?? []) as Array<{
      topic_name?: unknown;
      attempts?: unknown;
      correct?: unknown;
    }>;
    const byTopic = new Map<string, { topic_name: string; attempts: number; correct: number }>();
    for (const row of rows) {
      const topic = typeof row.topic_name === "string" ? row.topic_name.trim() : "";
      if (!topic) continue;
      const key = topic.toLowerCase();
      const attempts = typeof row.attempts === "number" && Number.isFinite(row.attempts)
        ? Math.max(0, Math.trunc(row.attempts))
        : 0;
      const correct = typeof row.correct === "number" && Number.isFinite(row.correct)
        ? Math.min(attempts, Math.max(0, Math.trunc(row.correct)))
        : 0;
      const previous = byTopic.get(key);
      byTopic.set(key, {
        topic_name: previous?.topic_name ?? topic,
        attempts: (previous?.attempts ?? 0) + attempts,
        correct: (previous?.correct ?? 0) + correct,
      });
    }
    masteryItems = skillMasteryViewFromRows(
      [...byTopic.values()] as UserWeaknessRow[],
    ).map((item) => ({ ...item, domain: "programming" }));
  } catch {
    // فشل قراءة الإتقان لا يسقط الـ roadmap — يُرجع المنهج بلا إتقان (حالة empty في الواجهة).
    masteryItems = [];
  }

  const roadmap = buildAcademyRoadmap(masteryItems, placementLevel);

  return NextResponse.json({
    lessons: roadmap.lessons,
    currentLessonId: roadmap.currentLessonId,
    masteryItems: roadmap.masteryItems,
    placementLevel,
    savedProfile:
      savedLevel !== null
        ? { level: savedLevel, startingLessonId: savedStartingLessonId }
        : null,
    projects: listAcademyProjects().map((p) => ({
      id: p.id,
      title: p.title,
      summary: p.summary,
      labTopic: p.labTopic,
    })),
    totalLessons: listAcademyLessons().length,
  });
}
