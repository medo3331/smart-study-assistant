/* ======================================================================
   GET /api/final-survival/journey-overview — حالة رحلات زنقة الفاينل
   ----------------------------------------------------------------------
   كارت الداشبورد بيقري من هنا: نفس مصدر خريطة الكور وماجيك الوكيل
   (lib/journey-game-server) — مفيش منطق لعبة مكرر ومفيش أرقام مخترعة.
   قراءة فقط عبر عميل الطالب (RLS)؛ الفشل = 502 بصراحة.
   ====================================================================== */

import { NextResponse } from "next/server";

import { requireUser } from "@/lib/api-guard";
import { daysUntilExam, fetchSurvivalPlans, todayISO } from "@/lib/exam-plans";
import { readJourneyGameState } from "@/lib/journey-game-server";
import { magicMood } from "@/lib/magic/mood";

export async function GET() {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const plansResult = await fetchSurvivalPlans(supabase, user.id);
  if (plansResult.error) {
    return NextResponse.json({ error: "مش قادرين نقرأ رحلاتك." }, { status: 502 });
  }

  const today = todayISO();
  const journeys = [];
  for (const plan of plansResult.data) {
    try {
      const game = await readJourneyGameState(supabase, user.id, plan, today);
      const daysLeft = daysUntilExam(plan, today);
      // مزاج ماجيك — نفس محرك الخريطة (تأخر اليوم = أيام الخطة الفاتتة غير المنجزة).
      const overdueDays = plan.days.filter((d) => !d.isDone && d.studyDate < today).length;
      const mood = magicMood({
        daysLeft,
        completedToday: game.completedToday ? 1 : 0,
        overdueDays: overdueDays > 0 ? overdueDays : game.boss === "unlocked" ? 1 : 0,
        minutesThisWeek: 0,
        progressPct:
          game.levelsTotal > 0
            ? Math.round((game.levelsDone / game.levelsTotal) * 100)
            : 0,
      });
      journeys.push({
        planId: game.planId,
        subject: game.subject,
        examDate: game.examDate,
        daysLeft,
        levelsTotal: game.levelsTotal,
        levelsDone: game.levelsDone,
        currentLevel: game.currentLevel,
        xp: game.xp,
        streak: game.streak,
        starsTotal: game.starsTotal,
        boss: game.boss,
        mood: { emoji: mood.emoji, message: mood.message },
        levels: game.levels.map((l) => ({
          lectureId: l.lectureId,
          title: l.title,
          number: l.number,
          status: l.status,
          stars: l.stars,
        })),
      });
    } catch (e) {
      console.warn("[journey-overview] read failed for plan:", plan.id, e);
    }
  }

  return NextResponse.json({ journeys });
}

export const runtime = "nodejs";
