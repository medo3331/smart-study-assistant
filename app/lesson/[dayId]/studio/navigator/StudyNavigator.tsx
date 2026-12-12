"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { LessonProgressPanel } from "../../components/LessonProgressPanel";
import {
  extractWeakFromCheckpoints,
  extractWeakQuestions,
  mergeWeakPoints,
  MAX_WEAK_POINTS,
  type QuizAttemptLite,
} from "@/lib/lesson/weaknesses";
import { readCheckpoints } from "@/lib/lesson/checkpoints";
import { dueCount, readSrsState, cardKey } from "@/lib/lesson/srs";
import { readFlashcards } from "@/lib/lesson/flashcards";
import {
  isSectionBookmarked,
  readBookmarks,
  type LessonBookmark,
} from "@/lib/lesson/bookmarks";
import {
  buildKnowledgeMap,
  suggestStep,
  type KnowledgeMapSection,
  type SuggestedStep,
} from "@/lib/lesson/knowledge-map";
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
  start: "ابدأ الدرس",
  learn: "افهم",
  whiteboard: "السبورة",
  video: "فيديو الدرس",
  notes: "سجّل ملاحظاتك",
  practice: "اختبر فهمك",
  finish: "أنهِ الدرس",
  tutor: "اسأل Magic",
};

