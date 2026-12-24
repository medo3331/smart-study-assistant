/* ==========================================================================
   lib/skill-mastery-view.ts — Phase 3: إتقان المهارات لواجهة /dashboard/progress
   --------------------------------------------------------------------------
   يحوّل صفوف user_weaknesses (الكاتب الموحد: refresh_user_skill_mastery في
   db/166-skill-evidence.sql) إلى بنود عرض جاهزة للرسم. نقي 100%: لا DB، لا
   I/O، لا Date.now — نفس عقد lib/diagnostic-mastery.ts و lib/ai/skill-mastery.ts
   حتى تبقى الحسابات قابلة للإثبات بـ tests.

   ⚠️ قاعدة «لا أرقام مخترَعة»:
     • النسبة تعرض فقط من correct/attempts الحقيقية أو mastery_level المحفوظ.
     • صف بلا denominator ولا ratio ⇒ band = "unknown" ونسبة = null — لا تخمين.
   ========================================================================== */

import {
  classifyMasteryBand,
  masteryToPercent,
  planStepKindForBand,
  type SkillBand,
} from "@/lib/ai/skill-mastery";

/** الصف كما يقرأه الكلاينت من user_weaknesses (RLS: المالك يقرأ صفوفه فقط). */
export interface UserWeaknessRow {
  topic_name?: unknown;
  subject_id?: unknown;
  mastery_level?: unknown;
  attempts?: unknown;
  correct?: unknown;
  error_count?: unknown;
}

export type MasteryStepKind = "lesson" | "review" | "practice" | "quiz";

/** بند عرض إتقان موضوع واحد. */
export interface SkillMasteryViewItem {
  topic: string;
  band: SkillBand;
  /** 0..100 من بيانات حقيقية — null عند عدم كفاية البيانات (لا نسبة مخترَعة). */
  percent: number | null;
  attempts: number;
  correct: number;
  /** الخطوة المقترحة من تدرج التدريب (planStepKindForBand) — null لنطاق unknown. */
  stepKind: MasteryStepKind | null;
}

/** الترتيب: الأضعف أولًا (basics ← weak ← reinforce ← challenge ← unknown). */
const BAND_ORDER: Record<SkillBand, number> = {
  basics: 0,
  weak: 1,
  reinforce: 2,
  challenge: 3,
  unknown: 4,
};

function finiteInt(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : null;
}

/**
 * يبني بنود العرض من صفوف user_weaknesses. الترتيب حتمي: النطاق ثم الإتقان
 * ثم الاسم — الأضعف أولًا للعرض، وبدون أي إعادة ترتيب اعتباطية.
 */
export function skillMasteryViewFromRows(
  rows: readonly UserWeaknessRow[],
): SkillMasteryViewItem[] {
  const items: SkillMasteryViewItem[] = [];

  for (const row of rows) {
    const topic = typeof row?.topic_name === "string" ? row.topic_name.trim() : "";
    if (!topic) continue;

    const attempts = finiteInt(row.attempts) ?? 0;
    let correct = finiteInt(row.correct) ?? 0;
    // correct <= attempts هو القيد في القاعدة — نقبله فقط إن كان denominator حقيقي.
    if (attempts > 0) correct = Math.min(correct, attempts);
    else correct = 0;

    // الإتقان: من العدّادات الحقيقية أولًا، وإلا من النسبة المحفوظة، وإلا unknown.
    let mastery: number | null = null;
    if (attempts > 0) {
      mastery = correct / attempts;
    } else if (
      typeof row.mastery_level === "number" &&
      Number.isFinite(row.mastery_level) &&
      row.mastery_level >= 0
    ) {
      mastery = row.mastery_level;
    }

    const band: SkillBand = mastery === null ? "unknown" : classifyMasteryBand(mastery);
    items.push({
      topic,
      band,
      percent: mastery === null ? null : Math.round(masteryToPercent(mastery)),
      attempts,
      correct,
      stepKind: planStepKindForBand(band),
    });
  }

  return items.sort(
    (a, b) =>
      BAND_ORDER[a.band] - BAND_ORDER[b.band] ||
      (a.percent ?? Number.POSITIVE_INFINITY) - (b.percent ?? Number.POSITIVE_INFINITY) ||
      a.topic.localeCompare(b.topic),
  );
}
