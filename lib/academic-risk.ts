/**
 * 🚨 محرك المخاطر الأكاديمية + تقرير الجاهزية — Phase 4 (Final Survival 2.0)
 * ═══════════════════════════════════════════════════════════════════
 * عقل المراقبة: بيجمع الوقت المتبقي + التأخر الفعلي + نتائج الاختبارات
 * الحقيقية (أدلة الإتقان) ويحكم على كل مادة — **مع سبب مقروء وإجراء محدد**
 * مش تحذير عشان الخشب.
 *
 * العقد الصادق (نفس قواعد final-survival):
 *   • كل سبب في reasons مصدره بيانات حقيقية — مفيش تخمين.
 *   • مفيش قياسات ⇒ مفيش ادعاء ضعف ولا إتقان — الخطورة من الوقت والتأخر بس.
 *   • الجاهزية رقم لكل مؤشر مصدر قياس، والناقص يظهر null — مفيش رقم
 *     جاهزية وهمي من مزج أرقام غايبة.
 */

import type { LectureMastery } from "./final-survival";

/* ═════════════════════════ المخاطر ═════════════════════════ */

export type AcademicRiskLevel = "stable" | "watch" | "high";

export type RiskActionKind = "replan" | "extra_training" | "stay_course";

export interface RiskAction {
  kind: RiskActionKind;
  /** رسالة الإجراء المقترح — الطالب يوافق أو يعدل. */
  message: string;
}

export interface AcademicRiskInput {
  /** أيام حتى الامتحان (0 = النهاردة). */
  daysLeft: number;
  /** نسبة إنجاز أيام الخطة 0..100. */
  progressPct: number;
  /** أيام الخطة اللي تاريخها فات وما اتعملتش. */
  overdueDays: number;
  /** إتقان محاضرات المادة (من أدلة حقيقية — ممكن يكون فاضي). */
  mastery: readonly LectureMastery[];
  /** عناوين المحاضرات الضعيفة (بنفس ترتيب mastery أو أقل). */
  weakTitles?: readonly string[];
}

export interface AcademicRiskResult {
  level: AcademicRiskLevel;
  /** أسباب مقروءة — كل واحد من بيانات. فاضي = مفيش إشارة خطر. */
  reasons: string[];
  action: RiskAction;
}

const RANK: Record<AcademicRiskLevel, number> = { stable: 0, watch: 1, high: 2 };

function worse(a: AcademicRiskLevel, b: AcademicRiskLevel): AcademicRiskLevel {
  return RANK[a] >= RANK[b] ? a : b;
}

/** حكم واحد لكل مادة — قواعد حتمية قابلة للشرح، الأخطر يفوز. */
export function academicRisk(input: AcademicRiskInput): AcademicRiskResult {
  const { daysLeft, progressPct, overdueDays, mastery } = input;
  const reasons: string[] = [];
  let level: AcademicRiskLevel = "stable";

  const timeCritical = daysLeft <= 3;
  const timeTight = daysLeft <= 7;

  // ١) التأخر الفعلي عن الخطة — أصدق إشارة موجودة.
  if (overdueDays >= 3) {
    level = worse(level, "high");
    reasons.push(`متأخر ${overdueDays} أيام عن الخطة`);
  } else if (overdueDays >= 1) {
    level = worse(level, "watch");
    reasons.push(`متأخر ${overdueDays} ${overdueDays === 1 ? "يوم" : "أيام"} عن الخطة`);
  }

  // ٢) الإنجاز مقابل الوقت.
  if (timeCritical && progressPct < 70) {
    level = worse(level, "high");
    reasons.push(`الإنجاز ${progressPct}% والامتحان بعد ${daysLeft} ${daysLeft === 0 ? "يوم (النهاردة)" : "أيام"}`);
  } else if (timeTight && progressPct < 50) {
    level = worse(level, "watch");
    reasons.push(`الإنجاز ${progressPct}% وفاضل ${daysLeft} أيام`);
  }

  // ٣) الأدلة الحقيقية: محاضرات محتاجة تدريب إضافي (نمط فشل/ضعف من الاختبارات).
  const weakLectures = mastery.filter((m) => m.need === "extra_training");
  if (weakLectures.length > 0 && timeCritical) {
    level = worse(level, "high");
    reasons.push(`${weakLectures.length} ${weakLectures.length === 1 ? "محاضرة ضعيفة" : "محاضرات ضعيفة"} والامتحان قريب جدًا`);
  } else if (weakLectures.length >= 2 && timeTight) {
    level = worse(level, "watch");
    reasons.push(`${weakLectures.length} محاضرات ضعيفة في نتايج اختباراتك`);
  }

  // الإجراء — محدد ومربوط بالسبب الأقوى.
  let action: RiskAction;
  if (level === "high" && overdueDays >= 1) {
    action = {
      kind: "replan",
      message: "خلي النظام يوزّع الأيام المتأخرة من تاني حسب وقتك المتبقي ونتايجك.",
    };
  } else if (level === "high" || (level === "watch" && weakLectures.length > 0)) {
    const names = (input.weakTitles ?? []).slice(0, 2);
    action = {
      kind: "extra_training",
      message: names.length > 0
        ? `جلسة تدريب إضافية على: ${names.join("، ")} — افتحها من مساحة الدرس.`
        : "جلسة تدريب إضافية على المحاضرات الضعيفة من مساحة الدرس.",
    };
  } else if (level === "watch") {
    action = { kind: "stay_course", message: "التزم بخطة النهارده — الإيقاع الحالي يوصلك." };
  } else {
    action = { kind: "stay_course", message: "المادة مستقرة — كمّل بنفس الإيقاع." };
  }

  return { level, reasons, action };
}

