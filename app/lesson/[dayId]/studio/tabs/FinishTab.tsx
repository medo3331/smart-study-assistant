"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import LessonQuiz from "../practice/LessonQuiz";
import { useLessonStudio } from "../LessonStudioProvider";
import { readLessonCompletion } from "@/lib/lesson/completion";
import { readSourceMaterial } from "@/lib/lesson/source-material";
import { isUnitEntryStale, readUnitExplanations } from "@/lib/lesson/unit-explanations";
import { readCheckpoints } from "@/lib/lesson/checkpoints";
import { readFlashcards } from "@/lib/lesson/flashcards";
import { cardKey, dueCount, readSrsState } from "@/lib/lesson/srs";
import { readUnitsDone } from "@/lib/lesson/units-done";

/* ==========================================================================
   FinishTab — تاب «إنهاء الدرس» (رحلة الدرس — محطة 3).

   • بطاقة ملخص الرحلة: شرائح متشرحة X/Y · فهمتها Z · checkpoints صح/خطأ ·
     آخر نتيجة كويز · SRS مستحق — كلها قراءة نقية (lesson_content + localStorage
     + lesson_quiz_attempts) بدون أي endpoint جديد.
   • CTA أساسي «🏆 اختبرني واكسب كوينز» ⇒ كويز الدرس الموجود (LessonQuiz بدون
     تعديل عقود السيرفر) — النجاح (تصحيح سيرفري) ⇒ action: "complete_lesson".
   • CTA ثانوي «إنهاء بدون جوائز» ⇒ إكمال مسجَّل بدون كوينز.
   • منع التكرار سيرفريًا: complete_lesson بيرجّع الـ completion المخزَّنة
     (cached) — «النجاح من غير كويز جديد ميحصلش غير أول مرة».
   • بعد الإكمال: شارة «درس مكتمل 🎉 {التاريخ}» + إعادة اختبار للتمرين
     (practiceOnly — بدون مكافأة جديدة من الإكمال).
   ========================================================================== */

type LastQuizAttempt = {
  score: number | null;
  total: number | null;
  passed: boolean | null;
  completedAt: string | null;
};

function SummaryRow({ icon, label, value, hint }: { icon: string; label: string; value: string; hint?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-[var(--r-sm)] border border-rule bg-paper px-3.5 py-2.5">
      <span aria-hidden className="shrink-0">{icon}</span>
      <span className="text-[12px] font-bold text-ink shrink-0">{label}:</span>
      <span className="text-[12px] text-ink-soft ltr-num">{value}</span>
      {hint && <span className="text-[11px] text-ink-soft ms-auto">{hint}</span>}
    </div>
  );
}

