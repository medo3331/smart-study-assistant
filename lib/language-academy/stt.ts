// lib/language-academy/stt.ts
//
// Phase 5 — Language Academy: STT واعي باللغة (Whitelist: عربي/إنجليزي).
//
// كان /api/voice/transcribe hardcoded على "ar" وuseMic على "ar-EG".
// هنا whitelist مركزي واحد تستخدمه الراوتات والهوك:
//   - normalizeSttLanguage: يقبل "ar"|"en" فقط، else null (رفض آمن).
//   - whisperLanguageCode: كود المزود (Groq Whisper).
//   - browserRecognitionLang:.lang لمتصفح Web Speech API.
//
// نقي 100%: بلا I/O — قابل للاختبار مباشرة.

export const STT_LANGUAGES = ["ar", "en"] as const;
export type SttLanguage = (typeof STT_LANGUAGES)[number];

export const DEFAULT_STT_LANGUAGE: SttLanguage = "ar";

/** يقبل فقط القيم في الـ whitelist — أي قيمة أخرى ⇒ null (يُرفض الطلب). */
export function normalizeSttLanguage(value: unknown): SttLanguage | null {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  return (STT_LANGUAGES as readonly string[]).includes(v) ? (v as SttLanguage) : null;
}

/** كود لغة Whisper (Groq) — نفس الرموز ar/en. */
export function whisperLanguageCode(lang: SttLanguage): "ar" | "en" {
  return lang;
}

/** lang لمتصفح Web Speech API (SpeechRecognition). */
export function browserRecognitionLang(lang: SttLanguage): "ar-EG" | "en-US" {
  return lang === "en" ? "en-US" : "ar-EG";
}
