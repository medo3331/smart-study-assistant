"use client";

import { useState } from "react";

import { AIDiagnosticFlow } from "./AIDiagnosticFlow";
import { ProfessorStyleFlow } from "./ProfessorStyleFlow";

/* ============================================================================
   🧭 مركز التشخيص الموحد — كل مادة كارت لوحدها
   ----------------------------------------------------------------------------
   الترتيب بروفايل الطالب: مواد خططه النشطة الأول، وكل مادة كارت كبير فيه
   نتايجها الحقيقية (تقدم الخطة + آخر تشخيص AI + التشخيص الرسمي + اختبارات
   الدروس) وأدواتها الثلاثة جواها — تجربة واحدة بدل أدوات متفرقة.
   ========================================================================== */

export type HubRisk = "critical" | "pressure" | "normal";
export type HubTool = "ai" | "sim" | "prof" | null;

export interface HubSubject {
  name: string;
  daysLeft: number;
  risk: HubRisk;
  progress: number;
  doneDays: number;
  totalDays: number;
  /** آخر تشخيص AI مكتمل — null لو مفيش. */
  latestDiagnostic: number | null;
  diagnosticSessions: number;
  /** آخر تشخيص رسمي (بنك الأسئلة) — null لو مفيش. */
  officialDiagnostic: number | null;
  quizzesPassed: number;
  quizAttempts: number;
}

