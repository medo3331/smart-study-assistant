"use client";

import { useLessonStudio, type StudioTab } from "./LessonStudioProvider";
import { suggestJourneyStep, type JourneyStepId } from "@/lib/lesson/lesson-progress";

/* ==========================================================================
   StudioTabs — مخطط رحلة الدرس (جولة Lesson Experience Redesign):
   بدل تابات أدوات — مسار من 5 خطوات بمنطق الطالب:
     ١ ابدأ الدرس → ٢ افهم → ٣ سجّل ملاحظاتك → ٤ اختبر فهمك → ٥ أنهِ الدرس
   التنقل حر بين الخطوات (ممنوع الإقفال) — بس فيه «الخطوة المقترحة»
   (highlight على الخطوة الحالية + تلميح «⇐ الخطوة الجاي»).
   الفيديو مش خطوة — جوه «افهم». المساعد لوحة Dock (زر عائم على الموبايل).
   ========================================================================== */

export const JOURNEY_STEPS: { id: StudioTab; step: JourneyStepId; label: string; icon: string }[] = [
  { id: "start", step: "start", label: "ابدأ الدرس", icon: "🚀" },
  { id: "learn", step: "learn", label: "افهم", icon: "📖" },
  { id: "whiteboard", step: "learn", label: "السبورة", icon: "🎨" },
  { id: "notes", step: "notes", label: "سجّل ملاحظاتك", icon: "📝" },
  { id: "practice", step: "practice", label: "اختبر فهمك", icon: "🧪" },
  { id: "finish", step: "finish", label: "أنهِ الدرس", icon: "🏁" },
];

/** خريطة الخطوة النشطة (من activeTab — بما فيها "video" التاريخي → "learn"). */
function activeJourneyStep(activeTab: StudioTab): JourneyStepId {
  if (activeTab === "start") return "start";
  // السبورة ميزة مستقلة يختارها الطالب — بس في الرحلة بتعدّ على «افهم».
  if (activeTab === "learn" || activeTab === "whiteboard" || activeTab === "video" || activeTab === "tutor") return "learn";
  if (activeTab === "notes") return "notes";
  if (activeTab === "practice") return "practice";
  return "finish";
}

export function StudioTabsBar() {
  const { activeTab, setActiveTab, unitsTotal, unitsDoneCount, checkpointStats, lessonCompletion } =
    useLessonStudio();

  const active = activeJourneyStep(activeTab);
  const activeIndex = JOURNEY_STEPS.findIndex((s) => s.step === active);
  // الخطوة المقترحة — من التقدم المحلي (نفس مصادر ملخص الإنهاء، بدون endpoint).
  const suggested = suggestJourneyStep({
    unitsTotal,
    unitsDone: unitsDoneCount,
    checkpointsTotal: checkpointStats.total,
    checkpointsCorrect: checkpointStats.correct,
    completed: Boolean(lessonCompletion),
  });

  return (
    <nav
      aria-label="خطوات رحلة الدرس"
      className="bg-[var(--card-primary)]/70 backdrop-blur-xl border border-[var(--border)] rounded-2xl p-1.5"
      dir="rtl"
    >
      <ol className="flex items-stretch gap-1 flex-wrap">
        {JOURNEY_STEPS.map((step, i) => {
          const isActive = step.step === active;
          const isNext = i === activeIndex + 1;
          const isSuggested = step.step === suggested && !isActive;
          return (
            <li key={step.id} className="flex items-center gap-1 min-w-0">
              <button
                onClick={() => setActiveTab(step.id)}
                aria-current={isActive ? "step" : undefined}
                className={`flex items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 min-h-[40px] text-[12.5px] font-bold transition ${
                  isActive
                    ? "bg-ink text-paper-2"
                    : "text-ink-soft hover:text-ink hover:bg-[var(--card-secondary)]"
                }`}
                title={step.label}
              >
                <span
                  aria-hidden
                  className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] ${
                    isActive ? "bg-paper-2 text-ink" : isSuggested ? "bg-[var(--accent)] text-[var(--on-marker)]" : "bg-paper-3 text-ink-soft"
                  }`}
                >
                  {i + 1}
                </span>
                <span className="hidden sm:inline">{step.label}</span>
                <span className="sm:hidden" aria-hidden>{step.icon}</span>
              </button>
              {/* تلميح «الخطوة الجاي» — بعد الخطوة الحالية مباشرة */}
              {isNext && (
                <span className="hidden md:inline text-[10px] font-bold text-ink-soft whitespace-nowrap" aria-hidden>
                  ⇐ الخطوة الجاي
                </span>
              )}
              {i < JOURNEY_STEPS.length - 1 && (
                <span aria-hidden className="text-ink-soft/50 px-0.5 hidden sm:inline">–</span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Bottom Action Bar — موبايل بس (< lg): خطوات الرحلة الخمسة + زر Magic العائم فوقها. */
export function StudioBottomBar() {
  const { activeTab, setActiveTab, dockId, toggleDock } = useLessonStudio();
  const active = activeJourneyStep(activeTab);

  return (
    <>
      {/* زر Magic العائم — بيفتح لوحة المساعد (full screen على الموبايل) */}
      <button
        onClick={() => toggleDock("tutor")}
        aria-label="افتح Magic — مساعد الدرس"
        className={`lg:hidden fixed bottom-[4.5rem] left-4 z-[60] h-12 w-12 rounded-full shadow-[0_8px_24px_var(--shadow)] border flex items-center justify-center text-lg transition ${
          dockId === "tutor"
            ? "bg-[var(--accent)] text-[var(--on-marker)] border-[var(--accent)]"
            : "bg-[var(--card-primary)] border-[var(--border)] text-ink"
        }`}
      >
        ✨
      </button>

      <nav
        aria-label="خطوات رحلة الدرس"
        className="lg:hidden fixed inset-x-0 bottom-0 z-[55] border-t border-[var(--border)] bg-[var(--card-primary)]/95 backdrop-blur-xl"
        dir="rtl"
      >
        <div className="flex items-stretch justify-around">
          {JOURNEY_STEPS.map((step) => {
            const isActive = step.step === active;
            return (
              <button
                key={step.id}
                onClick={() => setActiveTab(step.id)}
                aria-current={isActive ? "step" : undefined}
                className={`flex flex-1 flex-col items-center gap-0.5 py-2 min-h-[48px] text-[10px] font-bold transition ${
                  isActive ? "text-[var(--accent-highlight)]" : "text-ink-soft"
                }`}
              >
                <span aria-hidden className="text-base leading-none">{step.icon}</span>
                {step.label}
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
