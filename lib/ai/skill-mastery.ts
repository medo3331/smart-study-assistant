/**
 * lib/ai/skill-mastery.ts — Phase 9 (S2): الإتقان من أدلة أداء حقيقية — نقي 100%.
 *
 * بلا DB، بلا I/O، بلا Date.now، بلا LLM — نفس عقد lib/diagnostic-mastery.ts
 * (نفس المدخلات ⇒ نفس المخرجات دايمًا) حتى تبقى الحسابات قابلة للإثبات
 * بـ tests بدل التخمين.
 *
 * المبادئ المثبتة التي يرثها هذا الملف:
 *   • الإتقان من أدلة أداء مصححة سيرفر-سايد فقط (correct/attempts) — لا من
 *     error_count وحده (قرار 3.6.3: buildLevelDirective لا تقرأ error_count
 *     أصلًا) ولا من قول الطالب «فهمت» (تمييز isUnderstoodMessage المثبت في
 *     lib/ai/understanding.ts — تأكيد الفهم ليس نوع دليل هنا إطلاقًا،
 *     SKILL_EVIDENCE_TYPES لا يحوي أي نوع «فهم»).
 *   • التجميع التراكمي evidence-weighted يعاد استخدام updateTopicMastery
 *     من diagnostic-mastery كما هو — صيغة واحدة للحقيقة.
 */

import { updateTopicMastery, type MasteryState } from "@/lib/diagnostic-mastery";

/* -------------------------------------------------------------------------- */
/* الثوابت                                                                     */
/* -------------------------------------------------------------------------- */

/** أنواع الأدلة المقبولة — مطابقة لـ CHECK constraint في db/161-skill-evidence.sql. */
export const SKILL_EVIDENCE_TYPES = [
  "diagnostic",
  "exam",
  "lesson_quiz",
  "chat_quiz",
  "coding_exercise",
] as const;

export type SkillEvidenceType = (typeof SKILL_EVIDENCE_TYPES)[number];

/**
 * نطاقات الإتقان (نسب مئوية) — الحدود المثبتة في الكود القائم:
 *   • < 50  ⇒ أساس: نفس MASTERY_DIRECTIVE_THRESHOLD (lib/ai/teaching-domains.ts)
 *   • < 60  ⇒ ضعيف: نفس WEAK_THRESHOLD = 0.6 (lib/diagnostic-mastery.ts)
 *   • < 75  ⇒ تعزيز
 *   • ≥ 75  ⇒ تحدٍّ
 */
export const SKILL_MASTERY_BANDS = {
  basicsBelow: 50,
  weakBelow: 60,
  reinforceBelow: 75,
} as const;

export type SkillBand = "basics" | "weak" | "reinforce" | "challenge" | "unknown";

/**
 * تكلفة توليد التحدي المتدرج — ثوابت توثيقية فقط هذه الجولة.
 *
 * ⚠️ الخصم الفعلي يتبع الأنماط الموجودة (lib/ai/credit-pricing.ts — السيرفر
 * سلطة التكلفة الوحيدة، وlib/ai/ai-credit-guard.ts reserve/refund) ولا يعمل
 * إلا عند استخدام فعلي داخل التطبيق المحلي — لا دفع ولا نشر في هذه الجولة.
 * credit-pricing.ts خارج ملكية هذه الجولة؛ حقن القيمة في CREDIT_COSTS مؤجل
 * لمالكه.
 */
export const SKILL_CHALLENGE_CREDIT_COST = 2;
export const SKILL_CHALLENGE_DAILY_LIMIT = 3;

/* -------------------------------------------------------------------------- */
/* الأنواع                                                                     */
/* -------------------------------------------------------------------------- */

/** صف دليل واحد كما يُقرأ من skill_evidence (بعد التحقق سيرفر-سايد). */
export interface SkillEvidenceRow {
  evidenceType: SkillEvidenceType;
  topic: string;
  subjectId: string | null;
  domain: string | null;
  attempts: number;
  correct: number;
  difficulty: number | null;
}

/** الإتقان التراكمي لموضوع واحد + توزيع أدلته. */
export interface SkillMasteryState {
  topic: string;
  subjectId: string | null;
  domain: string | null;
  /** 0..1 = مجموع الصحيح / مجموع المحاولات — غير مقرَّبة. */
  mastery: number;
  attempts: number;
  correct: number;
  /** عدد الأدلة المساهمة (جلسات/محاولات، ليست أسئلة). */
  evidenceCount: number;
  byType: Partial<Record<SkillEvidenceType, number>>;
  band: SkillBand;
}

/** فجوة مهارة مكتشفة — موضوع ضعيف مع أساس واضح. */
export interface SkillGap {
  topic: string;
  subjectId: string | null;
  mastery: number;
  band: SkillBand;
  /**
   * true ⇒ الموضوع متطلب لأدلة لاحقة إثبتت أداءً — ضعفه يعطّل ما بعده
   * (كشف الفجوات الأساسي: ترتيب ظهور الأدلة الزمني الطبيعي بلا أي LLM).
   */
  blocksLaterEvidence: boolean;
  laterTopicsWithEvidence: string[];
}

