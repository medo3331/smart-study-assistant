/* ======================================================================
   🃏 مراجعة البطاقات — /final-survival/flashcards/[planId]
   ----------------------------------------------------------------------
   كل بطاقات مذاكرة المادة (من محاضراتها الفعلية — lectures.flashcards)
   في تجربة مراجعة واحدة: قلب + فرز (أعرفها / راجعها) + تقرير صادق في
   الآخر. مولّدة مسبقًا مع معالجة المحاضرة ⇒ صفر كريدت هنا.

   الصادق: محاضرة بطاقاتها مش جاهزة تظهر كذلك مع رابط مساحة الدرس —
   مش بنختلق بطاقات ومفيش أي إتمام وهمي.
   ====================================================================== */

import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { PageShell } from "@/app/dashboard/components/PageShell";
import { fetchAllExamPlans, toArabicNum } from "@/lib/exam-plans";
import { extractWeaknesses } from "@/lib/smart-flashcards";
import { FlashcardsReview, type ReviewCard } from "@/components/final-survival/FlashcardsReview";

export const metadata: Metadata = {
  title: "مراجعة البطاقات — زنقة الفاينل ⚡",
  description: "كل بطاقات المادة في تجربة مراجعة واحدة — قلب وفرز وراجع اللي وقفت عنده.",
};

/** شكل بطاقة مخزّنة في lectures.flashcards (jsonb) — تحقق صارم. */
function parseCards(raw: unknown): Array<{ question: string; answer: string }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ question: string; answer: string }> = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const q = (item as { question?: unknown }).question;
    const a = (item as { answer?: unknown }).answer;
    if (typeof q === "string" && q.trim() && typeof a === "string" && a.trim()) {
      out.push({ question: q.trim(), answer: a.trim() });
    }
  }
  return out;
}

