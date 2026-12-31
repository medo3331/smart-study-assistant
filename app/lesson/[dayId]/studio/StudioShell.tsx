"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { SpecializationContext } from "@/lib/education/specialization";
import { lessonProgressPercent } from "@/lib/lesson/lesson-progress";
import { useLessonStudio } from "./LessonStudioProvider";
import { StudioBottomBar, StudioTabsBar } from "./StudioTabs";
import StudyNavigator from "./navigator/StudyNavigator";
import LearnTab, { type LearningStyle, type ResourceLink } from "./tabs/LearnTab";
import StartTab from "./tabs/StartTab";
import NotesTab from "./tabs/NotesTab";
import PracticeLabTab from "./tabs/PracticeLabTab";
import FinishTab from "./tabs/FinishTab";
import TutorPanel, { TutorChatHost } from "./tools/TutorPanel";
import NotebookPanel from "./tools/NotebookPanel";
import { WhiteboardSection } from "@/components/lesson/whiteboard/WhiteboardSection";
import StudyToolsDock from "./tools/StudyToolsDock";
import StudioSideRail from "./StudioSideRail";
import WelcomeTour from "./WelcomeTour";
import MiniVideoPlayer from "./video/MiniVideoPlayer";
import StudyWithMe from "./tools/StudyWithMe";

/* ==========================================================================
   StudioShell — رحلة الدرس المقاودة (جولة Lesson Experience Redesign):
   • هيدر هادئ واحد: رجوع للمادة · اسم المادة/الدرس (قابل للتعديل) · نسبة
     تقدم الدرس (حساب محلي) · مؤشر «تم حفظ تقدمك ✓» المؤقت.
   • تحته مخطط رحلة من 5 خطوات (StudioTabsBar) + أزرار: التنقل · Magic ·
     أدوات المذاكرة — الأدوات الإضافية وقت الحاجة بس.
   • المحتوى: الخطوات keep-mounted بـ CSS `hidden` — مش unmount — عشان
     الـ state مايتمسش. اللوحات (Magic/النوتة/الأدوات) Dock مقسومة 60/40،
     full screen على الموبايل.
   ========================================================================== */

/** مفتاح حالة طيّ عمود التنقّل — عام (ليس لكل درس): تفضيل عرض بس. */
const NAV_COLLAPSED_KEY = "lesson-navigator-collapsed";

interface StudioShellProps {
  subject?: string;
  title: string;
  description: string;
  xpReward: number;
  dayNumber: number;
  isCompleted: boolean;
  /** ✏️ إعادة تسمية الدرس — study_days per-user: تحديث مباشر على title/topic. */
  onRename?: (newTitle: string) => Promise<boolean>;
  /** 🎓 امتحان خارجي موجود — زر هادئ في خطوة «اختبر فهمك». */
  examHref?: string;
  planProgress: { completed: number; total: number } | null;
  dayId: string;
  topic: string;
  quizSubject: string;
  quizDescription: string;
  nextDayId: string | null;
  onComplete: () => void;
  onCelebrationToggle: (open: boolean) => void;
  edu: { stage?: string; grade?: string; track?: string; faculty?: string };
  learningStyle: LearningStyle;
  onLearningStyleChange: (style: LearningStyle) => void;
  specToolsCtx: SpecializationContext;
  feedback: React.ReactNode;
}

/** ⏳ مؤشر «تم حفظ تقدمك ✓» — يظهر 2.5 ثانية بعد أي حفظ (progressSavedAt). */
function SavedIndicator() {
  const { progressSavedAt } = useLessonStudio();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!progressSavedAt) return;
    // setState جوه callbacks مؤجّلة (مش جسم الـ effect مباشرة) — نمط متوافق مع قواعد React.
    const show = setTimeout(() => setVisible(true), 0);
    const hide = setTimeout(() => setVisible(false), 2500);
    return () => {
      clearTimeout(show);
      clearTimeout(hide);
    };
  }, [progressSavedAt]);

  if (!visible) return null;
  return (
    <span className="text-[11px] font-bold text-emerald-700 whitespace-nowrap" role="status">
      تم حفظ تقدمك ✓
    </span>
  );
}

