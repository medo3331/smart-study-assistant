// lib/lesson/knowledge-map.ts
//
// 🗺️ Knowledge Map + Personal Learning Path — حالة كل قسم + الخطوة المقترحة.
//
// الحساب **نقّي على الكلاينت** من بيانات موجودة فعلًا (بدون أي نداء جديد):
//   • أسئلة الأقسام (checkpoints — إجاباتها محفوظة في lesson_content.checkpoints)
//   • نقاط ضعف الاختبار (weakPoints — من lesson_quiz_attempts)
//
// الحالة:
//   🟢 mastered — سؤال القسم متجاوب صح (ومفيش غلط عليه)
//   🟡 review   — سؤال القسم متجاوب غلط (أو غلط وبعدين صح بعد إعادة = آخر إجابة)
//   ⚪ todo     — لسه ما اتجاوبش
// الخطوة المقترحة: أول قسم 🟡 (الأضعف) ⇒ وإلا أول ⚪ (التالي غير المقروء)
// ⇒ وإلا لو فيه نقاط ضعف اختبار ⇒ راجعها في التطبيق ⇒ وإلا null (خلص).
//
// الملف نقّي (pure) — قابل للاختبار مباشرة بـ vitest.

import { normalizeForMatch } from "@/lib/ai/lecture-intensive";

export type SectionStatus = "mastered" | "review" | "todo";

export type KnowledgeMapSection = {
  sectionId: string;
  heading: string;
  status: SectionStatus;
};

export type SuggestedStep =
  | { type: "section"; sectionId: string; heading: string; reason: string }
  | { type: "practice"; reason: string }
  | { type: "done"; reason: string };

/** سؤال قسم مبسّط — الحقول اللي الحساب محتاجها بس. */
export type MapCheckpointLite = {
  sectionId: string;
  answer: number | null;
  correctIndex: number;
};

/**
 * آخر إجابة لكل قسم تحكم: answer === correctIndex ⇒ صح — غير كده غلط.
 * (إعادة الإجابة بتصحّح الحالة — آخر إجابة هي اللي بتتحسب.)
 */
export function buildKnowledgeMap(
  sections: { id: string; heading: string }[],
  checkpoints: MapCheckpointLite[]
): { sections: KnowledgeMapSection[]; suggested: SuggestedStep } {
  // آخر إجابة لكل قسم تفوز (إعادة الإجابة بتصحّح الحالة).
  // إجابة غير مسجّلة (null) = لسه — مش غلط (بتفضل todo).
  const answered = new Map<string, { correct: boolean }>();
  for (const cp of checkpoints) {
    if (!cp || typeof cp.sectionId !== "string" || !cp.sectionId) continue;
    if (cp.answer == null) continue;
    answered.set(cp.sectionId, { correct: cp.answer === cp.correctIndex });
  }

  const mapSections: KnowledgeMapSection[] = sections.map((section) => {
    const state = answered.get(section.id);
    const status: SectionStatus = !state ? "todo" : state.correct ? "mastered" : "review";
    return { sectionId: section.id, heading: section.heading, status };
  });

  return { sections: mapSections, suggested: suggestStep(mapSections) };
}

/**
 * الخطوة المقترحة — القسم الأضعف أولًا، وإلا غير المقروء التالي.
 * `hasQuizWeakness`: الطالب غلط في أسئلة اختبار الدرس — ممكن يكون
 * الضعف في قسم متجاوب صح بالحظ — بنرشّح مراجعة أول قسم لسه 🟡/⚪ أو التطبيق.
 */
export function suggestStep(
  mapSections: KnowledgeMapSection[],
  hasQuizWeakness = false
): SuggestedStep {
  const review = mapSections.find((s) => s.status === "review");
  if (review) {
    return {
      type: "section",
      sectionId: review.sectionId,
      heading: review.heading,
      reason: "إجابتك في سؤال القسم ده كانت غلط — راجعه الأول",
    };
  }
  const todo = mapSections.find((s) => s.status === "todo");
  if (todo) {
    return {
      type: "section",
      sectionId: todo.sectionId,
      heading: todo.heading,
      reason: hasQuizWeakness
        ? "أقسام لسه ما اتقاستش — ابدأ بيه وبعدها راجع نقاط التحسين"
        : "قسمك الجاي اللي لسه ما اتقراش",
    };
  }
  if (hasQuizWeakness) {
    return { type: "practice", reason: "كل الأقسام متقاسة — راجع نقاط التحسين من الاختبار في تاب التطبيق" };
  }
  return { type: "done", reason: "كل الأقسام متقاسة ومفيش نقاط ضعف — خلّصت الدرس فعلًا 👏" };
}

/** نص نقطة الضعف يطابق قسمًا؟ (مقارنة بالكلمات الأساسية بعد التطبيع) — للتلميح فقط. */
export function weakPointMatchesSection(weakPoint: string, heading: string): boolean {
  const w = normalizeForMatch(weakPoint);
  const h = normalizeForMatch(heading);
  if (!w || !h) return false;
  return h.includes(w) || w.includes(h);
}
