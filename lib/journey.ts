/**
 * 🗺️ خريطة الرحلة — Phase UI (Final Survival 2.0)
 * ═══════════════════════════════════════════════════════════════════
 * الطالب يشوف رحلته كمستويات لعبة: من التشخيص لحد الامتحان النهائي.
 *
 * القواعد الحاكمة:
 *   • المراحل **مستخلصة من الخطة الفعلية** (أنواع الأيام: content/review/
 *     quiz) + وجود التشخيص والمحاكاة — مش هيكل ثابت بيتقال على كل المواد.
 *   • حالة المحاضرة صادقة: مكتملة = يومها في الخطة اتحسب منجز (نجاح ≥60%
 *     في اختبار مساحة الدرس — الإتمام الحقيقي) — فتح الصفحة لا يُحسب.
 *   • عناوين المحاضرات من سجل المحاضرات نفسه (المعالجة بتستخرج العنوان
 *     تلقائيًا) — مفيش أسماء مصطنعة.
 */

import type { ExamPlan } from "./exam-plans";

export type JourneyNodeStatus = "done" | "current" | "pending";
export type JourneyPhaseStatus = JourneyNodeStatus;

/** مستوى محاضرة واحدة على الخريطة. */
export interface JourneyLectureNode {
  lectureId: string;
  /** عنوان المحاضرة من سجل المحاضرات — null لو مش موجود (فشل معالجة/ناقص). */
  title: string | null;
  status: JourneyNodeStatus;
  /** تاريخ أول يوم غير منجز بيغطي المحاضرة دي — للعرض «النهاردة/متأخر». */
  studyDate: string | null;
}

/** يوم مراجعة/اختبار في الخطة. */
export interface JourneyDayNode {
  dayId: string;
  title: string;
  studyDate: string;
  status: JourneyNodeStatus;
  kind: string;
}

export interface JourneyPhase {
  key: "diagnostic" | "lectures" | "practice" | "final";
  title: string;
  description: string;
  status: JourneyPhaseStatus;
  lectures: JourneyLectureNode[];
  days: JourneyDayNode[];
}

export interface JourneyPhasesInput {
  plan: ExamPlan;
  today: string;
  titles: Record<string, string>;
  /** في تشخيص مكتمل للمادة دي؟ (أي جلسة diagnostic مكتملة) */
  hasDiagnostic: boolean;
}

/** فتح يوم/محاضرة = الحالة بتاعته من الإتمام الحقيقي — مش من الزيارة. */
function dayStatus(day: { isDone: boolean; studyDate: string }, today: string): JourneyNodeStatus {
  if (day.isDone) return "done";
  return day.studyDate <= today ? "current" : "pending";
}

function worst(a: JourneyNodeStatus, b: JourneyNodeStatus): JourneyNodeStatus {
  const rank: Record<JourneyNodeStatus, number> = { done: 0, current: 1, pending: 2 };
  return rank[a] >= rank[b] ? a : b;
}

function phaseStatus(nodes: Array<JourneyNodeStatus>): JourneyPhaseStatus {
  if (nodes.every((s) => s === "done")) return "done";
  if (nodes.some((s) => s === "current")) return "current";
  return "pending";
}

/**
 * يبني مراحل الرحلة من خطة واحدة. الترتيب: تشخيص ← محاضرات ← مراجعة وتدريب
 * ← محاكاة نهائية. مرحلة مفيهاش عناصر فعلية بتتشال (مفيش مراجعات ⇒ مفيش
 * مرحلة مراجعة — صادق مع محتوى الخطة).
 */
