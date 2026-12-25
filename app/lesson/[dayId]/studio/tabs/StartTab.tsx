"use client";

import { useLessonStudio, type StudioTab } from "../LessonStudioProvider";
import { estimateLessonMinutes } from "@/lib/lesson/lesson-progress";

/* ==========================================================================
   StartTab — خطوة ١ «ابدأ الدرس» (جولة Lesson Experience Redesign):
   بطاقة تعريف واحدة: اسم الدرس وأهدافه (من topic/description) + الوقت المتوقع
   (تقدير محلي بسيط من الشرائح/الأقسام — بدون AI) + زر «يلا نبدأ الفهم ⇒».
   مفيش ميزات جديدة — إعادة توزيع للمعلومة اللي كانت في الهيرو القديم.
   ========================================================================== */

export default function StartTab() {
  const { lesson, outline, unitsTotal, progress, setActiveTab, lessonCompletion } = useLessonStudio();

  // ⏱️ تقدير الوقت: شرائح المادة (لو مرفوعة) أو أقسام الشرح — حساب محلي.
  const sectionsCount = outline.length;
  const minutes = estimateLessonMinutes({
    unitsTotal: unitsTotal || Math.max(sectionsCount, 0),
    sectionsCount,
  });

  const hasDescription = Boolean(lesson.description?.trim());
  const hasResume = Boolean(progress.updatedAt && (progress.lastTab || progress.lastSectionId));

  return (
    <div dir="rtl" className="space-y-5">
      <div className="sheet-card p-6 sm:p-8 space-y-4">
        <div className="space-y-2">
          {lesson.subject && (
            <span className="tag tag-quiet inline-block">{lesson.subject}</span>
          )}
          <h1 className="h2 text-[20px] sm:text-[24px] leading-relaxed">{lesson.topic || lesson.title}</h1>
          {lessonCompletion && (
            <span className="tag tag-quiet">درس مكتمل 🎉 — تقدر تراجع في أي وقت</span>
          )}
        </div>

        {/* 🎯 أهداف الدرس — من وصف الدرس الموجود (description) */}
        <div className="rounded-[var(--r-sm)] border border-rule bg-paper-2 p-4 space-y-2">
          <p className="eyebrow eyebrow-flush mb-0">أهداف الدرس</p>
          {hasDescription ? (
            <p className="text-[13px] text-ink leading-loose whitespace-pre-wrap">{lesson.description}</p>
          ) : (
            <p className="text-[12px] text-ink-soft leading-relaxed">
              مفيش أهداف مكتوبة للدرس ده — ابدأ الفهم وهتطلعلك الأهداف من الشرح.
            </p>
          )}
        </div>

        {/* ⏱️ الوقت المتوقع — تقدير بسيط محلي من الشرائح/الأقسام */}
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-ink-soft">
          <span className="tag tag-quiet">⏱️ الوقت المتوقع: حوالي {minutes} دقيقة</span>
          {unitsTotal > 0 && <span className="tag tag-quiet">📄 {unitsTotal} شريحة</span>}
          {lesson.xpReward > 0 && <span className="tag tag-quiet">⚡ +{lesson.xpReward} XP</span>}
        </div>

        {/* ⏯️ كمّل من حيث وقفت — لو فيه موضع محفوظ */}
        {hasResume && progress.lastTab && progress.lastTab !== "start" && (
          <div className="rounded-[var(--r-sm)] border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--accent)_8%,transparent)] p-3.5">
            <p className="text-[12px] text-ink leading-relaxed mb-2">سبت الدرس من قبل — تقدر تكمل من نفس الموضع.</p>
            <button onClick={() => setActiveTab(progress.lastTab as StudioTab)} className="btn btn-quiet text-xs px-3.5 py-2 min-h-[40px]">
              كمّل من حيث وقفت
            </button>
          </div>
        )}

        {/* ▶️ CTA الرحلة */}
        <button
          onClick={() => setActiveTab("learn")}
          className="btn btn-marker text-sm w-full sm:w-auto min-h-[44px] px-6"
          title="افتح خطوة الفهم"
        >
          يلا نبدأ الفهم ⇐
        </button>
      </div>
    </div>
  );
}
