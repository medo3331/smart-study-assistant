/**
 * ⏳ محرك ضغط الامتحان — «أوضاع الإنقاذ» من مواصفة زنقة الفاينل
 * ═══════════════════════════════════════════════════════════════════
 * نفس مصدر المحاضرة، إطار شرح مختلف حسب الأيام المتبقية لامتحان
 * مادتها في الخطة — مش محتوى مختلف (ممنوع اختلاق معلومات):
 *
 *   normal      (≥7 أيام أو مفيش خطة) — السلوك الكامل الموجود.
 *   pressure    (3–6 أيام) — شرح مركّز على اللي بيتسأل + تثبيت القوانين.
 *   last_chance (≤2 يوم) — زتونة إنقاذ: الجوهر والتعريفات والأخطاء الشائعة.
 *
 * ملاحظة صدق: مفيش خطة للـlecture ⇒ daysLeft = null ⇒ normal بلا ادعاء
 * ضغط — الشرح بيفضل زي ما هو.
 */

export type PressureMode = "normal" | "pressure" | "last_chance";

export interface ExamPressure {
  mode: PressureMode;
  /** كام يوم فاضل للامتحان — null لو مفيش خطة مربوطة. */
  daysLeft: number | null;
  /** توجيه يُحقن في system prompt التوليد — فاضي في الوضع العادي. */
  directive: string;
  /** شارة قصيرة للطالب — null في الوضع العادي (مفيش حاجة تستاهل شارة). */
  label: string | null;
  /** رسالة للطالب تشرح ليه الشرح اتظبط كده — null في الوضع العادي. */
  message: string | null;
}

export const PRESSURE_DAYS_THRESHOLD = 7;
export const LAST_CHANCE_DAYS_THRESHOLD = 2;

export function examPressureMode(daysLeft: number | null): ExamPressure {
  if (daysLeft === null || !Number.isFinite(daysLeft) || daysLeft >= PRESSURE_DAYS_THRESHOLD) {
    return { mode: "normal", daysLeft, directive: "", label: null, message: null };
  }

  if (daysLeft > LAST_CHANCE_DAYS_THRESHOLD) {
    return {
      mode: "pressure",
      daysLeft,
      directive:
        "⏳ سياق ضغط الامتحان: الطالب على بُعد أيام قليلة من امتحان مادة هذه المحاضرة. ركّز الشرح على المفاهيم التي تُسأل في الامتحانات غالبًا، وقدّم التعريفات والقوانين التي يجب حفظها بشكل بارز، واختصر الأمثلة الجانبية والاسترسال — عمق كافٍ للفهم مع ميل واضح لما يُحفظ ويُختبر.",
      label: "وضع الضغط 🟡",
      message: "فاضل أيام قليلة على الامتحان — الشرح هنا مركّز على اللي بيتسأل فعلاً.",
    };
  }

  return {
    mode: "last_chance",
    daysLeft,
    directive:
      "🚨 سياق آخر لحظة: الامتحان بعد يومين أو أقل. هذا شرح إنقاذ: اعتمد على جوهر الموضوع فقط — التعريفات الحاسمة، القوانين والمعادلات، النقاط المتكررة في الامتحانات، والأخطاء الشائعة. ممنوع الاسترسال والتفاصيل الجانبية تمامًا، ورتّب ما يجب حفظه أولًا بأول.",
    label: "آخر لحظة 🔴",
    message: "الامتحان على الأبواب — ده شرح إنقاذ: الجوهر اللي لازم يعدي بس.",
  };
}

/**
 * وضع المحاضرة الواحدة من الخطة: أيام خطة زنقة الفاينل اللي فيها الـlecture
 * ⇒ أقرب امتحان (أقل daysLeft) هو الحاكم. fail-open: أي فشل/مفيش خطة ⇒
 * normal — الضغط تعزيز مش شرط تشغيل.
 */
export async function lectureExamPressure(
  supabase: import("@supabase/supabase-js").SupabaseClient,
  userId: string,
  lectureId: string,
  today: string
): Promise<ExamPressure> {
  try {
    const { data, error } = await supabase
      .from("exam_plan_days")
      .select("exam_plans(exam_date)")
      .eq("user_id", userId)
      .contains("lecture_ids", [lectureId]);
    if (error) return examPressureMode(null);

    let minDaysLeft: number | null = null;
    for (const row of (data ?? []) as Array<{ exam_plans?: { exam_date?: string } | null }>) {
      const examDate = row.exam_plans?.exam_date;
      if (typeof examDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(examDate)) continue;
      const days = Math.round(
        (Date.parse(examDate + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) / 86_400_000
      );
      if (!Number.isFinite(days)) continue;
      if (minDaysLeft === null || days < minDaysLeft) minDaysLeft = days;
    }
    return examPressureMode(minDaysLeft);
  } catch {
    return examPressureMode(null);
  }
}
