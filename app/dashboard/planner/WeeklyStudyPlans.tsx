"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { ThemeStyles } from "../components/types";

interface PlanTask {
  subject?: string;
  topic: string;
  durationMinutes?: number;
  startTime?: string;
  priority?: string;
}

interface PlanDay {
  day: string;
  focus: string;
  tasks: PlanTask[];
}

interface StudyPlan {
  id: string;
  title: string;
  plan_type: "weekly" | "exam_review" | "mastery";
  subject: string | null;
  plan_data: unknown;
}

interface NormalizedPlanData {
  overview: string;
  days: PlanDay[];
  tips: string[];
}

function text(value: unknown, max = 300): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function minutes(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
}

/**
 * plan_data بيجي من AI وممكن يكون قديم أو ناقص. هنا بنحوّلها لبيانات
 * آمنة للعرض فقط؛ مفيش أي قيمة مفقودة بتتحول لمعلومة وهمية.
 */
export function normalizeWeeklyPlanData(raw: unknown): NormalizedPlanData {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { overview: "", days: [], tips: [] };
  }

  const data = raw as Record<string, unknown>;
  const rawDays = Array.isArray(data.daily_schedule) ? data.daily_schedule : [];
  const days: PlanDay[] = rawDays
    .map((value): PlanDay | null => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return null;
      const day = value as Record<string, unknown>;
      const rawTasks = Array.isArray(day.tasks) ? day.tasks : [];
      const tasks: PlanTask[] = rawTasks
        .map((taskValue): PlanTask | null => {
          if (!taskValue || typeof taskValue !== "object" || Array.isArray(taskValue)) return null;
          const task = taskValue as Record<string, unknown>;
          const topic = text(task.topic, 240) || text(task.title, 240);
          if (!topic) return null;
          const startTime = text(task.start_time ?? task.startTime, 5);
          return {
            subject: text(task.subject, 120) || undefined,
            topic,
            durationMinutes: minutes(task.duration_minutes ?? task.durationMinutes),
            startTime: /^\d{2}:\d{2}$/.test(startTime) ? startTime : undefined,
            priority: text(task.priority, 30) || undefined,
          };
        })
        .filter((task): task is PlanTask => task !== null)
        .slice(0, 12);

      const focus = text(day.focus ?? day.title, 240);
      const dayLabel = text(day.day ?? day.date, 80);
      if (!focus && tasks.length === 0 && !dayLabel) return null;
      return { day: dayLabel, focus, tasks };
    })
    .filter((day): day is PlanDay => day !== null)
    .slice(0, 14);

  const rawTips = Array.isArray(data.tips) ? data.tips : [];
  return {
    overview: text(data.overview, 500),
    days,
    tips: rawTips.map((tip) => text(tip, 240)).filter(Boolean).slice(0, 6),
  };
}

function arNum(value: number): string {
  return value.toLocaleString("ar-EG");
}

/**
 * الخطط الأسبوعية المحفوظة في AI Studio بتظهر هنا كمان، عشان المخطط
 * يكون مكان واحد يشوف فيه الخطة والمهام والتقويم بدال ما يتوزع على صفحات.
 */
export function WeeklyStudyPlans({ themeStyles }: { themeStyles: ThemeStyles }) {
  const [plans, setPlans] = useState<StudyPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/ai/study-plan")
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(data?.error?.message || "تعذّر جلب الخطط الأسبوعية.");
        return data;
      })
      .then((data) => {
        if (!alive) return;
        setPlans(Array.isArray(data?.plans) ? (data.plans as StudyPlan[]) : []);
      })
      .catch((error: unknown) => {
        if (!alive) return;
        console.warn("planner weekly plans:", error);
        setNotice("الخطط الأسبوعية مش متاحة دلوقتي؛ المهام والتقويم شغالين عادي.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="sheet-card p-5" aria-live="polite">
        <p className="text-xs text-ink-soft">بنحمّل خطتك الأسبوعية…</p>
      </div>
    );
  }

  if (notice || plans.length === 0) {
    return notice ? <p className="text-[11px] text-ink-soft">{notice}</p> : null;
  }

  const latest = plans[0];
  const data = normalizeWeeklyPlanData(latest.plan_data);

  return (
    <section id="weekly-study-plan" className="sheet-card p-5 space-y-4" aria-labelledby="weekly-study-plan-heading">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <p className="eyebrow eyebrow-flush mb-1.5">خطتك الأسبوعية</p>
          <h2 id="weekly-study-plan-heading" className="font-display font-extrabold text-base text-ink break-words">
            {latest.title}
          </h2>
          {latest.subject && <p className="text-[11px] text-ink-soft mt-1">{latest.subject}</p>}
        </div>
        <Link href="/ai-studio" className={`text-[11px] font-bold ${themeStyles.accentText} hover:underline`}>
          افتح AI Studio
        </Link>
      </div>

      {data.overview && <p className="text-xs text-ink-soft leading-relaxed">{data.overview}</p>}

      {data.days.length > 0 ? (
        <div className="grid gap-3 md:grid-cols-2">
          {data.days.map((day, dayIndex) => (
            <article key={`${latest.id}-${day.day || dayIndex}`} className="rounded-[var(--r-sm)] border border-rule bg-paper p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs font-bold text-ink">{day.day || `اليوم ${arNum(dayIndex + 1)}`}</p>
                {day.focus && <span className="tag">{day.focus}</span>}
              </div>
              {day.tasks.length > 0 ? (
                <ul className="space-y-1.5">
                  {day.tasks.map((task, taskIndex) => (
                    <li key={`${task.topic}-${taskIndex}`} className="text-[11px] text-ink-soft leading-relaxed">
                      <span className="text-ink">{task.topic}</span>
                      <span className="flex flex-wrap gap-1.5 mt-0.5">
                        {task.startTime && <span className="tag ltr-num">{task.startTime}</span>}
                        {task.durationMinutes && <span className="tag">{arNum(task.durationMinutes)} دقيقة</span>}
                        {task.priority && <span className="tag">{task.priority}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[11px] text-ink-soft">مفيش مهام مفصلة في اليوم ده.</p>
              )}
            </article>
          ))}
        </div>
      ) : (
        <p className="text-xs text-ink-soft">الخطة محفوظة، لكن تفاصيل الأيام مش متاحة في النسخة القديمة.</p>
      )}

      {data.tips.length > 0 && (
        <ul className="space-y-1 text-[11px] text-ink-soft leading-relaxed">
          {data.tips.map((tip, index) => <li key={index}>• {tip}</li>)}
        </ul>
      )}

      {plans.length > 1 && (
        <Link href="/ai-studio" className={`text-[11px] font-bold ${themeStyles.accentText} hover:underline`}>
          عندك {arNum(plans.length)} خطط محفوظة — افتح السجل كامل.
        </Link>
      )}
    </section>
  );
}