/** ✏️ اسم المادة/الدرس — تعديل inline (نفس منطق LessonHero: Enter/blur يحفظ، Esc يلغي). */
function EditableLessonTitle({
  subject,
  title,
  onRename,
}: {
  subject?: string;
  title: string;
  onRename?: (newTitle: string) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const [renaming, setRenaming] = useState(false);

  const startEditing = () => {
    setDraft(title); // المسودة بتتجدد عند بدء التعديل — بدون effect.
    setEditing(true);
  };

  const cancel = () => {
    setEditing(false);
    setDraft(title);
  };

  const commit = async () => {
    const next = draft.trim().slice(0, 200);
    if (!onRename || !next || next === title) {
      cancel();
      return;
    }
    setRenaming(true);
    const ok = await onRename(next);
    setRenaming(false);
    if (ok) setEditing(false);
  };

  if (editing && onRename) {
    return (
      <div className="flex items-center gap-1.5 min-w-0">
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void commit();
            if (e.key === "Escape") cancel();
          }}
          onBlur={() => void commit()}
          aria-label="اسم الدرس"
          className="field py-1.5 text-[13px] font-bold w-full max-w-[22rem]"
          disabled={renaming}
        />
        <button
          onClick={() => void commit()}
          disabled={renaming}
          className="btn btn-marker text-[11px] px-2.5 py-1.5 shrink-0"
          title="حفظ الاسم"
        >
          ✓
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1.5 min-w-0">
      <div className="min-w-0">
        {subject && <span className="block text-[10.5px] font-bold text-ink-soft truncate">{subject}</span>}
        <span className="block text-[13.5px] font-bold text-ink truncate max-w-[16rem] sm:max-w-[24rem]" title={title}>
          {title}
        </span>
      </div>
      {onRename && (
        <button
          onClick={startEditing}
          className="btn btn-quiet text-[10px] px-1.5 py-1 shrink-0"
          title="تعديل اسم الدرس"
          aria-label="تعديل اسم الدرس"
        >
          ✏️
        </button>
      )}
    </div>
  );
}

/** 📊 نسبة تقدم الدرس — حساب محلي من مصادر الملخص (شرائح + checkpoints + إكمال). */
function LessonProgressBadge() {
  const { unitsTotal, unitsDoneCount, checkpointStats, lessonCompletion } = useLessonStudio();
  const percent = lessonProgressPercent({
    unitsTotal,
    unitsDone: unitsDoneCount,
    checkpointsTotal: checkpointStats.total,
    checkpointsCorrect: checkpointStats.correct,
    completed: Boolean(lessonCompletion),
  });

  return (
    <div
      className="flex items-center gap-2 shrink-0"
      title="نسبة تقدم الدرس — من الشرائح اللي فهمتها وأسئلة الأقسام وإكمال الدرس"
      aria-label={`تقدم الدرس ${percent}%`}
    >
      <span className="h-1.5 w-16 sm:w-24 overflow-hidden rounded-full bg-paper-3" aria-hidden>
        <span className="block h-full bg-emerald-500 transition-all" style={{ width: `${percent}%` }} />
      </span>
      <span className="text-[11.5px] font-bold text-ink-soft ltr-num whitespace-nowrap">{percent}%</span>
    </div>
  );
}

