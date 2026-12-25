// lib/magic/self-improve.ts
//
// 🔄 حلقة تحسين البرومبت — ماجيك بيتعلم من تقييم الطالب لردوده.
//
// الطالب يقيّم رد ماجيك (👍/👎 + ملاحظة اختيارية) → التقييمات بتتخزن في
// `magic_message_feedback` → كل طلب شات جديد بيجيب ملخص التقييمات الأخيرة
// ويحوّله directive بيتحقن في الـ system prompt — يعني البرومبت حي بيتعدّل
// من تجربة الطالب الفعلية، مش نص ثابت.
//
// Pure بدون AI ولا DB — قابل للاختبار والمشاركة بين السيرفر والواجهة.

export interface SelfImproveInput {
  /** عدد الإعجابات في نافذة التقييم */
  up: number;
  /** عدد عدم الإعجابات في نافذة التقييم */
  down: number;
  /** ملاحظات الطالب على ردود 👎 الأخيرة (الأحدث أولًا) — نص حر قصير */
  notes: string[];
}

export interface SelfImproveStats {
  total: number;
  up: number;
  down: number;
  /** نسبة الرضا 0..100 — تقريب لصحيح، 100 لو مفيش تقييمات */
  satisfaction: number;
}

export const SELF_IMPROVE_WINDOW_DAYS = 14;
/** أقصى عدد ملاحظات بتدخل الـ directive — عشان ما يبوّظش الـ prompt */
export const SELF_IMPROVE_MAX_NOTES = 3;
/** أقصى طول للملاحظة الواحدة داخل الـ directive */
export const SELF_IMPROVE_NOTE_MAX = 120;

export function selfImproveStats(input: SelfImproveInput): SelfImproveStats {
  const total = Math.max(0, input.up) + Math.max(0, input.down);
  const satisfaction = total === 0 ? 100 : Math.round((Math.max(0, input.up) / total) * 100);
  return { total, up: Math.max(0, input.up), down: Math.max(0, input.down), satisfaction };
}

/**
 * بناء directive التحسين الذاتي — فاضي لو مفيش تقييمات كفاية.
 * القاعدة: مفيش لوم عام — بنقل ملاحظات الطالب الحقيقية والاتجاه العام بس.
 */
export function buildSelfImproveDirective(input: SelfImproveInput): string {
  const stats = selfImproveStats(input);
  if (stats.total === 0) return "";

  const lines: string[] = [
    "🔄 تحسين ذاتي — ده تقييم الطالب الفعلي لردودك آخر فترة (استخدمه عشان تطوّر أسلوبك في الرد الجاي، ومتذكرهوش في الرد):",
    `- التقييمات: ${stats.up} مفيد / ${stats.down} مش مفيد (رضا ${stats.satisfaction}%).`,
  ];

  if (stats.satisfaction < 60) {
    lines.push(
      "- رضا الطالب واطي — ردّك الجاي: أخترع أقل، وكن أكثر تحديدًا وعملي، وقدم خطوة واحدة واضحة بدل كلام عام."
    );
  }

  const notes = input.notes
    .map((n) => n.trim())
    .filter(Boolean)
    .slice(0, SELF_IMPROVE_MAX_NOTES)
    .map((n) => (n.length > SELF_IMPROVE_NOTE_MAX ? `${n.slice(0, SELF_IMPROVE_NOTE_MAX)}…` : n));
  if (notes.length > 0) {
    lines.push("- ملاحظات الطالب على ردودك الأخيرة (راجعها في دماغك قبل ما ترد):");
    for (const n of notes) lines.push(`  • ${n}`);
  }

  return lines.join("\n");
}
