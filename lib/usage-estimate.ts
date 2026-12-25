/**
 * تقديرات التكلفة الموحّدة لكل العمليات — دوال نقية (client + server).
 * الأرقام مطابقة لـ lib/ai/credit-pricing.ts (السيرفر هو مصدر التكلفة النهائي،
 *ودي بس للعرض المسبق للطالب قبل التأكيد).
 */

/** STT — تفريغ الصوت: ~1MB ≈ دقيقة، 0.5 كريدت للدقيقة، سقف 50، حد أدنى 1 */
export const STT_BYTES_PER_MINUTE = 1024 * 1024;
export const STT_CREDITS_PER_MINUTE = 0.5;
export const STT_MAX_CREDITS = 50;
/** TTS — كلام لمذياع: 1 كريدت لكل 500 حرف، حد أدنى 1 */
export const TTS_CHARS_PER_CREDIT = 500;
/** من كام كريدت بنطلب تأكيد مسبق من الطالب؟ */
export const COST_CONFIRM_THRESHOLD_CREDITS = 5;

export function estimateSttMinutesFromBytes(bytes: number): number {
  const b = Number.isFinite(bytes) ? Math.max(0, bytes) : 0;
  return b / STT_BYTES_PER_MINUTE;
}

/** نفس sttCreditCost الحرفي — للعرض المسبق فقط. */
export function estimateSttCreditsFromBytes(bytes: number): number {
  const minutes = estimateSttMinutesFromBytes(bytes);
  const credits = Math.ceil(minutes * STT_CREDITS_PER_MINUTE);
  return Math.min(STT_MAX_CREDITS, Math.max(1, credits));
}

/** نفس ttsCreditCost الحرفي — للعرض المسبق فقط. */
export function estimateTtsCreditsFromChars(chars: number): number {
  const c = Number.isFinite(chars) ? Math.max(0, Math.floor(chars)) : 0;
  return Math.max(1, Math.ceil(c / TTS_CHARS_PER_CREDIT));
}

export type MediaOperation = "stt" | "tts" | "ocr" | "chat";

export interface MediaEstimate {
  operation: MediaOperation;
  credits: number;
  /** دقايق الصوت المقدرة — STT بس */
  approxMinutes?: number;
  requiresConfirmation: boolean;
  messageAr: string;
}

/** تقدير موحّد لأي عملية وسائط/نص — بيستخدمه الـ endpoint والواجهات. */
export function estimateMediaOperation(input: {
  operation: MediaOperation;
  bytes?: number;
  chars?: number;
  seconds?: number;
}): MediaEstimate {
  const { operation } = input;
  if (operation === "stt") {
    const bytes = input.bytes ?? (input.seconds ? (input.seconds / 60) * STT_BYTES_PER_MINUTE : 0);
    const credits = estimateSttCreditsFromBytes(bytes);
    const minutes = estimateSttMinutesFromBytes(bytes);
    return {
      operation,
      credits,
      approxMinutes: Math.round(minutes * 10) / 10,
      requiresConfirmation: credits >= COST_CONFIRM_THRESHOLD_CREDITS,
      messageAr: `التفريغ هيتكلف ≈ ${credits.toLocaleString("ar-EG")} كريدت (${minutes.toFixed(1)} دقيقة صوت مقدرة).`,
    };
  }
  if (operation === "tts") {
    const credits = estimateTtsCreditsFromChars(input.chars ?? 0);
    return {
      operation,
      credits,
      requiresConfirmation: credits >= COST_CONFIRM_THRESHOLD_CREDITS,
      messageAr: `تحويل النص لكلام هيتكلف ≈ ${credits.toLocaleString("ar-EG")} كريدت (${(input.chars ?? 0).toLocaleString("ar-EG")} حرف).`,
    };
  }
  if (operation === "ocr") {
    return {
      operation,
      credits: 1,
      requiresConfirmation: false,
      messageAr: "استخراج النص من الملف = 1 كريدت.",
    };
  }
  const chars = input.chars ?? 0;
  const credits = 1;
  return {
    operation,
    credits,
    requiresConfirmation: chars > 14000,
    messageAr: `الطلب ≈ ${Math.ceil(chars / 2.8).toLocaleString("ar-EG")} توكن برومبت، التكلفة 1 كريدت.`,
  };
}
