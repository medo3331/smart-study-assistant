// lib/language-academy/speaking.ts
//
// Phase 5 — Language Academy: تدريبات التحدث المتدرجة + التصحيح الحتمي.
//
// المسار uses السبسترايت الحالي كما هو: TTS (/api/voice/speak) ينطق الجملة
// المستهدفة، وSTT (/api/voice/transcribe مع language=en بعد جعلها واعية
// باللغة) يفرّغ كلام الطالب. هذا الملف يقيس **المطابقة النصية** بين النص
// المستهدف والتفريغ — حتمية 100%، بلا LLM، بلا كريدت.
//
// نقي 100%: بلا DB، بلا I/O، بلا Date.now.

import type { CefrLevel } from "./cefr";

export interface SpeakingPhrase {
  id: string;
  level: CefrLevel;
  /** الجملة المستهدفة بالإنجليزية — ينطقها TTS ويقارنها التفريغ بها. */
  text: string;
  /** تلميح عربي قصير. */
  hint: string;
}

export const SPEAKING_PHRASES: readonly SpeakingPhrase[] = [
  { id: "sp-a1-1", level: "A1", text: "Hello, my name is Ahmed.", hint: "تحية وتعريف بالاسم" },
  { id: "sp-a1-2", level: "A1", text: "I am from Egypt.", hint: "الجنسية/البلد" },
  { id: "sp-a2-1", level: "A2", text: "I go to school every day.", hint: "روتين يومي" },
  { id: "sp-a2-2", level: "A2", text: "Can I have a coffee, please?", hint: "طلب في مقهى" },
  { id: "sp-b1-1", level: "B1", text: "I have lived here for five years.", hint: "present perfect" },
  { id: "sp-b1-2", level: "B1", text: "Could you repeat that, please?", hint: "طلب إعادة" },
  { id: "sp-b2-1", level: "B2", text: "I wish I had more free time.", hint: "wish + past" },
  { id: "sp-c1-1", level: "C1", text: "Not only did I miss the bus but I was also late.", hint: "inversion" },
];

export interface ClientSpeakingPhrase {
  id: string;
  level: CefrLevel;
  text: string;
  hint: string;
}

/** قصّ عميل آمن — كل الحقول مادة تعلّم، لا يوجد سر. */
export function listClientSpeakingPhrases(level?: CefrLevel): ClientSpeakingPhrase[] {
  return SPEAKING_PHRASES.filter((p) => !level || p.level === level).map((p) => ({
    id: p.id,
    level: p.level,
    text: p.text,
    hint: p.hint,
  }));
}

/* -------------------------------------------------------------------------- */
/* التصحيح الحتمي — مطابقة نصية                                                  */
/* -------------------------------------------------------------------------- */

/** تطبيع النص للمقارنة: صغير، إزالة ترميز/تنسيق، مسافات مضغوطة. */
export function normalizeSpeech(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’'`".,!?;:()\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface SpeakingCheckResult {
  /** مطابقة 0..1 محسوبة منTokens الحقيقية فقط — ليس نسبة مخترَعة. */
  score: number;
  passed: boolean;
  expected: string;
  transcript: string;
}

/** حد الاجتياز — موثّق وحتمي: 60% من كلمات الجملة المستهدفة. */
export const SPEAKING_PASS_RATIO = 0.6;

/**
 * يقيس مطابقة تفريغ STT للجملة المستهدفة: نسبة كلمات الهدف اللي ظهرت في
 * التفريغ (set overlap على الكلمات المطَبَّعة). حتمية بالكامل.
 */
export function scoreSpeakingTranscript(phraseId: string, transcript: string): SpeakingCheckResult | null {
  const phrase = SPEAKING_PHRASES.find((p) => p.id === phraseId);
  if (!phrase) return null;

  const expectedTokens = new Set(normalizeSpeech(phrase.text).split(" ").filter(Boolean));
  const givenTokens = new Set(normalizeSpeech(transcript).split(" ").filter(Boolean));

  let matched = 0;
  for (const token of expectedTokens) {
    if (givenTokens.has(token)) matched += 1;
  }
  const score = expectedTokens.size > 0 ? matched / expectedTokens.size : 0;

  return {
    score: Math.round(score * 100) / 100,
    passed: score >= SPEAKING_PASS_RATIO,
    expected: phrase.text,
    transcript: transcript.trim(),
  };
}
