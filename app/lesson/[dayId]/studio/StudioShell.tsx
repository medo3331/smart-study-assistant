"use client";

import React, { useEffect, useState } from "react";
import { Reveal } from "../components/LessonChrome";
import { LessonBreadcrumb, LessonUnitProgress } from "../components/LessonBreadcrumb";
import { LessonHero } from "../components/LessonHero";
import type { SpecializationContext } from "@/lib/education/specialization";
import { useLessonStudio } from "./LessonStudioProvider";
import { StudioBottomBar, StudioTabsBar } from "./StudioTabs";
import StudyNavigator from "./navigator/StudyNavigator";
import LearnTab, { type LearningStyle, type ResourceLink } from "./tabs/LearnTab";
import VideoCenterTab from "./tabs/VideoCenterTab";
import NotesTab from "./tabs/NotesTab";
import PracticeLabTab from "./tabs/PracticeLabTab";
import FinishTab from "./tabs/FinishTab";
import TutorPanel, { TutorChatHost } from "./tools/TutorPanel";
import NotebookPanel from "./tools/NotebookPanel";
import MiniVideoPlayer from "./video/MiniVideoPlayer";
import StudyWithMe from "./tools/StudyWithMe";

/* ==========================================================================
   StudioShell — تخطيط الـ Studio («شاشة واحدة، طبقة واحدة» — إلغاء التراكب):
   Grid حقيقي: [عمود تنقّل ثابت | محتوى] — الـ Navigator aside حقيقي في السيل
   (مش fixed overlay) على يمين المحتوى في RTL، عرض w-64 مع زر طي (شريط رفيع،
   الحالة في localStorage). على الموبايل (< lg): drawer بـ overlay زي ما هو.
   المحتوى هو البطل: التاب النشط بياخد المنطقة كاملة — اللوحات (المساعد/النوتة)
   لوحات Dock مقسومة 60/40 بيتقلص معاها المحتوى — مفيش أي fixed فوقه ديسكتوب.
   التابات keep-mounted بـ CSS `hidden` — مش unmount — عشان الـ state مايتمسش.
   الموبايل: تابات علوية + Bottom Action Bar + اللوحات bottom sheets.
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
  ctaState: "start" | "continue" | "review";
  isSaved: boolean;
  onToggleSave: () => void;
  isFavorite: boolean;
  onToggleFavorite: () => void;
  onShare: () => void;
  /** ✏️ إعادة تسمية الدرس (مطلب 3) — study_days per-user: تحديث مباشر على title/topic. */
  onRename?: (newTitle: string) => Promise<boolean>;
  examHref?: string;
  unitDays: { day_number: number; is_completed: boolean }[];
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
  resourceLinks: ResourceLink[];
  onResourceLinksChange: (links: ResourceLink[]) => void;
  specToolsCtx: SpecializationContext;
  feedback: React.ReactNode;
}