/** خطوة خطة تدريب متدرجة — kind يطابق PathStepKind في lib/agent/actions.ts. */
export interface TrainingLadderStep {
  topic: string;
  band: SkillBand;
  kind: "lesson" | "review" | "practice" | "quiz";
  mastery: number;
  attempts: number;
}

/* -------------------------------------------------------------------------- */
/* تصنيف النطاق                                                                */
/* -------------------------------------------------------------------------- */

/**
 * يحوّل الإتقان إلى نسبة مئوية. القاعدة تخزن 0-1 (check constraint) ونقبل
 * 0-100 احتياطًا — نفس قاعدة masteryPercent في teaching-domains.
 */
export function masteryToPercent(m: number): number {
  if (!Number.isFinite(m)) return 0;
  return m <= 1 ? m * 100 : m;
}

/** تصنيف النطاق — null أو قيمة غير منتهية ⇒ unknown (لا افتراض). */
export function classifyMasteryBand(mastery: number | null | undefined): SkillBand {
  if (typeof mastery !== "number" || !Number.isFinite(mastery)) return "unknown";
  const percent = masteryToPercent(mastery);
  if (percent < SKILL_MASTERY_BANDS.basicsBelow) return "basics";
  if (percent < SKILL_MASTERY_BANDS.weakBelow) return "weak";
  if (percent < SKILL_MASTERY_BANDS.reinforceBelow) return "reinforce";
  return "challenge";
}

/* -------------------------------------------------------------------------- */
/* التجميع التراكمي — إعادة استخدام updateTopicMastery كما هي                  */
/* -------------------------------------------------------------------------- */

/**
 * يجمع أدلة موضوع واحد إلى حالة إتقان تراكمية evidence-weighted.
 *
 * يطوي الصفوف بترتيبها عبر updateTopicMastery (الصيغة المثبتة:
 * (prev.correct + cur.correct) / (prev.attempts + cur.attempts)) — نفس
 * النتيجة رياضيًا مهما كان ترتيب الطي لأنها مجموع/مجموع، لكن الطي
 * بترتيب المدخل يحفظ السلوك الحتمي المعتمد في diagnostic-mastery.
 * صف بلا محاولات (attempts = 0) لا يولّد دليلًا (نفس قاعدة «لا دليل بلا
 * أداء» — إجابة/تسليم فارغ لا يصحح).
 */
export function aggregateSkillMastery(rows: readonly SkillEvidenceRow[]): SkillMasteryState | null {
  const real = rows.filter(
    (r) =>
      typeof r.attempts === "number" &&
      Number.isFinite(r.attempts) &&
      r.attempts > 0 &&
      typeof r.correct === "number" &&
      Number.isFinite(r.correct),
  );
  if (real.length === 0) return null;

  let state: MasteryState | null = null;
  const byType: Partial<Record<SkillEvidenceType, number>> = {};
  let subjectId: string | null = null;
  let domain: string | null = null;
  let topic = "";

  for (const row of real) {
    // TopicStat.accuracy لا يقرأه updateTopicMastery (يستخدم total/correct
    // فقط) لكنه مطلوب في النوع — نحسبه صحيحًا بدل قيمة بلا معنى.
    state = updateTopicMastery(state, {
      topic: row.topic,
      total: row.attempts,
      correct: row.correct,
      accuracy: row.attempts > 0 ? row.correct / row.attempts : 0,
    });
    byType[row.evidenceType] = (byType[row.evidenceType] ?? 0) + 1;
    // البيانات الوصفية من أول دليل (حتمية — append-only فالأول هو الأقدم).
    if (!topic) {
      topic = row.topic;
      subjectId = row.subjectId;
      domain = row.domain;
    }
  }

  const mastery = state?.mastery ?? 0;
  return {
    topic,
    subjectId,
    domain,
    mastery,
    attempts: state?.attempts ?? 0,
    correct: state?.correct ?? 0,
    evidenceCount: real.length,
    byType,
    band: classifyMasteryBand(mastery),
  };
}

/**
 * يجمع كل الأدلة مجمّعة حسب (مادة، موضوع) — مفتاح التجميع نفس مفتاح
 * user_weaknesses_unique_scope في القاعدة (coalesce subject + lower topic).
 * ترتيب المخرجات حتمي: بالاسم ثم المادة.
 */