export function buildJourneyPhases(input: JourneyPhasesInput): JourneyPhase[] {
  const { plan, today, titles, hasDiagnostic } = input;
  const phases: JourneyPhase[] = [];

  // ١) التشخيص — موجودة فقط لو فيه جلسة تشخيص مكتملة للمادة.
  phases.push({
    key: "diagnostic",
    title: "التشخيص",
    description: "تحليل مستواك وتحديد نقاط الضعف قبل البداية.",
    status: hasDiagnostic ? "done" : "pending",
    lectures: [],
    days: [],
  });

  // ٢) المحاضرات — كل محاضرة مستوى، مرتبة بأول ظهور ليها في الخطة.
  const lectureOrder: string[] = [];
  const byLecture = new Map<string, JourneyLectureNode>();
  for (const day of plan.days) {
    if (day.kind !== "content") continue;
    const status = dayStatus(day, today);
    for (const lectureId of day.lectureIds) {
      const existing = byLecture.get(lectureId);
      if (existing) {
        // المحاضرة دي بتغطيها أيام أكتر من واحد — الأفضل يفوز (نجاح أي يوم = إنجازها)،
        // وغير كده أقرب تاريخ غير منجز هو اللي بيحدد «جارية».
        existing.status = status === "done" ? "done" : worst(existing.status, status);
        if (existing.status !== "done" && status === "current" && existing.studyDate && day.studyDate < existing.studyDate) {
          existing.studyDate = day.studyDate;
        }
        continue;
      }
      lectureOrder.push(lectureId);
      byLecture.set(lectureId, {
        lectureId,
        title: titles[lectureId] ?? null,
        status,
        studyDate: status === "done" ? null : day.studyDate,
      });
    }
  }
  const lectureNodes = lectureOrder.map((id) => byLecture.get(id)!);
  if (lectureNodes.length > 0) {
    phases.push({
      key: "lectures",
      title: "المحاضرات",
      description: "شرح كل محاضرة، زتونتها، واختبار فهمها في مساحة الدرس.",
      status: phaseStatus(lectureNodes.map((n) => n.status)),
      lectures: lectureNodes,
      days: [],
    });
  }

  // ٣) المراجعة والتدريب — أيام review فعلية من الخطة.
  const reviewDays = plan.days
    .filter((d) => d.kind === "review")
    .map((d) => ({
      dayId: d.id,
      title: d.title,
      studyDate: d.studyDate,
      status: dayStatus(d, today),
      kind: d.kind,
    }));
  if (reviewDays.length > 0) {
    phases.push({
      key: "practice",
      title: "المراجعة والتدريب",
      description: "اختبارات تجميعية ومراجعة نقاط الضعف قبل المحاكاة.",
      status: phaseStatus(reviewDays.map((d) => d.status)),
      lectures: [],
      days: reviewDays,
    });
  }

  // ٤) المحاكاة النهائية — أيام quiz (تاريخها تاريخ الامتحان).
  const quizDays = plan.days
    .filter((d) => d.kind === "quiz")
    .map((d) => ({
      dayId: d.id,
      title: d.title,
      studyDate: d.studyDate,
      status: dayStatus(d, today),
      kind: d.kind,
    }));
  if (quizDays.length > 0) {
    phases.push({
      key: "final",
      title: "المحاكاة النهائية",
      description: "امتحان كامل بوقت حقيقي وتقرير جاهزية صادق.",
      status: phaseStatus(quizDays.map((d) => d.status)),
      lectures: [],
      days: quizDays,
    });
  }

  return phases;
}

/** رقم المرحلة بالترتيب (١، ٢…) — للعرض. */
export function phaseNumber(index: number): string {
  return String(index + 1);
}

/* ═══════════════════════════════════════════════════════════════════════
   Journey v2 — الرحلة من محاضرات الطالب الفعلية (fallback)
   ─────────────────────────────────────────────────────────────────────
   خطط كتير اتعملت من غير خطوة ربط المصادر (lecture_ids فاضية) — فالخريطة
   كانت تطلع من غير مرحلة محاضرات خالص. الحل: لو الخطة مفيهاش محاضرات
   مربوطة، المستويات بتتبني من مكتبة الطالب نفسها (lectures) — عنوان كل
   محاضرة متستخرج تلقائيًا وقت المعالجة، وكل مستوى يفتح مساحة الدرس.

   الإتمام صادق: محاضرة بتتحسب مكتملة فقط لو فيها اختبار درس ناجح
   (lesson_quiz_attempts بحالة passed على يوم مساحة العمل بتاعها) —
   فتح الصفحة لا يُحسب.
   ═══════════════════════════════════════════════════════════════════════ */

/** محاضرة من مكتبة الطالب — شكل صف lectures المطلوب للخريطة. */
export interface LibraryLectureInput {
  id: string;
  title: string | null;
  /** يوم مساحة العمل المرتبط — null لو الطالب مافتحش المحاضرة قبل كده. */
  workspaceDayId: string | null;
  /** الحالة الخام (completed/processing/failed) — للعرض الصادق. */
  status: string;
}

/**
 * يبني مستويات الرحلة من مكتبة الطالب — pure ومُختبَر.
 * @param passedDayIds مجموعة أيام مساحة العمل اللي فيها اختبار ناجح.
 */
export function buildLibraryLectureNodes(
  lectures: LibraryLectureInput[],
  passedDayIds: Set<string>
): JourneyLectureNode[] {
  let currentAssigned = false;
  return lectures.map((l) => {
    const done = l.workspaceDayId !== null && passedDayIds.has(l.workspaceDayId);
    // أول محاضرة مش مكتملة = الجارية (واحدة بس).
    let nodeStatus: JourneyNodeStatus;
    if (done) nodeStatus = "done";
    else if (!currentAssigned) {
      nodeStatus = "current";
      currentAssigned = true;
    } else nodeStatus = "pending";
    const title = (l.title ?? "").trim();
    return {
      lectureId: l.id,
      // عنوان ناقص = الملف لسه بيتعالج — بنسميه بصدق.
      title: title || null,
      status: nodeStatus,
      studyDate: null, // مكتبة الطالب ملهاش جدول — بنعرضها كمستويات بلا تواريخ.
    };
  });
}