export default function StudioShell(props: StudioShellProps) {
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
    <div className="min-h-screen p-4 pb-28 sm:p-6 sm:pb-28 lg:pb-10 md:p-10 font-sans text-[var(--text)]" dir="rtl">
      <div className="mx-auto max-w-[1500px] space-y-5">
        {/* ─── فاتحة الصفحة: مسار التنقل ─── */}
        <Reveal index={0}>
          <LessonBreadcrumb subject={props.subject} title={props.title} />
        </Reveal>

        {/* ─── تقدّم الوحدة المجزّأ ─── */}
        {props.unitDays.length > 0 && (
          <Reveal index={1}>
            <LessonUnitProgress days={props.unitDays} currentDayNumber={props.dayNumber} />
          </Reveal>
        )}

        {/* ─── هيرو الدرس — CTA بيبدّل لتاب Learn بدل scroll ─── */}
        <Reveal index={2}>
          <LessonHero
            subject={props.subject}
            title={props.title}
            description={props.description}
            xpReward={props.xpReward}
            state={props.ctaState}
            onStart={() => studio.setActiveTab("learn")}
            isSaved={props.isSaved}
            onToggleSave={props.onToggleSave}
            isFavorite={props.isFavorite}
            onToggleFavorite={props.onToggleFavorite}
            onShare={props.onShare}
            examHref={props.examHref}
            onRename={props.onRename}
          />
        </Reveal>

        {/* ─── شريط الرأس: التابات + أزرار اللوحات والتنقّل (الزر النشط واضح) ─── */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex-1 min-w-[16rem]">
            <StudioTabsBar />
          </div>
          <button
            onClick={() => toggleDock("tutor")}
            aria-pressed={dockId === "tutor"}
            className={`text-xs px-3 py-2.5 shrink-0 rounded-xl border font-bold transition ${
              dockId === "tutor"
                ? "bg-ink text-paper-2 border-ink"
                : "btn btn-quiet"
            }`}
            title="المساعد — لوحة مقسومة جنب الشرح (ضغطة تانية تقفلها)"
          >
            💬 المساعد
          </button>
          <button
            onClick={() => toggleDock("notebook")}
            aria-pressed={dockId === "notebook"}
            className={`text-xs px-3 py-2.5 shrink-0 rounded-xl border font-bold transition ${
              dockId === "notebook"
                ? "bg-ink text-paper-2 border-ink"
                : "btn btn-quiet"
            }`}
            title="النوتة — لوحة مقسومة جنب الشرح (ضغطة تانية تقفلها)"
          >
            📝 النوتة
          </button>
          <button
            onClick={toggleNavigator}
            aria-pressed={navigatorOpen}
            className="btn btn-quiet text-xs px-3 py-2.5 shrink-0"
            title="أقسام الدرس والتقدّم"
          >
            🧭 الدرس
          </button>
        </div>

        {/* ─── الصف الرئيسي: [عمود تنقّل حقيقي | محتوى] — مفيش أي fixed overlay ─── */}
        <div className="flex items-stretch gap-4">
          {/* الموبايل (< lg): drawer من اليمين بـ overlay — زي ما هو */}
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
              {/* منطقة التابات — بتتقلص لما اللوحة تفتح (60/40)، ومخفية مؤقتًا في ملء الشاشة */}
              <div className={`flex-1 min-w-0 ${dockId && studio.dockFull ? "hidden" : ""}`}>
                <div className={activeTab === "learn" ? "" : "hidden"}>
                  <LearnTab
                    dayId={props.dayId}
                    topic={props.topic}
                    subject={props.quizSubject}
                    edu={props.edu}
                    learningStyle={props.learningStyle}
                    onLearningStyleChange={props.onLearningStyleChange}
                    resourceLinks={props.resourceLinks}
                    onResourceLinksChange={props.onResourceLinksChange}
                    specToolsCtx={props.specToolsCtx}
                  />
                </div>
                <div className={activeTab === "video" ? "" : "hidden"}>
                  <VideoCenterTab subject={props.quizSubject} topic={props.topic} learningStyle={props.learningStyle} />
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
                    <p className="text-[13px] font-bold text-ink">المساعد بقى لوحة مقسومة جنب الشرح 💬</p>
                    <button onClick={() => studio.openDock("tutor")} className="btn btn-marker text-xs px-4 py-2.5">
                      افتح المساعد
                    </button>
                  </div>
                </div>
              </div>

              {/* اللوحة المقسومة (المساعد/النوتة) — جوه السيل، المحتوى مايتغطيش */}
              {dockId && <TutorPanel />}
              {dockId === "notebook" && <NotebookPanel />}
            </div>
          </main>
        </div>

        {props.feedback}
      </div>

      {/* ─── الطبقات: الميني بلاير + الشات الواحد + Bottom Bar (الموبايل) ─── */}
      <MiniVideoPlayer />
      <StudyWithMe />
      <TutorChatHost />
      <StudioBottomBar />
    </div>
  );
}