export default function FinishTab({
  dayId,
  topic,
  subject,
  description,
  xpReward,
  dayNumber,
  isCompleted,
  onComplete,
  nextDayId,
  onCelebrationToggle,
}: {
  dayId: string;
  topic: string;
  subject: string;
  description: string;
  xpReward: number;
  isCompleted: boolean;
  onComplete: () => void;
  nextDayId: string | null;
  dayNumber: number;
  onCelebrationToggle?: (open: boolean) => void;
}) {
  const studio = useLessonStudio();
  const completion = studio.lessonCompletion;

  // ── ملخص الرحلة (قراءة نقية مرة واحدة) ──
  const [booted, setBooted] = useState(false);
  const [unitTotal, setUnitTotal] = useState(0);
  const [unitExplained, setUnitExplained] = useState(0);
  const [unitsDoneCount, setUnitsDoneCount] = useState(0);
  const [cpCorrect, setCpCorrect] = useState(0);
  const [cpWrong, setCpWrong] = useState(0);
  const [lastAttempt, setLastAttempt] = useState<LastQuizAttempt | null>(null);
  const [srsDue, setSrsDue] = useState(0);

  // ── الإنهاء ──
  const [quizOpen, setQuizOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const supabase = createClient();
        const userId = (await supabase.auth.getUser()).data.user?.id ?? "";
        const [contentResult, attemptsResult] = await Promise.all([
          supabase
            .from("lesson_content")
            .select("unit_explanations, source_material, checkpoints, srs, questions, completion")
            .eq("user_id", userId)
            .eq("day_id", dayId)
            .maybeSingle(),
          // آخر نتيجة كويز — من lesson_quiz_attempts (نفس مصدر نقاط التحسين).
          supabase
            .from("lesson_quiz_attempts")
            .select("score, total, passed, completed_at")
            .eq("day_id", dayId)
            .not("answers", "is", null)
            .order("created_at", { ascending: false })
            .limit(1),
        ]);
        if (cancelled) return;

        const row = contentResult.data;
        // 🏁 الإكمال المخزَّن — مصدر شارة «درس مكتمل» في التاب وفي Learn.
        const storedCompletion = readLessonCompletion(row?.completion);
        studio.setLessonCompletion(storedCompletion);

        const material = readSourceMaterial(row?.source_material);
        setUnitTotal(material?.units.length ?? 0);
        // شرائح متشرحة: وحدات لها شرح مخزَّن بأي وضع (غير قديم).
        const explanations = readUnitExplanations(row?.unit_explanations);
        const uploadedAt = material?.uploadedAt ?? "";
        const explained = material
          ? material.units.filter((unit) => {
              const modes = explanations[String(unit.number)];
              return Boolean(modes) && Object.values(modes).some((entry) => entry && !isUnitEntryStale(entry, uploadedAt));
            }).length
          : Object.keys(explanations).length;
        setUnitExplained(explained);
        setUnitsDoneCount(readUnitsDone(dayId).length);

        const checkpoints = readCheckpoints(row?.checkpoints);
        const answered = checkpoints.filter((cp) => cp.answer !== null);
        setCpCorrect(answered.filter((cp) => cp.answer === cp.correctIndex).length);
        setCpWrong(answered.length - answered.filter((cp) => cp.answer === cp.correctIndex).length);

        // 🔁 SRS مستحق — نفس حساب الـ Navigator (نقّي على الكلاينت).
        const cards = readFlashcards(row?.questions);
        if (cards.length > 0) {
          setSrsDue(dueCount(cards.map((card) => cardKey(card.front)), readSrsState(row?.srs), new Date()));
        }

        const attemptRow = (attemptsResult.data as LastQuizAttempt[] | null)?.[0] ?? null;
        if (attemptRow) {
          setLastAttempt({
            score: typeof attemptRow.score === "number" ? attemptRow.score : null,
            total: typeof attemptRow.total === "number" ? attemptRow.total : null,
            passed: attemptRow.passed === true,
            completedAt: typeof attemptRow.completedAt === "string" ? attemptRow.completedAt : null,
          });
        }
      } catch {
        /* الملخص ميزة عرض — فشل القراءة ما يمنعش الإنهاء */
      } finally {
        if (!cancelled) setBooted(true);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- boot مرة واحدة لكل درس.
  }, [dayId]);

  /** تسجيل الإكمال عبر action: complete_lesson (الراوت الموجود — بدون endpoint جديد). */
  const recordCompletion = useCallback(
    async (kind: "quiz" | "plain", info?: { quizAttemptId: string | null; score: number | null }) => {
      setRecording(true);
      setFinishError(null);
      try {
        const response = await fetch("/api/lesson-content", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            dayId,
            action: "complete_lesson",
            completionKind: kind,
            ...(info?.quizAttemptId ? { quizAttemptId: info.quizAttemptId } : {}),
            ...(info?.score != null ? { score: info.score } : {}),
          }),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data?.ok || !data?.completion) {
          throw new Error(data?.error?.message || "مقدرنش نسجّل إكمال الدرس. جرّب تاني.");
        }
        // السيرفر بيرجّع المخزَّنة لو موجودة (cached) — منع التكرار.
        studio.setLessonCompletion(readLessonCompletion(data.completion));
      } catch (error) {
        setFinishError(error instanceof Error ? error.message : "حصل خطأ أثناء تسجيل الإكمال. جرّب تاني.");
      } finally {
        setRecording(false);
      }
    },
    [dayId] // eslint-disable-line react-hooks/exhaustive-deps -- setLessonCompletion ثابت.
  );

  const completedDate = completion?.completedAt
    ? new Date(completion.completedAt).toLocaleDateString("ar-EG")
    : null;

  return (
    <div dir="rtl" className="space-y-5">
      {/* ── شارة الإكمال (سيرفري — تفضل ظاهرة بعد الإنهاء) ── */}
      {completion && (
        <div className="flex flex-wrap items-center gap-2 rounded-[var(--r-sm)] border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--accent)_8%,transparent)] px-4 py-3">
          <span className="text-[13px] font-bold text-ink">درس مكتمل 🎉 {completedDate}</span>
          <span className="tag tag-quiet">
            {completion.kind === "quiz" ? "بالاختبار" : "بدون جوائز"}
            {typeof completion.score === "number" ? ` — ${completion.score} صح` : ""}
          </span>
        </div>
      )}

      {/* ── بطاقة ملخص الرحلة ── */}
      <div className="sheet-card p-5 sm:p-6 space-y-3">
        <div>
          <p className="eyebrow eyebrow-flush mb-1.5">رحلة الدرس</p>
          <h2 className="h3">ملخص رحلتك في «{topic}»</h2>
        </div>
        {booted && unitTotal === 0 && (
          <p className="text-[11.5px] text-ink-soft">
            مفيش مادة مرفوعة للدرس — الشرح من الذكاء الاصطناعي، فمفيش شرائح تحتسب هنا.
          </p>
        )}
        {unitTotal > 0 && (
          <SummaryRow icon="📄" label="شرائح متشرحة" value={`${unitExplained} / ${unitTotal}`} />
        )}
        <SummaryRow icon="✓" label="فهمتها" value={`${unitsDoneCount}${unitTotal > 0 ? ` / ${unitTotal}` : ""}`} hint="من علامات «فهمتها» في المستكشف" />
        <SummaryRow icon="✅" label="أسئلة الأقسام" value={`${cpCorrect} صح · ${cpWrong} خطأ`} />
        <SummaryRow
          icon="📝"
          label="آخر نتيجة كويز"
          value={lastAttempt?.score != null && lastAttempt.total != null ? `${lastAttempt.score} / ${lastAttempt.total}${lastAttempt.passed ? " — ناجح" : " — محتاج مراجعة"}` : "لسه مفيش"}
        />
        <SummaryRow icon="🔁" label="مراجعة متباعدة مستحقة" value={`${srsDue} كارت`} />
      </div>

      {/* ── CTAs الإنهاء ── */}
      <div className="sheet-card p-5 sm:p-6 space-y-4">
        <div>
          <p className="eyebrow eyebrow-flush mb-1.5">إنهاء الدرس</p>
          <h2 className="h3">خلّص رحلة الدرس</h2>
        </div>

        {!quizOpen && (
          <div className="space-y-3">
            <button
              onClick={() => setQuizOpen(true)}
              disabled={recording}
              className="btn btn-marker text-sm w-full sm:w-auto"
              title="كويز الدرس الموجود — النجاح بيتصحح سيرفريًا وبيكسب كوينز من مسار الكويز"
            >
              🏆 اختبرني واكسب كوينز
            </button>
            {!completion && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => void recordCompletion("plain")}
                  disabled={recording}
                  className="btn btn-quiet text-xs px-3.5 py-2"
                >
                  {recording ? "بيسجّل…" : "إنهاء بدون جوائز"}
                </button>
                <span className="text-[11px] text-ink-soft">هتكمل الدرس من غير كوينز.</span>
              </div>
            )}
            {finishError && <p className="text-[11.5px] text-redpen">{finishError}</p>}
          </div>
        )}

        {quizOpen && (
          <>
            <button onClick={() => setQuizOpen(false)} className="btn btn-quiet text-[11px] px-2.5 py-1">
              ✕ إخفاء الاختبار
            </button>
            <LessonQuiz
              dayId={dayId}
              topic={topic}
              subject={subject}
              description={description}
              xpReward={xpReward}
              isCompleted={isCompleted}
              onComplete={onComplete}
              nextDayId={nextDayId}
              dayNumber={dayNumber}
              onCelebrationToggle={onCelebrationToggle}
              onPassed={(info) => void recordCompletion("quiz", { quizAttemptId: info.attemptId, score: info.score })}
            />
          </>
        )}

        {/* إعادة الاختبار للتمرين — بعد الإكمال: practiceOnly بدون مكافأة جديدة من الإكمال
            (كوينز الكويز نفسها متأمّنة بالسقف اليومي زي ما هي). */}
        {completion && (
          <LessonQuiz
            dayId={dayId}
            topic={topic}
            subject={subject}
            description={description}
            xpReward={xpReward}
            isCompleted={isCompleted}
            onComplete={onComplete}
            nextDayId={nextDayId}
            dayNumber={dayNumber}
            onCelebrationToggle={onCelebrationToggle}
            practiceOnly={true}
          />
        )}
      </div>
    </div>
  );
}
