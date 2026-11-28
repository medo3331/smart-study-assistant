"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { LessonProgressPanel } from "../../components/LessonProgressPanel";
import {
  extractWeakFromCheckpoints,
  extractWeakQuestions,
  mergeWeakPoints,
  MAX_WEAK_POINTS,
  type CheckpointLite,
  type QuizAttemptLite,
} from "@/lib/lesson/weaknesses";
import { dueCount, readSrsState, cardKey } from "@/lib/lesson/srs";
import { readFlashcards } from "@/lib/lesson/flashcards";
import { useLessonStudio, type StudioTab } from "../LessonStudioProvider";

/* ==========================================================================
   StudyNavigator (P1-4) — أداة التنقل الدائمة:
   أقسام الدرس (extractOutline) + حالتها + Smart Resume (localStorage)
   + نقاط الدرس (بيانات LessonProgressPanel الموجودة)
   + 📉 نقاط التحسين من نتايج اختبار الدرس (P5 — lesson_quiz_attempts،
     حساب نقّي على الكلاينت بدون endpoint جديد).
   صفر نداء شبكة للتنقل نفسه — كل حاجة من الحالة المحلية.
   ========================================================================== */

const TAB_LABELS: Record<StudioTab, string> = {
  learn: "الشرح",
  video: "الفيديو",
  notes: "النوتة",
  practice: "التطبيق",
  tutor: "مساعد الدرس",
};