export default function StudioShell(props: StudioShellProps) {
  const router = useRouter();
  const studio = useLessonStudio();
  const { activeTab, navigatorOpen, toggleNavigator, dockId, toggleDock } = studio;
  // 🧭 حالة الطيّ — localStorage (قراءة واحدة عند التركيب).
  const [navCollapsed, setNavCollapsed] = useState(false);

  useEffect(() => {
    try {
      // مزامنة مع نظام خارجي (localStorage) — نفس نمط الحالة المحفوظة المعتمد.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setNavCollapsed(localStorage.getItem(NAV_COLLAPSED_KEY) === "1");
    } catch {
      /* تجاهل */
    }
  }, []);

  const toggleNavCollapsed = () => {
    setNavCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(NAV_COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        /* تجاهل */
      }
      return next;
    });
  };

  return (
    <div className="min-h-screen p-4 pb-28 sm:p-6 sm:pb-28 lg:pb-10 font-sans text-[var(--text)]" dir="rtl">
      <div className="mx-auto max-w-[1500px] space-y-4 2xl:max-w-[1800px]">
        {/* ─── الشريط العلوي البسيط: رجوع · الاسم (قابل للتعديل) · التقدم · الحفظ ─── */}
        <header className="flex items-center gap-2 sm:gap-3 flex-wrap rounded-2xl border border-[var(--border)] bg-[var(--card-primary)]/70 backdrop-blur-xl px-3 py-2.5">
          <button
            onClick={() => router.push("/dashboard")}
            className="btn btn-quiet text-xs px-3 py-2 min-h-[40px] shrink-0"
            title="رجوع للمادة"
          >
            ← رجوع للمادة
          </button>
          <EditableLessonTitle subject={props.subject} title={props.title} onRename={props.onRename} />
          <div className="flex items-center gap-3 ms-auto">
            <SavedIndicator />
            <LessonProgressBadge />
          </div>
        </header>

        {/* ─── مخطط رحلة الدرس + أزرار التنقّل والأدوات ─── */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex-1 min-w-[16rem]">
            <StudioTabsBar />
          </div>
          <button
            onClick={toggleNavigator}
            aria-pressed={navigatorOpen}
            className="btn btn-quiet text-xs px-3 py-2.5 min-h-[40px] shrink-0"
            title="أقسام الدرس والتقدّم"
          >
            🧭 التنقّل
          </button>
          <button
            onClick={() => toggleDock("tutor")}
            aria-pressed={dockId === "tutor"}
            className={`text-xs px-3 py-2.5 min-h-[40px] shrink-0 rounded-xl border font-bold transition ${
              dockId === "tutor" ? "bg-ink text-paper-2 border-ink" : "btn btn-quiet"
            }`}
            title="Magic — لوحة مقسومة جنب الشرح (ضغطة تانية تقفلها)"
          >
            ✨ اسأل Magic
          </button>
          <button
            onClick={() => toggleDock("tools")}
            aria-pressed={dockId === "tools"}
            className={`text-xs px-3 py-2.5 min-h-[40px] shrink-0 rounded-xl border font-bold transition ${
              dockId === "tools" ? "bg-ink text-paper-2 border-ink" : "btn btn-quiet"
            }`}
            title="أدوات المذاكرة — وقت الحاجة بس"
          >
            🧰 أدوات المذاكرة
          </button>
        </div>

        {/* ─── الصف الرئيسي: [عمود تنقّل حقيقي | محتوى] — مفيش أي fixed overlay ─── */}
        <div className="flex items-stretch gap-4">
          {/* 🧰 قائمة جانبية للأدوات (زي جوجل) — Magic · النوتة · السبورة · الأدوات */}
          <StudioSideRail />
          {/* الموبايل/التابلت (< lg): drawer من اليمين بـ overlay — زي ما هو */}
          {navigatorOpen && (
            <>
              <div className="lg:hidden fixed inset-0 z-[58] bg-ink/45" onClick={toggleNavigator} aria-hidden />
              <aside className="lg:hidden fixed top-0 right-0 bottom-0 z-[59] w-80 max-w-[85vw] overflow-y-auto bg-[var(--app-bg)] p-4 border-s border-[var(--border)]">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-[13px] font-bold text-ink">🧭 التنقّل في الدرس</span>
                  <button onClick={toggleNavigator} className="btn btn-quiet text-xs px-2.5 py-1.5" aria-label="إغلاق التنقّل">
                    ✕
                  </button>
                </div>
                <StudyNavigator planProgress={props.planProgress} />
              </aside>
            </>
          )}

          {/* الديسكتوب (lg+): عمود حقيقي في السيل — بياخد عرضًا من الصفحة (مش فوقها)،
              وبيطوى لشريط رفيع — الحالة في localStorage */}
          {navigatorOpen && (
            <aside
              className={
                navCollapsed
                  ? "hidden lg:flex lg:flex-col w-11 shrink-0 self-start sticky top-4 max-h-[calc(100dvh-2rem)] items-center rounded-2xl border border-[var(--border)] bg-[var(--card-primary)]/70 backdrop-blur-xl py-2"
                  : "hidden lg:flex lg:flex-col w-64 shrink-0 self-start sticky top-4 max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--card-primary)]/70 backdrop-blur-xl p-3.5"
              }
              aria-label="التنقّل في الدرس"
            >
              {navCollapsed ? (
                /* الشريط الرفيع: زر استعادة واحد */
                <button
                  onClick={toggleNavCollapsed}
                  className="btn btn-quiet text-[11px] px-1.5 py-2 w-full"
                  title="استعادة عمود التنقّل"
                  aria-label="استعادة عمود التنقّل"
                >
                  🧭<span aria-hidden className="mt-1 block text-[9px] text-ink-soft [writing-mode:vertical-rl]">التنقّل</span>
                </button>
              ) : (
                <>
                  <div className="flex items-center justify-between mb-2 shrink-0">
                    <span className="text-[12.5px] font-bold text-ink">🧭 التنقّل في الدرس</span>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={toggleNavCollapsed}
                        className="btn btn-quiet text-[11px] px-2 py-1"
                        title="اطوي العمود لشريط رفيع"
                        aria-label="طيّ عمود التنقّل"
                      >
                        ⇥
                      </button>
                      <button onClick={toggleNavigator} className="btn btn-quiet text-[11px] px-2 py-1" aria-label="إغلاق التنقّل">
                        ✕
                      </button>
                    </div>
                  </div>
                  <StudyNavigator planProgress={props.planProgress} />
                </>
              )}
            </aside>
          )}

          {/* ─── المحتوى + اللوحة المقسومة: صف واحد — اللوحة شمال والمحتوى يمين (RTL) ─── */}
          <main className="flex-1 min-w-0">
            <div className="flex items-stretch gap-3">
              {/* منطقة الخطوات — بتتقلص لما اللوحة تفتح (60/40)، ومخفية مؤقتًا في ملء الشاشة */}
              <div className={`flex-1 min-w-0 ${dockId && studio.dockFull ? "hidden" : ""}`}>
                {/* بطاقة الترحيب (أول مرة بس) — فوق منطقة الفهم */}
                <WelcomeTour />

                {/* ١ ابدأ الدرس — بطاقة تعريف (بتترندر لحالها) */}
                {activeTab === "start" && <StartTab />}

                <div className={activeTab === "learn" ? "" : "hidden"}>
                  <LearnTab
                    dayId={props.dayId}
                    topic={props.topic}
                    subject={props.quizSubject}
                    edu={props.edu}
                    learningStyle={props.learningStyle}
                    onLearningStyleChange={props.onLearningStyleChange}
                    videoSectionOpen={studio.videoSectionOpen}
                  />
                </div>
                <div className={activeTab === "whiteboard" ? "" : "hidden"}>
                  <WhiteboardSection dayId={props.dayId} topic={props.topic} />
                </div>
                <div className={activeTab === "notes" ? "" : "hidden"}>
                  <NotesTab />
                </div>
                <div className={activeTab === "practice" ? "" : "hidden"}>
                  <PracticeLabTab
                    dayId={props.dayId}
                    topic={props.topic}
                    subject={props.quizSubject}
                    description={props.quizDescription}
                    xpReward={props.xpReward}
                    isCompleted={props.isCompleted}
                    onComplete={props.onComplete}
                    nextDayId={props.nextDayId}
                    dayNumber={props.dayNumber}
                    onCelebrationToggle={props.onCelebrationToggle}
                    examHref={props.examHref}
                  />
                </div>
                <div className={activeTab === "finish" ? "" : "hidden"}>
                  <FinishTab
                    dayId={props.dayId}
                    topic={props.topic}
                  />
                </div>
                {/* تاب tutor القديم (resume قديم) — المساعد بقى لوحة: نعرض Learn بدل فراغ */}
                <div className={activeTab === "tutor" ? "" : "hidden"}>
                  <div className="sheet-card p-5 sm:p-6 space-y-3 text-center">
                    <p className="text-[13px] font-bold text-ink">Magic بقى لوحة مقسومة جنب الشرح ✨</p>
                    <button onClick={() => studio.openDock("tutor")} className="btn btn-marker text-xs px-4 py-2.5">
                      افتح Magic
                    </button>
                  </div>
                </div>
              </div>

              {/* اللوحات المقسومة (Magic/النوتة/أدوات المذاكرة) — جوه السيل، المحتوى مايتغطيش */}
              {dockId && <TutorPanel />}
              {dockId === "notebook" && <NotebookPanel />}
              {dockId && <StudyToolsDock specToolsCtx={props.specToolsCtx} />}
            </div>
          </main>
        </div>

        {props.feedback}
      </div>

      {/* ─── الطبقات: الميني بلاير + الشات الواحد + Bottom Bar (الموبايل) + جلسة المذاكرة ─── */}
      <MiniVideoPlayer />
      <StudyWithMe />
      <TutorChatHost />
      <StudioBottomBar />
    </div>
  );
}

export type { ResourceLink };
