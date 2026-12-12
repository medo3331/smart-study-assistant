"use client";

// components/magic/PlannerMagicSuggestions.tsx
//
// 🎯 Magic في صفحة المخطط — اقتراحات مهام على مقاس الطالب:
//   من خطته النشطة + مهامه المفتوحة + مادته — كلها من /api/magic/greeting
//   (بدون AI وبدون خصم). الضغطة «أضف» بتسجّل المهمة في planner_goals
//   بنفس دوال الصفحة (insertGoal) — المهمة اقتراح، الطالب هو اللي بينفّذ.
//
// معاهم زر «مخطط لخطتي» — بيفتح الشات والوكيل يبني مخطط جانت/خريطة ذهنية
// بأداة diagram الجاهزة.

import { useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { insertGoal } from "@/lib/pages-data";
import { buildPlannerSuggestions, type PlannerSuggestion } from "@/lib/magic/planner-suggestions";
import { todayISO } from "@/lib/exam-plans";

const supabase = createClient();

const ar = (n: number) => n.toLocaleString("ar-EG");

export function PlannerMagicSuggestions() {
  const [suggestions, setSuggestions] = useState<PlannerSuggestion[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const [added, setAdded] = useState<Record<string, "saving" | "done" | "error">>({});

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [{ data: auth }, greetingRes] = await Promise.all([
          supabase.auth.getUser(),
          fetch("/api/magic/greeting").then((r) => r.json()).catch(() => null),
        ]);
        if (!alive) return;
        const uid = auth?.user?.id ?? null;
        setUserId(uid);
        const plan = greetingRes?.plan as { subject?: string | null; todayTask?: string | null } | null;
        const openTasks = (greetingRes?.greeting?.tasks as string[] | undefined) ?? [];
        const studioPlan = greetingRes?.studioPlan as
          | { title: string; subject?: string | null; todayTasks: Array<{ topic: string; priority?: string | null }> }
          | null
          | undefined;
        setSuggestions(
          buildPlannerSuggestions({
            today: todayISO(),
            subject: plan?.subject ?? null,
            todayTask: plan?.todayTask ?? null,
            openTasks,
            studioPlan: studioPlan ?? null,
          }),
        );
      } catch {
        // بدون اقتراحات — الصفحة تشتغل عادي
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  async function add(s: PlannerSuggestion) {
    if (!userId || added[s.id] === "saving" || added[s.id] === "done") return;
    setAdded((a) => ({ ...a, [s.id]: "saving" }));
    const res = await insertGoal(supabase, userId, {
      title: s.title,
      dueDate: s.dueDate ?? null,
      priority: s.priority,
    });
    setAdded((a) => ({ ...a, [s.id]: res.data ? "done" : "error" }));
  }

  if (suggestions.length === 0) return null;

  return (
    <div className="sheet-card p-5 space-y-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <span aria-hidden className="text-lg">🪄</span>
          <p className="eyebrow eyebrow-flush">Magic يقترح عليك</p>
        </div>
        <Link
          href={`/chat?q=${encodeURIComponent("اعمل لي مخطط جانت لخطة مذاكرتي أو خريطة ذهنية للمادة اللي بذاكرها")}`}
          className="text-[11px] font-bold text-[var(--accent)] hover:underline"
        >
          🗺️ هات مخطط لخطتي في الشات
        </Link>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        {suggestions.map((s) => {
          const state = added[s.id];
          return (
            <div key={s.id} className="rounded-xl border border-rule bg-paper p-3 flex flex-col gap-1.5">
              <p className="text-xs font-bold text-ink leading-5">
                <span aria-hidden className="me-1">{s.icon}</span>
                {s.title}
              </p>
              <p className="text-[10px] text-ink-soft leading-4">{s.reason}</p>
              <button
                type="button"
                onClick={() => void add(s)}
                disabled={state === "saving" || state === "done"}
                className="mt-auto self-start text-[11px] font-bold px-3 py-1 rounded-full text-white transition hover:opacity-90 disabled:opacity-60"
                style={{ background: state === "done" ? "#059669" : "linear-gradient(90deg, #7C3AED, #4F46E5)" }}
              >
                {state === "done" ? "✅ اتضافت" : state === "saving" ? "⏳ بيتضيف..." : state === "error" ? "⚠️ جرب تاني" : "أضف للمخطط"}
              </button>
            </div>
          );
        })}
      </div>
      <p className="text-[10px] text-ink-soft">
        اقتراحات بس — أنت اللي بتختار. كل مهمة تخلّصها = <span className="tnum">{ar(10)}</span> كوين 🪙
      </p>
    </div>
  );
}