const RISK_STYLE: Record<HubRisk, { label: string; cls: string }> = {
  critical: { label: "🔥 حرج", cls: "bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/30" },
  pressure: { label: "⏳ ضغط", cls: "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30" },
  normal: { label: "✅ عادي", cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30" },
};

export function DiagnosticHub({ subjects }: { subjects: HubSubject[] }) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [activeTool, setActiveTool] = useState<HubTool>(null);

  function openTool(name: string, tool: Exclude<HubTool, null>) {
    if (activeKey === name && activeTool === tool) {
      setActiveTool(null);
      return;
    }
    setActiveKey(name);
    setActiveTool(tool);
  }

  return (
    <div className="grid gap-6">
      {subjects.map((s) => {
        const isActive = activeKey === s.name;
        const risk = RISK_STYLE[s.risk];
        return (
          <section
            key={s.name}
            className={`rounded-3xl border-2 bg-white shadow-sm transition dark:bg-transparent ${
              isActive ? "border-emerald-500/60 shadow-md" : "border-rule"
            }`}
            aria-label={`مركز تشخيص ${s.name}`}
          >
            {/* ── الترويسة: المادة + الخطورة + العد ── */}
            <div className="flex items-start justify-between gap-4 p-6 pb-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h3 className="font-display font-extrabold text-xl text-ink">{s.name}</h3>
                  <span className={`rounded-full border px-2.5 py-1 mono text-xs font-bold ${risk.cls}`}>
                    {risk.label}
                  </span>
                </div>
                <p className="mt-1.5 text-sm font-semibold text-ink-soft">
                  {s.daysLeft === 0
                    ? "⚠️ الامتحان النهاردة"
                    : `فاضل ${s.daysLeft} ${s.daysLeft === 1 ? "يوم" : "أيام"} على الامتحان`}
                  {" · "}
                  {s.doneDays}/{s.totalDays} أيام الخطة
                </p>
              </div>
              <div className="text-center shrink-0">
                <p className={`font-display font-extrabold text-4xl leading-none ltr-num ${s.risk === "critical" ? "text-red-500" : "text-ink"}`}>
                  {s.daysLeft === 0 ? "!" : s.daysLeft}
                </p>
                <p className="mono mt-1 text-[11px] text-ink-soft">يوم</p>
              </div>
            </div>

            <div className="px-6">
              {/* ── تقدم الخطة ── */}
              <div
                className="meter h-2.5"
                role="progressbar"
                aria-valuenow={s.progress}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`تقدم خطة ${s.name}`}
              >
                <div className="meter-fill bg-ink" style={{ width: `${s.progress}%` }} />
              </div>
              <p className="mono mt-1.5 text-xs text-ink-soft">
                تقدم الخطة {s.progress}%
              </p>

              {/* ── النتايج الحقيقية — رقم صادق لكل مصدر ── */}
              <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
                <div className="rounded-2xl border border-rule bg-paper-2 px-4 py-3">
                  <p className="text-xs font-semibold text-ink-soft">📊 آخر تشخيص AI</p>
                  <p className={`mt-0.5 text-xl font-extrabold ltr-num ${s.latestDiagnostic === null ? "text-ink-soft" : s.latestDiagnostic < 60 ? "text-red-600 dark:text-red-400" : "text-emerald-600 dark:text-emerald-400"}`}>
                    {s.latestDiagnostic !== null ? `${s.latestDiagnostic}%` : "—"}
                  </p>
                  <p className="text-[11px] text-ink-soft">
                    {s.diagnosticSessions > 0 ? `${s.diagnosticSessions} تشخيص` : "مفيش قياس لسه"}
                  </p>
                </div>
                <div className="rounded-2xl border border-rule bg-paper-2 px-4 py-3">
                  <p className="text-xs font-semibold text-ink-soft">🏛️ التشخيص الرسمي</p>
                  <p className={`mt-0.5 text-xl font-extrabold ltr-num ${s.officialDiagnostic === null ? "text-ink-soft" : s.officialDiagnostic < 60 ? "text-red-600 dark:text-red-400" : "text-emerald-600 dark:text-emerald-400"}`}>
                    {s.officialDiagnostic !== null ? `${s.officialDiagnostic}%` : "—"}
                  </p>
                  <p className="text-[11px] text-ink-soft">
                    {s.officialDiagnostic !== null ? "من بنك الأسئلة" : "مش متاح لمادتك"}
                  </p>
                </div>
                <div className="rounded-2xl border border-rule bg-paper-2 px-4 py-3">
                  <p className="text-xs font-semibold text-ink-soft">📝 اختبارات الدروس</p>
                  <p className="mt-0.5 text-xl font-extrabold ltr-num text-ink">
                    {s.quizAttempts > 0 ? `${s.quizzesPassed}/${s.quizAttempts}` : "—"}
                  </p>
                  <p className="text-[11px] text-ink-soft">
                    {s.quizAttempts > 0 ? "نجحت منها" : "مفيش محاولات بعد"}
                  </p>
                </div>
              </div>
            </div>

            {/* ── الأدوات الثلاثة — كلها جوه كارت المادة ── */}
            <div className="p-6 pt-4">
              <div className="grid gap-2.5 sm:grid-cols-3">
                <button
                  onClick={() => openTool(s.name, "ai")}
                  aria-pressed={isActive && activeTool === "ai"}
                  className={`rounded-2xl border-2 px-4 py-3.5 text-sm font-bold transition ${
                    isActive && activeTool === "ai"
                      ? "border-emerald-500 bg-emerald-500/10 shadow-sm"
                      : "border-rule hover:border-emerald-500/50 hover:bg-black/5 dark:hover:bg-white/10"
                  }`}
                >
                  🤖 تشخيص AI
                </button>
                <button
                  onClick={() => openTool(s.name, "sim")}
                  aria-pressed={isActive && activeTool === "sim"}
                  className={`rounded-2xl border-2 px-4 py-3.5 text-sm font-bold transition ${
                    isActive && activeTool === "sim"
                      ? "border-emerald-500 bg-emerald-500/10 shadow-sm"
                      : "border-rule hover:border-emerald-500/50 hover:bg-black/5 dark:hover:bg-white/10"
                  }`}
                >
                  ⏱️ محاكاة نهائية
                </button>
                <button
                  onClick={() => openTool(s.name, "prof")}
                  aria-pressed={isActive && activeTool === "prof"}
                  className={`rounded-2xl border-2 px-4 py-3.5 text-sm font-bold transition ${
                    isActive && activeTool === "prof"
                      ? "border-violet-500 bg-violet-500/10 shadow-sm"
                      : "border-rule hover:border-violet-500/50 hover:bg-black/5 dark:hover:bg-white/10"
                  }`}
                >
                  🎓 تدريب نمط الدكتور
                </button>
              </div>

              {/* الأداة المفتوحة — بتفتح جوه كارت مادتها */}
              {isActive && activeTool === "ai" && (
                <div className="mt-5 border-t pt-5">
                  <AIDiagnosticFlow defaultSubject={s.name} mode="diagnostic" />
                </div>
              )}
              {isActive && activeTool === "sim" && (
                <div className="mt-5 border-t pt-5">
                  <AIDiagnosticFlow defaultSubject={s.name} mode="final_sim" />
                </div>
              )}
              {isActive && activeTool === "prof" && (
                <div className="mt-5 border-t pt-5">
                  <ProfessorStyleFlow defaultSubject={s.name} />
                </div>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
