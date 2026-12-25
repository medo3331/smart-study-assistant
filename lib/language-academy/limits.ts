// lib/language-academy/limits.ts
//
// Phase 5 — Language Academy: حدود الاستخدام وسقوف المدخلات (سيرفر-فقط).
// القيم مستقلة عن المزود — تُفرض قبل النداء (نمط lib/lab/limits.ts).

/** حد اندفاع تصحيح الكتابة (AI مدفوع) — 6 طلبات كل 5 دقائق لكل طالب. */
export const LANGUAGE_WRITE_BURST_LIMIT = 6;
/** حد اندفاع تصحيح التمارين الحتمية (مجانة — حماية من الإساءة فقط). */
export const LANGUAGE_EXERCISE_BURST_LIMIT = 30;
/** حد اندفاع تدريبات التحدث (يستهلك STT خارجيًا — حد محافظ). */
export const LANGUAGE_SPEAK_BURST_LIMIT = 20;
/** حد اندفاع مراجعة المفردات (Leitner — محلي، حماية خفيفة). */
export const LANGUAGE_VOCAB_BURST_LIMIT = 60;

export const LANGUAGE_BURST_WINDOW_MS = 5 * 60_000;

/** أقصى طول لنص الكتابة (حرف) — يطابق WRITING_MAX_TEXT_CHARS. */
export const LANGUAGE_WRITE_MAX_CHARS = 2_000;
/** أقل طول لنص الكتابة meaningful — أقل من كده مش تصحيح مفيد. */
export const LANGUAGE_WRITE_MIN_CHARS = 10;
/** أقصى طول لتفريغ STT مرسل لتصحيح التحدث. */
export const LANGUAGE_TRANSCRIPT_MAX_CHARS = 1_000;

/** رسائل فشل لطيفة موحدة — عربية، بلا تفاصيل بنية داخلية. */
export const LANGUAGE_ERRORS = {
  EMPTY_TEXT: "اكتب نصًا بالإنجليزية الأول عشان أصححه.",
  TEXT_TOO_SHORT: "النص قصير أوي — اكتب جملة أو جملتين على الأقل.",
  TEXT_TOO_LARGE: "النص أكبر من الحد المسموح (2000 حرف).",
  INVALID_LANGUAGE: "لغة التعرف غير مدعومة — المتاح: عربي (ar) أو إنجليزي (en).",
  NOT_FOUND: "التمرین أو الجملة غير موجودة.",
  EMPTY_RESPONSE: "مقدرتش أجيب تصحيح دلوقتي — جرب تاني.",
} as const;
