"use client";

import { useState } from "react";
import Link from "next/link";
import type { WeeklyPlanDraft } from "@/lib/agent/weekly-plan-draft";

type PlanState = "idle" | "saving" | "done" | "error";

function arNum(value: number): string {
  return value.toLocaleString("ar-EG");
}

export function WeeklyPlanApproveCard({ draft }: { draft: WeeklyPlanDraft }) {
  const [state, setState] = useState<PlanState>("idle");
  const [href, setHref] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function approve() {
    if (state === "saving") return;
    setState("saving");
    setError("");
    try {
      const response = await fetch("/api/agent/weekly-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.success) {
        setHref(data.href ?? "/dashboard/planner#weekly-study-plan");
        setState("done");
      } else {
        setError(data?.error ?? "حصل خطأ أثناء حفظ الخطة.");
        setState("error");
      }
    } catch {
      setError("مشكلة في الاتصال — جرب تاني.");
      setState("error");
    }
  }

  return (
    <div className="mt-2 rounded-xl border border-rule bg-paper px-3 py-2.5" dir="rtl">
      <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-ink">
        <span aria-hidden>🗓️</span>
        <span>خطة أسبوعية جاهزة للاعتماد — {draft.title}</span>
      </div>
      <p className="mt-1 text-[11px] text-ink-soft leading-relaxed">
        تبدأ {draft.startDate} · {arNum(draft.days.length)} أيام · {arNum(draft.dailyMinutes)} دقيقة متاحة يوميًا
      </p>

      <ul className="mt-2 space-y-1 text-[11px] text-ink-soft">
        {draft.days.map((day) => (
          <li key={day.date} className="flex items-start gap-1.5">
            <span aria-hidden className="text-[var(--accent)]">•</span>
            <span className="ltr-num">{day.date}</span>
            <span>— {day.focus} ({arNum(day.tasks.length)} مهام)</span>
          </li>
        ))}
      </ul>

      {state === "done" ? (
        <p className="mt-2 text-[11px] text-emerald-700">
          ✅ اتحفظت الخطة في حسابك{" "}
          {href && (
            <Link href={href} className="underline font-bold">
              افتح المخطط
            </Link>
          )}
        </p>
      ) : (
        <>
          <button
            type="button"
            onClick={() => void approve()}
            disabled={state === "saving"}
            className="mt-2 inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-extrabold text-[var(--on-marker)] transition hover:brightness-110 disabled:opacity-60"
          >
            {state === "saving" ? "جاري الحفظ…" : "✅ اعتمد الخطة واحفظها"}
          </button>
          {state === "error" && <p className="mt-1.5 text-[11px] text-rose-600">{error}</p>}
        </>
      )}
    </div>
  );
}