export default function StudyNavigator({
  planProgress,
}: {
  planProgress: { completed: number; total: number } | null;
}) {
  const { lesson, outline, currentSectionId, setCurrentSectionId, setActiveTab, progress, savedVideo, requestExamMode, toggleNavigator } = useLessonStudio();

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

  /** 🔖 toggle ماركر القسم — تحديث محلي فوري + حفظ best-effort عبر /api/lesson-content. */
  const toggleSectionBookmark = (section: { id: string; heading: string; videoT?: number | null }) => {
    const existing = bookmarks.find((bookmark) => bookmark.sectionId === section.id);
    if (existing) {
      setBookmarks((prev) => prev.filter((bookmark) => bookmark.id !== existing.id));
      void fetch("/api/lesson-content", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dayId: lesson.dayId, action: "remove_bookmark", bookmarkId: existing.id }),
      }).catch(() => {
        /* best-effort */
      });
      return;
    }
    const optimistic: LessonBookmark = {
      id: `bm-local-${++bookmarkLocalSeqRef.current}`,
      kind: section.videoT != null ? "video" : "section",
      sectionId: section.id,
      heading: section.heading,
      videoT: section.videoT ?? null,
      createdAt: new Date().toISOString(),
    };
    setBookmarks((prev) => [...prev, optimistic]);
    void fetch("/api/lesson-content", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        dayId: lesson.dayId,
        action: "add_bookmark",
        bookmark: { sectionId: section.id, heading: section.heading, videoT: section.videoT ?? null },
      }),
    })
      .then((r) => r.json().catch(() => null))
      .then((d) => {
        // السيرفر هو مصدر الحقيقة (معرّفات نهائية) — القائمة المصدّقة بتتفوّق.
        if (d?.ok && Array.isArray(d.bookmarks)) setBookmarks(d.bookmarks as LessonBookmark[]);
      })
      .catch(() => {
        /* best-effort */
      });
  };

  /** حذف ماركر من القائمة. */
  const deleteBookmark = (id: string) => {
    setBookmarks((prev) => prev.filter((bookmark) => bookmark.id !== id));
    void fetch("/api/lesson-content", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dayId: lesson.dayId, action: "remove_bookmark", bookmarkId: id }),
    }).catch(() => {
      /* best-effort */
    });
  };

  const hasResume = Boolean(progress.updatedAt && (progress.lastTab || progress.lastSectionId));

  // ── 📉 نقاط التحسين (P5 + Checkpoints): أسئلة غلطت في آخر محاولات الاختبار
  //    + أسئلة الأقسام اللي إجابتها غلط — مدموجين من غير تكرار.
  const [weakPoints, setWeakPoints] = useState<string[]>([]);
  // 🔁 عداد المراجعة الذكية (SRS): كروت مستحقة النهاردة.
  const [srsDue, setSrsDue] = useState(0);
  // 🔖 ماركرات الطالب (Bookmarks) — من GET الدرس (صف واحد مع الباقي).
  const [bookmarks, setBookmarks] = useState<LessonBookmark[]>([]);
  // مُعرّفات الماركرات المحلية المؤقتة (السيرفر بيرجّع المعرّف النهائي بعد الحفظ).
  const bookmarkLocalSeqRef = useRef(0);
  // 🗺️ خريطة المعرفة — إجابات أسئلة الأقسام + هل فيه ضعف اختبار.
  const [mapCheckpoints, setMapCheckpoints] = useState<{ sectionId: string; answer: number | null; correctIndex: number }[]>([]);
  const [hasQuizWeakness, setHasQuizWeakness] = useState(false);

  /** 🗺️ خريطة الأقسام بحالتها + الخطوة المقترحة — حساب نقّي (بدون نداءات). */
  const knowledgeMap = useMemo<{ sections: KnowledgeMapSection[]; suggested: SuggestedStep }>(
    () =>
      buildKnowledgeMap(
        outline.map((s) => ({ id: s.id, heading: s.heading })),
        mapCheckpoints
      ),
    [outline, mapCheckpoints]
  );
  const knowledgeMapWithQuiz = useMemo<{ sections: KnowledgeMapSection[]; suggested: SuggestedStep }>(
    () => ({
      sections: knowledgeMap.sections,
      suggested: suggestStep(knowledgeMap.sections, hasQuizWeakness),
    }),
    [knowledgeMap, hasQuizWeakness]
  );
  const statusBySectionId = useMemo(() => {
    const map = new Map<string, KnowledgeMapSection["status"]>();
    for (const item of knowledgeMapWithQuiz.sections) map.set(item.sectionId, item.status);
    return map;
  }, [knowledgeMapWithQuiz]);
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
          // checkpoints (أسئلة الأقسام وإجاباتها) + srs (حالة المراجعة) + bookmarks + الكروت — صف واحد.
          supabase
            .from("lesson_content")
            .select("checkpoints, srs, questions, bookmarks")
            .eq("user_id", (await supabase.auth.getUser()).data.user?.id ?? "")
            .eq("day_id", lesson.dayId)
            .maybeSingle(),
        ]);
        if (cancelled) return;

        const quizWeak = extractWeakQuestions((attemptsResult.data ?? []) as unknown as QuizAttemptLite[], MAX_WEAK_POINTS);
        const contentRow = contentResult.data;
        const cpItems = readCheckpoints(contentRow?.checkpoints);
        const checkpointWeak = extractWeakFromCheckpoints(cpItems, MAX_WEAK_POINTS);
        setWeakPoints(mergeWeakPoints([quizWeak, checkpointWeak], MAX_WEAK_POINTS));
        setHasQuizWeakness(quizWeak.length > 0);
        // 🗺️ بيانات خريطة المعرفة — إجابات أسئلة الأقسام (آخر إجابة تحكم).
        setMapCheckpoints(cpItems.map((cp) => ({ sectionId: cp.sectionId, answer: cp.answer, correctIndex: cp.correctIndex })));

        // 🔁 عداد المستحقات — من الكروت المخزّنة + حالة SRS (حساب نقّي على الكلاينت).
        const cards = readFlashcards(contentRow?.questions);
        if (cards.length > 0) {
          const srsState = readSrsState(contentRow?.srs);
          setSrsDue(dueCount(cards.map((card) => cardKey(card.front)), srsState, new Date()));
        } else {
          setSrsDue(0);
        }

        // 🔖 ماركرات الطالب — من نفس الصف (بدون نداء إضافي).
        setBookmarks(readBookmarks(contentRow?.bookmarks));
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
              آخر موضع: خطوة «{TAB_LABELS[progress.lastTab]}»
              {progress.lastSectionId ? ` — قسم ${progress.lastSectionId.replace(/^sec-\d+-/, "")}` : ""}
            </p>
          )}
          <button onClick={handleResume} className="btn btn-marker text-xs px-3.5 py-2 w-full">
            كمّل من نفس الموضع
          </button>
        </div>
      )}

      {/* ─── 🗺️ الخطوة المقترحة (Personal Learning Path) — من إجابات الأقسام ونقاط الاختبار ─── */}
      {outline.length > 0 && (() => {
        const suggested = knowledgeMapWithQuiz.suggested;
        return (
          <div className="rounded-2xl border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--accent)_8%,transparent)] p-3.5 space-y-2">
            <p className="eyebrow eyebrow-flush mb-0">الخطوة المقترحة</p>
            <p className="text-[12px] text-ink leading-relaxed">
              {suggested.type === "section" ? (
                <>
                  <span className="font-bold">{suggested.heading}</span> — {suggested.reason}
                </>
              ) : (
                suggested.reason
              )}
            </p>
            {suggested.type === "section" && (
              <button
                onClick={() => jumpToSection(suggested.sectionId)}
                className="btn btn-marker text-xs px-3.5 py-2 w-full"
              >
                ابدأ من القسم ده
              </button>
            )}
            {suggested.type === "practice" && (
              <button onClick={() => setActiveTab("practice")} className="btn btn-marker text-xs px-3.5 py-2 w-full">
                روح لخطوة اختبر فهمك
              </button>
            )}
          </div>
        );
      })()}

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
            راجعها في خطوة اختبر فهمك
          </button>
        </div>
      )}

      {/* ── 🔁 المراجعة الذكية (SRS) — عداد الكروت المستحقة النهاردة ── */}
      {srsDue > 0 && (
        <div className="rounded-2xl border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--accent)_8%,transparent)] p-3.5 space-y-2">
          <p className="eyebrow eyebrow-flush mb-0">مراجعة ذكية</p>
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
            الأقسام بتظهر هنا بعد ما الشرح يتجهّز في خطوة «افهم».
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
                    {/* 🗺️ حالة القسم: 🟢 فاهم · 🟡 محتاج مراجعة · ⚪ لسه */}
                    <span aria-hidden className="shrink-0 text-[10px] leading-none">
                      {statusBySectionId.get(section.id) === "mastered"
                        ? "🟢"
                        : statusBySectionId.get(section.id) === "review"
                          ? "🟡"
                          : "⚪"}
                    </span>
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
                    {/* 🔖 علّم/شيل علّمة القسم — الحفظ في lesson_content.bookmarks */}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSectionBookmark(section);
                      }}
                      title={isSectionBookmarked(bookmarks, section.id) ? "شيل العلّمة" : "علّم القسم ده (Bookmark)"}
                      aria-pressed={isSectionBookmarked(bookmarks, section.id)}
                      className={`shrink-0 text-[10px] px-1.5 py-0.5 rounded-[5px] border transition ${
                        isSectionBookmarked(bookmarks, section.id)
                          ? "border-[var(--accent)] text-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_10%,transparent)]"
                          : "border-[var(--border)] text-ink-soft hover:text-ink"
                      } ${savedVideo && typeof section.videoT === "number" && section.videoT != null ? "" : "ms-auto"}`}
                    >
                      🔖
                    </button>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* ─── 🎓 وضع الامتحان — مراجعة امتحانية من المحتوى المخزّن ─── */}
      <button
        onClick={() => {
          requestExamMode();
          toggleNavigator();
        }}
        className="btn btn-quiet text-xs px-3.5 py-2 w-full"
        title="ملخص مراجعة الامتحان + نقاط ضعفك + اختبار تجريبي (10 أسئلة) بمؤقت"
      >
        🎓 وضع الامتحان
      </button>

      {/* ─── 🔖 الماركرات المحفوظة — أقسام ونقاط فيديو علّمها الطالب ─── */}
      {bookmarks.length > 0 && (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--card-primary)]/70 p-3.5 space-y-1.5">
          <p className="eyebrow eyebrow-flush mb-1">🔖 الماركرات ({bookmarks.length})</p>
          <ul className="space-y-0.5">
            {bookmarks.map((bookmark) => (
              <li key={bookmark.id} className="flex items-center gap-1.5 rounded-lg px-2 py-1 hover:bg-[var(--card-secondary)] transition">
                <button
                  onClick={() => {
                    if (bookmark.videoT != null && savedVideo) {
                      watchSectionInVideo(bookmark.videoT);
                    } else {
                      jumpToSection(bookmark.sectionId);
                    }
                  }}
                  className="flex-1 min-w-0 text-right text-[12px] text-ink truncate"
                  title={bookmark.videoT != null && savedVideo ? "افتح الفيديو عند الماركر" : "روح للقسم"}
                >
                  {bookmark.videoT != null && savedVideo ? "▶ " : "§ "}
                  {bookmark.heading}
                </button>
                <button
                  onClick={() => deleteBookmark(bookmark.id)}
                  aria-label={`شيل ماركر ${bookmark.heading}`}
                  className="shrink-0 text-[10px] text-ink-soft hover:text-redpen px-1.5 py-0.5 rounded-[5px] transition"
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