export default async function FlashcardsPage({ params }: { params: Promise<{ planId: string }> }) {
  const { planId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=/final-survival/flashcards/${planId}`);

  const plansResult = await fetchAllExamPlans(supabase, user.id);
  const plan = plansResult.data?.find((p) => p.id === planId);

  if (!plan) {
    return (
      <PageShell eyebrow="زنقة الفاينل ⚡" title="الرحلة مش موجودة">
        <div className="mx-auto max-w-md rounded-2xl border border-rule bg-paper-2 p-8 text-center space-y-3">
          <p className="text-3xl" aria-hidden>🃏</p>
          <p className="text-sm text-ink-soft leading-relaxed">مفيش خطة بالمعرف ده في رحلتك.</p>
          <Link href="/final-survival" className="inline-block rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-500 transition-colors">
            رجوع للوحة الإنقاذ
          </Link>
        </div>
      </PageShell>
    );
  }

  // محاضرات الخطة الفعلية (بترتيب الخطة) + بطاقاتها المحفوظة.
  const lectureIds = [...new Set(plan.days.flatMap((d) => d.lectureIds))];
  const lectureRows = lectureIds.length
    ? ((await supabase.from("lectures").select("id, title, flashcards").in("id", lectureIds)).data ?? []) as Array<{
        id: string;
        title: string | null;
        flashcards: unknown;
      }>
    : [];
  const byId = new Map(lectureRows.map((r) => [r.id, r]));

  const cards: ReviewCard[] = [];
  const pendingLectures: Array<{ id: string; title: string }> = [];
  for (const id of lectureIds) {
    const row = byId.get(id);
    if (!row) {
      pendingLectures.push({ id, title: "محاضرة بلا عنوان — الملف لسه بيتعالج" });
      continue;
    }
    const title = row.title || "محاضرة";
    const parsed = parseCards(row.flashcards);
    if (parsed.length === 0) {
      pendingLectures.push({ id, title });
      continue;
    }
    for (const c of parsed) {
      cards.push({ ...c, lectureId: id, lectureTitle: title, lectureHref: `/workspace/lesson/${id}` });
    }
  }

  // 🧠 نقاط الضعف من اختبارات الطالب الفعلية: أخطاء المحاولات المكتملة
  //    (تصحيح سيرفري) بتحدد المحاضرات الضعيفة — بطاقاتها تيجي الأول.
  const lecturesByDay = new Map<string, Array<{ id: string; title: string }>>();
  for (const day of plan.days) {
    const dayLectures = day.lectureIds
      .map((id) => ({ id, title: byId.get(id)?.title || "محاضرة" }))
      .filter((l) => byId.has(l.id));
    if (dayLectures.length > 0) lecturesByDay.set(day.id, dayLectures);
  }
  const { data: attemptRows } = lecturesByDay.size
    ? await supabase
        .from("lesson_quiz_attempts")
        .select("day_id, questions, answers")
        .eq("user_id", user.id)
        .in("status", ["passed", "failed"])
        .in(
          "day_id",
          [...lecturesByDay.keys()]
        )
        .order("completed_at", { ascending: false })
        .limit(100)
    : { data: [] };
  const weaknesses = extractWeaknesses(
    ((attemptRows ?? []) as Array<{ day_id: string | null; questions: unknown; answers: unknown }>).map((r) => ({
      dayId: r.day_id,
      questions: r.questions,
      answers: r.answers,
    })),
    lecturesByDay
  );
  const weakFirst = weaknesses.wrongQuestions.length > 0 ? weaknesses.weakLectureIds : [];

  return (
    <PageShell
      eyebrow={`زنقة الفاينل ⚡ · ${plan.subject}`}
      title="مراجعة البطاقات"
      lede={
        cards.length > 0
          ? `${toArabicNum(cards.length)} بطاقة من ${toArabicNum(lectureIds.length - pendingLectures.length)} محاضرات — قلب البطاقة، وفرّزها بصدق: أعرفها أو راجعها.`
          : "بطاقات المادة لسه مش جاهزة — افتح المحاضرات في مساحة الدرس وهتتولد مع المعالجة."
      }
      action={
        <Link
          href={`/final-survival/journey/${plan.id}`}
          className="rounded-xl border border-rule px-4 py-2 text-sm font-bold text-ink transition hover:border-emerald-500/50"
        >
          🗺️ خريطة الرحلة
        </Link>
      }
    >
      {/* 🧠 نقاط ضعفك من اختباراتك — أسئلة غلطت فيها بجوابها الصحيح */}
      {weaknesses.wrongQuestions.length > 0 && (
        <section className="mx-auto max-w-md rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-2" aria-label="نقاط الضعف من اختباراتك">
          <p className="mono text-[11px] font-bold text-amber-600 dark:text-amber-400">
            🧠 غلطت في {toArabicNum(weaknesses.wrongQuestions.length)} سؤال في اختباراتك — دي أهم حاجة تراجعها:
          </p>
          <ul className="m-0 list-none space-y-2 p-0">
            {weaknesses.wrongQuestions.slice(0, 5).map((w, i) => (
              <li key={i} className="rounded-xl border border-rule bg-paper-2 p-3">
                <p className="text-sm font-bold text-ink leading-relaxed">{w.question}</p>
                <p className="mt-1 text-sm text-emerald-600 dark:text-emerald-400 leading-relaxed">
                  ✓ الإجابة: {w.correctAnswer}
                </p>
                {w.lectureId && (
                  <a href={`/workspace/lesson/${w.lectureId}`} className="mono mt-1 block text-[11px] text-ink-soft hover:text-ink transition-colors truncate">
                    {w.lectureTitle ?? "المحاضرة"} — افتح الشرح ←
                  </a>
                )}
              </li>
            ))}
          </ul>
          <p className="text-xs text-ink-soft">بطاقات المحاضرات دي هتلاقيها في أول المراجعة 👇</p>
        </section>
      )}

      {cards.length > 0 ? (
        <FlashcardsReview cards={cards} priorityLectures={weakFirst} />
      ) : (
        <div className="mx-auto max-w-md rounded-2xl border border-rule bg-paper-2 p-8 text-center space-y-3">
          <p className="text-3xl" aria-hidden>🃏</p>
          <p className="text-sm text-ink-soft leading-relaxed">
            البطاقات بتتولد من محتوى المحاضرة نفسها — افتح أول محاضرة من خريطة الرحلة وابدأ، والبطاقات هتلاقيها في مساحة الدرس.
          </p>
        </div>
      )}

      {pendingLectures.length > 0 && (
        <section className="mt-6 mx-auto max-w-md rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-2" aria-label="محاضرات بطاقاتها غير جاهزة">
          <p className="mono text-[11px] font-bold text-amber-600 dark:text-amber-400">
            ⏳ {toArabicNum(pendingLectures.length)} محاضرات بطاقاتها مش جاهزة بعد
          </p>
          <ul className="m-0 list-none space-y-1 p-0">
            {pendingLectures.map((l) => (
              <li key={l.id}>
                <Link href={`/workspace/lesson/${l.id}`} className="block truncate text-sm text-ink-soft hover:text-ink transition-colors">
                  {l.title} — افتح الشرح ←
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </PageShell>
  );
}