export default function StudyNavigator({
  planProgress,
}: {
  planProgress: { completed: number; total: number } | null;
}) {
  const { lesson, outline, currentSectionId, setCurrentSectionId, setActiveTab, progress, savedVideo } = useLessonStudio();

  const overallPercent =
    planProgress && planProgress.total > 0
      ? Math.round((planProgress.completed / planProgress.total) * 100)
      : 0;

  /** «كمّل من حيث وقفت»: رجوع لآخر تاب + آخر قسم (scroll بعد التبديل). */
  const handleResume = () => {
    const tab = progress.lastTab ?? "learn";
    setActiveTab(tab);
    if (progress.lastSectionId) {
      const sectionId = progress.lastSectionId;
      // مهلة قصيرة — العنصر بيبقى موجود في تاب Learn (keep-mounted) فالscroll بيلاقيه.
      setTimeout(() => {
        document.getElementById(sectionId)?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 350);
    }
  };

  const jumpToSection = (sectionId: string) => {
    setCurrentSectionId(sectionId);
    setActiveTab("learn");
    setTimeout(() => {
      document.getElementById(sectionId)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 350);
  };

  /** ⏱️ من القسم للفيديو (P3): فتح الفيديو عند توقيت القسم — رابط &t= بدون enablejsapi. */
  const watchSectionInVideo = (videoT: number) => {
    if (!savedVideo) return;
    window.open(`${savedVideo.watchUrl}&t=${videoT}s`, "_blank", "noopener,noreferrer");
  };

  const hasResume = Boolean(progress.updatedAt && (progress.lastTab || progress.lastSectionId));

  // ── 📉 نقاط التحسين (P5 + Checkpoints): أسئلة غلطت في آخر محاولات الاختبار
  //    + أسئلة الأقسام اللي إجابتها غلط — مدموجين من غير تكرار.
  const [weakPoints, setWeakPoints] = useState<string[]>([]);
  // 🔁 عداد المراجعة المتباعدة (SRS): كروت مستحقة النهاردة.
  const [srsDue, setSrsDue] = useState(0);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const supabase = createClient();
        const [attemptsResult, contentResult] = await Promise.all([
          supabase
            .from("lesson_quiz_attempts")
            .select("questions, answers")
            .eq("day_id", lesson.dayId)
            .not("answers", "is", null)
            .order("created_at", { ascending: false })
            .limit(5),
          // checkpoints (أسئلة الأقسام وإجاباتها) + srs (حالة المراجعة) + الكروت — صف واحد.
          supabase
            .from("lesson_content")
            .select("checkpoints, srs, questions")
            .eq("user_id", (await supabase.auth.getUser()).data.user?.id ?? "")
            .eq("day_id", lesson.dayId)
            .maybeSingle(),
        ]);
        if (cancelled) return;

        const quizWeak = extractWeakQuestions((attemptsResult.data ?? []) as unknown as QuizAttemptLite[], MAX_WEAK_POINTS);
        const contentRow = contentResult.data;
        const cpItems = Array.isArray((contentRow?.checkpoints as { items?: unknown })?.items)
          ? ((contentRow!.checkpoints as { items: CheckpointLite[] }).items ?? [])
          : [];
        const checkpointWeak = extractWeakFromCheckpoints(cpItems, MAX_WEAK_POINTS);
        setWeakPoints(mergeWeakPoints([quizWeak, checkpointWeak], MAX_WEAK_POINTS));

        // 🔁 عداد المستحقات — من الكروت المخزّنة + حالة SRS (حساب نقّي على الكلاينت).
        const cards = readFlashcards(contentRow?.questions);
        if (cards.length > 0) {
          const srsState = readSrsState(contentRow?.srs);
          setSrsDue(dueCount(cards.map((card) => cardKey(card.front)), srsState, new Date()));
        } else {
          setSrsDue(0);
        }
      } catch {
        // التحليل ميزة إضافية — فشله صامت.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [lesson.dayId]);

  return (
    <div className="space-y-3" dir="rtl">
      {/* ─── Smart Resume: كمّل من حيث وقفت ─── */}
      {hasResume && (
        <div className="rounded-2xl border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--accent)_8%,transparent)] p-3.5 space-y-2">
          <p className="eyebrow eyebrow-flush mb-0">كمّل من حيث وقفت</p>
          {progress.lastTab && (
            <p className="text-[12px] text-ink leading-relaxed">
              آخر موضع: تاب «{TAB_LABELS[progress.lastTab]}»
              {progress.lastSectionId ? ` — قسم ${progress.lastSectionId.replace(/^sec-\d+-/, "")}` : ""}
            </p>
          )}
          <button onClick={handleResume} className="btn btn-marker text-xs px-3.5 py-2 w-full">
            كمّل من نفس الموضع
          </button>
        </div>
      )}

      {/* ─── نقاط الدرس — لوحة التقدّم الموجودة (الـ Navigator ورثتها) ─── */}
      <LessonProgressPanel
        percent={overallPercent}
        xpReward={lesson.xpReward}
        sections={[
          { label: "الشرح", state: currentSectionId ? "done" : "current" },
          { label: "محادثة الدرس", state: "todo" },
          { label: "موارد الدرس", state: "todo" },
          {
            label: lesson.isCompleted ? "الاختبار — مكتمل ✓" : "الاختبار القصير",
            state: lesson.isCompleted ? "done" : "todo",
          },
        ]}
      />

      {/* ── 📉 نقاط التحسين (P5 + Checkpoints) — أسئلة غلطت في الاختبار أو أسئلة الأقسام ── */}
      {weakPoints.length > 0 && (
        <div className="rounded-2xl border border-[color-mix(in_srgb,var(--redpen)_35%,transparent)] bg-[color-mix(in_srgb,var(--redpen)_6%,transparent)] p-3.5 space-y-2">
          <p className="eyebrow eyebrow-flush mb-0">نقاط تحسين — من اختباراتك وأسئلة الأقسام</p>
          <ul className="space-y-1.5">
            {weakPoints.map((point, i) => (
              <li key={i} className="text-[11.5px] text-ink leading-relaxed flex gap-1.5">
                <span aria-hidden className="shrink-0">•</span>
                <span>{point}</span>
              </li>
            ))}
          </ul>
          <button
            onClick={() => setActiveTab("practice")}
            className="btn btn-quiet text-[11px] px-2.5 py-1.5 w-full"
          >
            راجعها في تاب التطبيق
          </button>
        </div>
      )}

      {/* ── 🔁 المراجعة المتباعدة (SRS) — عداد الكروت المستحقة النهاردة ── */}
      {srsDue > 0 && (
        <div className="rounded-2xl border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--accent)_8%,transparent)] p-3.5 space-y-2">
          <p className="eyebrow eyebrow-flush mb-0">مراجعة متباعدة</p>
          <p className="text-[12px] text-ink leading-relaxed">
            عندك <span className="font-bold">{srsDue}</span> كارت مستحقين النهاردة.
          </p>
          <button onClick={() => setActiveTab("practice")} className="btn btn-marker text-xs px-3.5 py-2 w-full">
            ابدأ المراجعة
          </button>
        </div>
      )}

      {/* ─── أقسام الدرس ─── */}
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--card-primary)]/70 p-3.5">
        <p className="eyebrow eyebrow-flush mb-2">أقسام الدرس</p>
        {outline.length === 0 ? (
          <p className="text-[11.5px] text-ink-soft leading-relaxed">
            الأقسام بتظهر هنا بعد ما الشرح يتجهّز في تاب «الشرح».
          </p>
        ) : (
          <ul className="space-y-0.5">
            {outline.map((section) => {
              const current = currentSectionId === section.id;
              return (
                <li key={section.id}>
                  <button
                    onClick={() => jumpToSection(section.id)}
                    aria-current={current ? "true" : undefined}
                    className={`w-full text-right rounded-lg px-2.5 py-1.5 text-[12px] transition flex items-center gap-2 ${
                      current
                        ? "font-bold text-ink bg-[var(--card-secondary)] border border-[color-mix(in_srgb,var(--accent)_35%,transparent)]"
                        : "text-ink-soft hover:text-ink hover:bg-[var(--card-secondary)]"
                    }`}
                  >
                    <span
                      aria-hidden
                      className={`h-1.5 w-1.5 rounded-full shrink-0 ${current ? "bg-[var(--accent)]" : "bg-[var(--border)]"}`}
                    />
                    <span className="truncate">{section.heading}</span>
                    {/* ⏱️ من القسم للفيديو (P3) — لو القسم متحاذى مع توقيت في الفيديو المحفوظ */}
                    {savedVideo && typeof section.videoT === "number" && section.videoT != null && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          watchSectionInVideo(section.videoT as number);
                        }}
                        title="افتح الفيديو عند بداية القسم ده"
                        className="ms-auto shrink-0 text-[10px] px-1.5 py-0.5 rounded-[5px] border border-[var(--border)] text-ink-soft hover:text-ink transition tnum"
                      >
                        ⏱ {Math.floor(section.videoT / 60)}:{String(section.videoT % 60).padStart(2, "0")}
                      </button>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