/* ═════════════════════════ الجاهزية ═════════════════════════ */

export type ReadinessLevel = "no_data" | "needs_work" | "on_track" | "ready";
export type ReadinessConfidence = "low" | "medium" | "high";

export interface ReadinessIndicator {
  key: "coverage" | "understanding" | "exam_performance";
  label: string;
  /** null = مفيش مصدر قياس — بيتعرض «—» مش رقم مخترع. */
  value: number | null;
  /** مصدر القياس — عشان الطالب يعرف الرقم جاي منين. */
  source: string;
}

export interface ReadinessReport {
  level: ReadinessLevel;
  indicators: ReadinessIndicator[];
  /** عناوين المحاضرات الضعيفة (من الأدلة) — مفيش قياس ⇒ فاضية. */
  weakTopics: string[];
  confidence: ReadinessConfidence;
  summary: string;
}

export interface ExamReadinessInput {
  /** نسبة إنجاز أيام الخطة — null لو مفيش خطة. */
  coveragePct: number | null;
  mastery: readonly LectureMastery[];
  /** آخر محاكاة نهائية مكتملة — null لو مفيش. */
  mockScorePct: number | null;
  /** عناوين المحاضرات الضعيفة. */
  weakTitles?: readonly string[];
}

/**
 * تقرير جاهزية امتحان واحد. مستوى الجاهزية من المؤشرات الموجودة فقط،
 * وكل مؤشر معاه مصدره. الثقة من حجم الأدلة (عدد القياسات) — مش من النتيجة.
 */
export function examReadiness(input: ExamReadinessInput): ReadinessReport {
  const { coveragePct, mastery, mockScorePct } = input;

  const measured = mastery.filter((m) => m.average !== null);
  const totalAttempts = mastery.reduce((s, m) => s + m.attempts, 0);
  const understanding =
    measured.length > 0
      ? Math.round(measured.reduce((s, m) => s + (m.average ?? 0), 0) / measured.length)
      : null;

  const indicators: ReadinessIndicator[] = [
    {
      key: "coverage",
      label: "تغطية المنهج",
      value: coveragePct,
      source: "أيام الخطة المنجزة",
    },
    {
      key: "understanding",
      label: "الفهم",
      value: understanding,
      source: "متوسط نتايج اختبارات الدروس والتشخيص",
    },
    {
      key: "exam_performance",
      label: "أداء المحاكاة",
      value: mockScorePct,
      source: "آخر محاكاة نهائية بوقت حقيقي",
    },
  ];

  // الثقة من حجم الأدلة: 8+ قياسات عالية، 3+ متوسطة، أقل من كده قليلة.
  const confidence: ReadinessConfidence =
    totalAttempts >= 8 ? "high" : totalAttempts >= 3 ? "medium" : "low";

  const hasEvidence = measured.length > 0 || mockScorePct !== null;
  let level: ReadinessLevel;
  if (!hasEvidence && (coveragePct === null || coveragePct === 0)) {
    level = "no_data";
  } else if (
    (coveragePct ?? 0) >= 80 &&
    (understanding === null || understanding >= 80) &&
    (mockScorePct === null || mockScorePct >= 70)
  ) {
    level = "ready";
  } else if ((coveragePct ?? 0) >= 50 && (understanding === null || understanding >= 65)) {
    level = "on_track";
  } else {
    level = "needs_work";
  }

  const summary =
    level === "no_data"
      ? "مفيش قياسات كفاية لسه — اذاكر من الخطة واختبر نفسك عشان التقرير يقول رأي حقيقي."
      : level === "ready"
        ? "جاهزية كويسة على المؤشرات المتاحة — ثبّت المستوى بمراجعة سريعة."
        : level === "on_track"
          ? "على الطريق — ركّز على المؤشر الأضعف قبل الامتحان."
          : "جاهزية محتاجة شغل — ركّز على المحاضرات الضعيفة والتغطية الناقصة.";

  return {
    level,
    indicators,
    weakTopics: [...(input.weakTitles ?? [])],
    confidence,
    summary,
  };
}