export function aggregateAllSkills(rows: readonly SkillEvidenceRow[]): SkillMasteryState[] {
  const groups = new Map<string, SkillEvidenceRow[]>();
  for (const row of rows) {
    if (typeof row?.attempts !== "number" || !Number.isFinite(row.attempts) || row.attempts <= 0) continue;
    if (typeof row?.correct !== "number" || !Number.isFinite(row.correct)) continue;
    const key = `${row.subjectId ?? ""}|${row.topic.trim().toLowerCase()}`;
    const bucket = groups.get(key);
    if (bucket) bucket.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()]
    .map((group) => aggregateSkillMastery(group))
    .filter((s): s is SkillMasteryState => s !== null)
    .sort((a, b) => a.topic.localeCompare(b.topic) || (a.subjectId ?? "").localeCompare(b.subjectId ?? ""));
}

/* -------------------------------------------------------------------------- */
/* كشف الفجوات (أساسي — صفر LLM)                                               */
/* -------------------------------------------------------------------------- */

/** أدلة المصير: أساس/ضعيف = فجوة. الحد مطابق للثوابت المثبتة أعلاه. */
const GAP_BANDS: ReadonlySet<SkillBand> = new Set(["basics", "weak"]);

/**
 * يكشف الفجوات من حالات الإتقان. الأساس: أي موضوع في نطاق أساس/ضعيف فجوة.
 * «يعطّل ما بعده»: ترتيب أول ظهور للدليل (ترتيب الإدخال — وهو الترتيب
 * الزمني الطبيعي للأدلة append-only) هو ترتيب التقدم؛ فجوة في موضوع ظهر
 * قبل موضوع آخر له أدلة أقوى ⇒ يحجب التقدم منطقيًا.
 * حتمي بالكامل: لا يعيد ترتيب الإدخال أبدًا.
 */
export function detectSkillGaps(states: readonly SkillMasteryState[]): SkillGap[] {
  const gaps: SkillGap[] = [];
  for (let i = 0; i < states.length; i++) {
    const state = states[i];
    if (!GAP_BANDS.has(state.band)) continue;
    const later = states
      .slice(i + 1)
      .filter((s) => s.band === "reinforce" || s.band === "challenge")
      .map((s) => s.topic);
    gaps.push({
      topic: state.topic,
      subjectId: state.subjectId,
      mastery: state.mastery,
      band: state.band,
      blocksLaterEvidence: later.length > 0,
      laterTopicsWithEvidence: later,
    });
  }
  return gaps;
}

/* -------------------------------------------------------------------------- */
/* خطة التدريب المتدرجة + تدرج التحدي                                          */
/* -------------------------------------------------------------------------- */

/** kind لكل نطاق — يطابق PathStepKind ("lesson" | "quiz" | "practice" | "review"). */
export function planStepKindForBand(band: SkillBand): TrainingLadderStep["kind"] | null {
  switch (band) {
    case "basics":
      return "lesson"; // من الأساس — لا تفترض معرفة سابقة
    case "weak":
      return "review";
    case "reinforce":
      return "practice";
    case "challenge":
      return "quiz";
    default:
      return null; // unknown ⇒ لا خطوة (سلوك آمن: null ⇒ لا شيء)
  }
}

/**
 * خطة تدريب متدرجة: الأضعف أولًا (أساس ← ضعيف ← تعزيز ← تحدٍّ)، والحسم
 * بالاسم عند التعادل — حتمية للعرض والاختبار. النطاق unknown لا يدخل.
 */
export function buildTrainingLadder(states: readonly SkillMasteryState[]): TrainingLadderStep[] {
  const bandOrder: Record<SkillBand, number> = {
    basics: 0,
    weak: 1,
    reinforce: 2,
    challenge: 3,
    unknown: 4,
  };
  return states
    .map((s) => ({ state: s, kind: planStepKindForBand(s.band) }))
    .filter((x): x is { state: SkillMasteryState; kind: TrainingLadderStep["kind"] } => x.kind !== null)
    .sort(
      (a, b) =>
        bandOrder[a.state.band] - bandOrder[b.state.band] ||
        a.state.mastery - b.state.mastery ||
        a.state.topic.localeCompare(b.state.topic),
    )
    .map(({ state, kind }) => ({
      topic: state.topic,
      band: state.band,
      kind,
      mastery: state.mastery,
      attempts: state.attempts,
    }));
}

/**
 * مستوى التحدي المقترح لدليل coding_exercise (Phase 8 يملأ difficulty 1..5):
 * نطاق التحدّي يرفع الصعوبة خطوة عن آخر أداء، والتعزيز يبقى عند نفس
 * المستوى، والأساس ينزل لأبسط مستوى. نقي وبلا تجاوز حدود 1..5.
 */
export function suggestedDifficulty(band: SkillBand, lastDifficulty: number | null): number | null {
  const base = typeof lastDifficulty === "number" && Number.isFinite(lastDifficulty)
    ? Math.min(5, Math.max(1, Math.round(lastDifficulty)))
    : null;
  switch (band) {
    case "challenge":
      return base === null ? null : Math.min(5, base + 1);
    case "reinforce":
      return base;
    case "weak":
    case "basics":
      return base === null ? null : Math.max(1, base - 1);
    default:
      return null;
  }
}
