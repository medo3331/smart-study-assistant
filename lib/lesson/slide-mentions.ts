/* ==========================================================================
   📄 «شريحة N» في نصوص المساعد — تحليل نقي قابل للاختبار
   ============================================================================
   المساعد بيستشهد بالشرائح بصيغة ثابتة «【شريحة N】» (تعليمة retrievalContextLine)،
   وعمليًا بيصيغها أحيانًا «شريحة N» / «صفحة N» / «slide N». المكوّن بيفكّ النص
   لمقاطع (نص / ذكر شريحة) عشان شيبس «📄 شريحة N» القابلة للضغط في UnifiedChat،
   والمستكشف بيفتح الشريحة المطلوبة عبر nonce في الـ provider.
   الأرقام لاتينية بس (مخرجات الموديل والوحدات كلها لاتينية) — بدون تطبيع هندي.
   ========================================================================== */

export type SlideMentionSegment =
  | { kind: "text"; text: string }
  | { kind: "slide"; number: number; match: string };

const SLIDE_MENTION_RE =
  /[【[]?\s*(?:ال)?(?:شريحة|صفحة|slide)\s*[:#]?\.?\s*(\d{1,3})\s*[】\]]?/gi;

/**
 * splitSlideMentions — تقسيم نص المساعد لمقاطع نص وذكر شرائح.
 * الذكر بيشمل الأقواس المحيطة الاختيارية 【…】 / […] لو لاصقة بالصيغة.
 */
export function splitSlideMentions(text: string): SlideMentionSegment[] {
  if (!text) return [];
  const segments: SlideMentionSegment[] = [];
  let last = 0;
  for (const m of text.matchAll(SLIDE_MENTION_RE)) {
    const start = m.index ?? 0;
    if (start > last) segments.push({ kind: "text", text: text.slice(last, start) });
    segments.push({ kind: "slide", number: Number(m[1]), match: m[0] });
    last = start + m[0].length;
  }
  if (last < text.length) segments.push({ kind: "text", text: text.slice(last) });
  return segments;
}

/** collectSlideNumbers — أرقام الشرائح المذكورة (فريدة، بترتيب الظهور). */
export function collectSlideNumbers(text: string): number[] {
  const out: number[] = [];
  for (const seg of splitSlideMentions(text)) {
    if (seg.kind === "slide" && !out.includes(seg.number)) out.push(seg.number);
  }
  return out;
}
