/* ==========================================================================
   🔎 سياق شات الدرس — استرجاع بالمقاطع (من غير embeddings)
   ============================================================================
   فصلنا هنا عن راوت `/api/lectures/[id]/chat` عشان المنطق ده يتختبَر.
   الفكرة: سياق الدرس بيتقري من السيرفر، ولو المحاضرة أطول من سقف
   الحروف بنختار المقاطع الأقرب لسؤال الطالب بمطابقة كلمات مفتاحية
   معتّمة للعربي — بدل القص الأعمى من أول النص (اللي كان معناه إن
   الإجابة دايمًا من أول المحاضرة).
   ====================================================================== */

import type { TimedSegment } from "./lecture-intensive-prompts";

/** سقف سياق الدرس بالحروف. ~٤٨ ألف حرف ≈ ١٢-١٦ ألف توكن عربي —
 *  مريح جدًا لموديلات المحادثة (نافذة 128k) وبيغطي محاضرة ساعتين. */
export const LECTURE_CONTEXT_MAX_CHARS = 48_000;
/** أقصى مقاطع بترجعهم خطة الاسترجاع للمحاضرات الطويلة. */
export const RETRIEVAL_MAX_SEGMENTS = 60;

/** تطبيع خفيف للعربي عشان مطابقة الكلمات المفتاحية تفضل شغالة:
 *  إزالة التشكيل والتطويل، توحيد الألف والياء والتاء المربوطة،
 *  وتوحيد حالة الحروف اللاتينية (مصطلحات المحاضرات الإنجليزي). */
export function normalizeArabic(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه");
}

/** كلمات السؤال (عربي/إنجليزي) اللي هنبحث بيها في المقاطع. */
export function queryTokens(text: string): string[] {
  return normalizeArabic(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length >= 2);
}

/**
 * اختيار المقاطع الأقرب للسؤال — استرجاع بالتداخل المعجمي.
 * محاضرة أطول من السقف؟ بدل ما نقص أول نص، بنرصّ المقاطع بعدد الكلمات
 * المفتاحية المشتركة مع سؤال الطالب وناخد الأعلى (بحد أقصى مقاطع وحروف).
 */
export function retrieveSegments(
  question: string,
  segments: TimedSegment[],
  maxChars: number,
): TimedSegment[] {
  const tokens = new Set(queryTokens(question));
  const scored = segments
    .map((seg) => {
      const segTokens = queryTokens(seg.text);
      let hits = 0;
      for (const t of segTokens) if (tokens.has(t)) hits += 1;
      return { seg, hits };
    })
    .filter((s) => s.hits > 0)
    .sort((a, b) => b.hits - a.hits);

  const picked: TimedSegment[] = [];
  let used = 0;
  for (const { seg } of scored) {
    if (picked.length >= RETRIEVAL_MAX_SEGMENTS || used + seg.text.length > maxChars) break;
    picked.push(seg);
    used += seg.text.length;
  }
  // لو السؤال مالوش أي تقاطع (سؤال عام) — ناخد بداية الدرس كسياق
  // تمهيدي بدل ما نرجّع سياق فاضي.
  if (picked.length === 0) {
    for (const seg of segments) {
      if (picked.length >= RETRIEVAL_MAX_SEGMENTS || used + seg.text.length > maxChars) break;
      picked.push(seg);
      used += seg.text.length;
    }
  }
  // نرجّعهم بترتيبهم الأصلي في المحاضرة عشان القراءة تبقى منطقية.
  return picked.sort((a, b) => a.index - b.index);
}

/** نص الدرس بعلامات المقاطع [S..] — المصدر اللي الموديل بيستشير به. */
export function segmentContext(segments: TimedSegment[]): string {
  return segments.map((s) => `[S${s.index}] ${s.text}`).join("\n");
}
