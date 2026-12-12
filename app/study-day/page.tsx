/* ======================================================================
   ⏱️ My Study Day — /study-day (Phase 2: Study Execution)
   ----------------------------------------------------------------------
   Magicly تدير مذاكرة الطالب لحظة بلحظة: المهمة الحالية، المؤقّت،
   المهام التالية، الاستراحة، وملخص اليوم — كل مهمة تفتح مساحة الدرس.
   الإتمام الحقيقي زي ما هو: كويز المحاضرة (≥60%) هو اللي بيقفل اليوم.
   ====================================================================== */

import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { PageShell } from "@/app/dashboard/components/PageShell";
import { fetchSurvivalPlans, toExamDataError, todayISO } from "@/lib/exam-plans";
import { buildStudyTasks, daySummary, type SessionRow, type StudyTask } from "@/lib/study-day";
import { StudyDayBoard, type BoardTask } from "@/components/study/StudyDayBoard";

export const metadata: Metadata = {
  title: "يوم مذاكرتي — Magicly",
  description: "المهمة الحالية، المؤقّت، والمهام التالية — Magicly توجهك للخطوة الجاية.",
};

function toBoardTask(t: StudyTask, titles: Map<string, string>): BoardTask {
  return {
    dayId: t.dayId,
    title: t.title,
    description: t.description,
    bucket: t.bucket,
    lectures: t.lectureIds.map((id) => ({ id, title: titles.get(id) ?? "محاضرة" })),
  };
}

export default async function StudyDayPage() {
  const sb = await createClient();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) redirect("/login");

  const today = todayISO();
  const plansResult = await fetchSurvivalPlans(sb, user.id, today);

  if (plansResult.error) {
    return (
      <PageShell eyebrow="يوم مذاكرتي ⏱️" title="My Study Day" lede={toExamDataError(plansResult.error).message}>
        <div />
      </PageShell>
    );
  }

  const plans = plansResult.data;
  if (plans.length === 0) {
    return (
      <PageShell
        eyebrow="يوم مذاكرتي ⏱️"
        title="My Study Day"
        lede="لسه مفيش خطط نشطة — سجّل مادتك من لوحة الإنقاذ وهنبني لك يومك."
      >
        <div className="mx-auto max-w-lg rounded-2xl border border-rule bg-paper-2 p-8 text-center">
          <Link
            href="/final-survival"
            className="inline-block rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-500 transition-colors"
          >
            ⚡ روح لوحة الإنقاذ
          </Link>
        </div>
      </PageShell>
    );
  }

  /* الخطة المستهدفة: اللي فيها مهام شغالة النهاردة أو متأخرة — وإلا أقرب امتحان. */
  const plan =
    plans.find((p) =>
      p.days.some((d) => !d.isDone && d.studyDate <= today && d.kind !== "quiz")
    ) ??
    plans[0];

  const tasks = buildStudyTasks(plan.days, today).filter((t) => !t.isDone);
  const currentTask = tasks[0] ?? null;
  const nextTasks = tasks.slice(1, 4);

  /* عناوين المحاضرات — استعلام واحد. */
  const lectureIds = [...new Set(tasks.flatMap((t) => t.lectureIds))];
  const titles = new Map<string, string>();
  if (lectureIds.length > 0) {
    const { data: lectures } = await sb
      .from("lectures")
      .select("id, title")
      .in("id", lectureIds);
    for (const row of lectures ?? []) titles.set(row.id, row.title || "محاضرة");
  }

  /* جلسات النهاردة + الجلسة النشطة — الجدول ناقص؟ منعطلش الصفحة. */
  let sessions: SessionRow[] = [];
  const { data: sessionRows, error: sessionError } = await sb
    .from("study_day_sessions")
    .select("id, day_id, status, active_seconds, started_at")
    .eq("user_id", user.id)
    .order("started_at", { ascending: false })
    .limit(50);

  if (sessionError) {
    // 42P01/PGRST205 — migration db/176 مش متطبق: صفحة تظهر بلا جلسات.
    console.warn("study_day_sessions unavailable:", sessionError.message);
  } else {
    sessions = ((sessionRows ?? []) as Array<{
      id: string;
      day_id: string;
      status: string;
      active_seconds: number;
      started_at: string;
    }>).map((r) => ({
      id: r.id,
      dayId: r.day_id,
      status: (r.status === "completed" ? "completed" : r.status === "abandoned" ? "abandoned" : "active") as SessionRow["status"],
      activeSeconds: r.active_seconds,
      sessionDate: r.started_at.slice(0, 10),
    }));
  }

  const summary = daySummary(sessions, today);

  const activeSession = summary.activeSession
    ? {
        id: summary.activeSession.id,
        dayId: summary.activeSession.dayId,
        activeSeconds: summary.activeSession.activeSeconds,
        resumed: true,
      }
    : null;

  return (
    <PageShell
      eyebrow="يوم مذاكرتي ⏱️"
      title="My Study Day"
      lede={`${plan.subject} — Magicly توجهك للخطوة الجاية، وماتحتاجش تفكر تعمل إيه.`}
      action={
        <Link
          href="/final-survival"
          className="inline-block rounded-xl border border-rule px-4 py-2 text-sm font-bold text-ink transition hover:border-emerald-500/50"
        >
          ⚡ لوحة الإنقاذ
        </Link>
      }
    >
      <StudyDayBoard
        planSubject={plan.subject}
        currentTask={currentTask ? toBoardTask(currentTask, titles) : null}
        nextTasks={nextTasks.map((t) => toBoardTask(t, titles))}
        activeSession={activeSession}
        totalSecondsToday={summary.totalSeconds}
        sessionsToday={summary.sessions}
      />
    </PageShell>
  );
}
