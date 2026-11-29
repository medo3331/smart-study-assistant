/**
 * برامج التدريب الأسبوعية (OSM-style) — العقد المشترك بين الواجهة والسيرفر (db/150).
 *
 * ⚠️ البرامج الأربعة لازم تفضل مطابقة لقيود football_training_programs و
 *    تأثيرات football_train_program في db/150-programs.sql:
 *   - attacking → بونص +١ على spd/sho/dri
 *   - defensive → بونص +١ على def/phy/gk
 *   - fitness   → كلفة -٢٥٪ (حد أدنى ٥٠) من غير بونص
 *   - balanced  → زي القواعد العادية (وغياب البرنامج = balanced).
 * الاختبارات بتضمن التطابق (tests/football-programs.test.ts).
 *
 * كل الكتابة عبر RPCs سيرفر-أوثوريتيتيف — سقف ٣٠ جلسة برنامج/أسبوع لكل نادي
 * بيحسبه السيرفر من coin_ledger — الواجهة للعرض بس.
 */

export const FOOTBALL_PROGRAM_IDS = ["balanced", "attacking", "defensive", "fitness"] as const;
export type FootballProgram = (typeof FOOTBALL_PROGRAM_IDS)[number];

/** السقف الأسبوعي — نفس السيرفر في db/150 */
export const FOOTBALL_PROGRAM_WEEKLY_CAP = 30;

export type FootballProgramMeta = {
  label: string;
  desc: string;
  /** السمات المتأثرة بالبونص — فاضية لـ balanced/fitness */
  stats: string[];
  /** نسبة الكلفة (fitness = 0.75) */
  costFactor: number;
  icon: string;
};

/** نفس تأثيرات db/150 بالظبط */
export const PROGRAMS: Record<FootballProgram, FootballProgramMeta> = {
  balanced: {
    label: "متوازن",
    desc: "زي القواعد العادية — من غير بونص ولا خصم",
    stats: [],
    costFactor: 1,
    icon: "⚖️",
  },
  attacking: {
    label: "هجومي",
    desc: "بونص +١ مكسب على سمات الهجوم",
    stats: ["spd", "sho", "dri"],
    costFactor: 1,
    icon: "⚔️",
  },
  defensive: {
    label: "دفاعي",
    desc: "بونص +١ مكسب على سمات الدفاع",
    stats: ["def", "phy", "gk"],
    costFactor: 1,
    icon: "🛡️",
  },
  fitness: {
    label: "لياقة",
    desc: "كلفة التدريب -٢٥٪ (حد أدنى ٥٠) — من غير بونص",
    stats: [],
    costFactor: 0.75,
    icon: "💪",
  },
};

/** بونص البرنامج على سمة معينة — نفس منطق football_train_program في db/150 */
export function programStatBonus(program: string, stat: string): number {
  const meta = PROGRAMS[program as FootballProgram];
  if (!meta) return 0;
  return meta.stats.includes(stat) ? 1 : 0;
}

/** تكلفة جلسة البرنامج من التكلفة الأساسية — نفس معادلة السيرفر (حد أدنى ٥٠) */
export function programCost(baseCost: number, program: string): number {
  const meta = PROGRAMS[program as FootballProgram];
  if (!meta) return baseCost;
  return Math.max(50, Math.round(baseCost * meta.costFactor));
}

/** شكل رد football_program_get() */
export type FootballProgramState = {
  program: FootballProgram;
  week_started_at: string;
  sessions_used: number;
  sessions_left: number;
  effect: string;
};
