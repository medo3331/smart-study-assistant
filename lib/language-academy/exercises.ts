// lib/language-academy/exercises.ts
//
// Phase 5 — Language Academy: بنك تمارين القواعد والقراءة والاستماع.
//
// القواعد الأمنية (نفس عقد lib/academy/placement.ts و lib/lab):
//   - الإجابة الصحيحة (answer/accept) **سيرفر-فقط** — ما يخرج للعميل هو
//     buildClientExercise: النص والخيارات فقط، بلا أي مؤشر إجابة.
//   - التصحيح حتمي بالكامل: نفس الإجابة ⇒ نفس النتيجة دايمًا.
//   - `passage` للقراءة/الاستماع هو مادة التعلّم نفسها (يُقرأ بصوت عبر TTS
//     الحالي) — ليس سرًا، لكن answer/accept يظل سيرفر-فقط.
//
// نقي 100%: بلا DB، بلا I/O، بلا Date.now، بلا LLM — التمارين deterministic
// ولا تستهلك كريدت AI.

import type { CefrLevel } from "./cefr";

export type LanguageExerciseSkill = "grammar" | "reading" | "listening";

export interface LanguageExercise {
  id: string;
  skill: LanguageExerciseSkill;
  level: CefrLevel;
  /** موضوع الفرع — يغذي topic_name في أدلة الإتقان: `${skill}:${topic}`. */
  topic: string;
  prompt: string;
  /** مادة القراءة/الاستماع (اختياري) — للـ listening تُقرأ بصوت TTS. */
  passage?: string;
  /** خيارات اختيار من متعدد (اختياري) — مع answer كرقم فهرس. */
  options?: string[];
  /** سيرفر-فقط: فهرس الخيار الصحيح (لاختيار من متعدد) أو النص المتوقع (لإكمال). */
  answer: number | string;
  /** سيرفر-فقط: إجابات بديلة مقبولة للإكمال النصي (تُطَبَّع قبل المقارنة). */
  accept?: string[];
}

/* -------------------------------------------------------------------------- */
/* البنك — حتمي ومحلي، موزّع على المهارات والمستويات                            */
/* -------------------------------------------------------------------------- */

export const LANGUAGE_EXERCISES: readonly LanguageExercise[] = [
  // ── Grammar A1/A2 ───────────────────────────────────────────────────
  {
    id: "gr-a1-1",
    skill: "grammar",
    level: "A1",
    topic: "to-be",
    prompt: "Complete: “I ___ a student.”",
    answer: "am",
    accept: ["am"],
  },
  {
    id: "gr-a2-1",
    skill: "grammar",
    level: "A2",
    topic: "present-simple",
    prompt: "Choose the correct form: “She ___ to school every day.”",
    options: ["go", "goes", "going", "gone"],
    answer: 1,
  },
  {
    id: "gr-a2-2",
    skill: "grammar",
    level: "A2",
    topic: "past-simple",
    prompt: "Complete: “Yesterday we ___ a film.” (watch)",
    answer: "watched",
    accept: ["watched"],
  },
  {
    id: "gr-b1-1",
    skill: "grammar",
    level: "B1",
    topic: "present-perfect",
    prompt: "Choose the correct sentence:",
    options: [
      "I have lived here since five years.",
      "I have lived here for five years.",
      "I lived here since five years.",
      "I am living here for five years.",
    ],
    answer: 1,
  },
  {
    id: "gr-b1-2",
    skill: "grammar",
    level: "B1",
    topic: "conditionals",
    prompt: "Complete: “If I ___ rich, I would travel.”",
    options: ["am", "was/were", "were being", "have been"],
    answer: 1,
  },
  {
    id: "gr-b2-1",
    skill: "grammar",
    level: "B2",
    topic: "wish",
    prompt: "Complete: “I wish I ___ more free time.”",
    options: ["have", "had", "would have", "having"],
    answer: 1,
  },
  {
    id: "gr-c1-1",
    skill: "grammar",
    level: "C1",
    topic: "inversion",
    prompt: "Choose the correct sentence:",
    options: [
      "Not only I missed the bus but also I was late.",
      "Not only did I miss the bus but I was also late.",
      "Not only I did miss the bus but also late I was.",
      "Not only missed I the bus but I was late too.",
    ],
    answer: 1,
  },
  // ── Reading ─────────────────────────────────────────────────────────
  {
    id: "rd-a2-1",
    skill: "reading",
    level: "A2",
    topic: "daily-routine",
    passage: "My name is Sara. I live in Cairo. I wake up at seven. I drink tea and go to work by bus.",
    prompt: "What time does Sara wake up?",
    options: ["At six.", "At seven.", "At eight.", "At nine."],
    answer: 1,
  },
  {
    id: "rd-b1-1",
    skill: "reading",
    level: "B1",
    topic: "postponement",
    passage: "The meeting was postponed because the manager was ill. It will be rescheduled next week.",
    prompt: "Why was the meeting postponed?",
    options: [
      "Because it was online.",
      "Because the manager was ill.",
      "Because it was next week.",
      "Because Sara was ill.",
    ],
    answer: 1,
  },
  {
    id: "rd-b2-1",
    skill: "reading",
    level: "B2",
    topic: "contrast",
    passage: "Although the task seemed simple, it required careful planning and several revisions.",
    prompt: "What is the main idea of the passage?",
    options: [
      "The task was easy.",
      "The task looked easy but needed care.",
      "Planning is unnecessary.",
      "The task was impossible.",
    ],
    answer: 1,
  },
  // ── Listening (النص يُقرأ بصوت عبر TTS الحالي) ──────────────────────
  {
    id: "ls-a1-1",
    skill: "listening",
    level: "A1",
    topic: "greetings",
    passage: "Hello! My name is Omar. I am from Egypt. Nice to meet you!",
    prompt: "What is the speaker's name?",
    options: ["Sara", "Omar", "Ahmed", "Ali"],
    answer: 1,
  },
  {
    id: "ls-a2-1",
    skill: "listening",
    level: "A2",
    topic: "at-the-cafe",
    passage: "Good morning! Can I have a coffee and a sandwich, please? Sure! Anything else? No, thank you. That's all.",
    prompt: "What did the customer order?",
    options: ["Tea and cake", "Coffee and a sandwich", "Juice and bread", "Water only"],
    answer: 1,
  },
  {
    id: "ls-b1-1",
    skill: "listening",
    level: "B1",
    topic: "job-interview",
    passage: "Tell me about yourself. — I have five years of experience in marketing, and I am good at teamwork and communication.",
    prompt: "How many years of experience does the candidate have?",
    options: ["Three years", "Four years", "Five years", "Six years"],
    answer: 2,
  },
];

/* -------------------------------------------------------------------------- */
/* الواجهة الآمنة للعميل                                                         */
/* -------------------------------------------------------------------------- */

export interface ClientLanguageExercise {
  id: string;
  skill: LanguageExerciseSkill;
  level: CefrLevel;
  topic: string;
  prompt: string;
  passage?: string;
  options?: string[];
}

/** قصّ عميل آمن — بلا answer وبلا accept وبلا أي حقل إجابة. */
export function buildClientExercise(ex: LanguageExercise): ClientLanguageExercise {
  const out: ClientLanguageExercise = {
    id: ex.id,
    skill: ex.skill,
    level: ex.level,
    topic: ex.topic,
    prompt: ex.prompt,
  };
  if (ex.passage) out.passage = ex.passage;
  if (ex.options) out.options = [...ex.options];
  return out;
}

export function listClientExercises(filter?: {
  skill?: LanguageExerciseSkill;
  level?: CefrLevel;
}): ClientLanguageExercise[] {
  return LANGUAGE_EXERCISES.filter(
    (ex) =>
      (!filter?.skill || ex.skill === filter.skill) &&
      (!filter?.level || ex.level === filter.level),
  ).map(buildClientExercise);
}

/* -------------------------------------------------------------------------- */
/* التصحيح الحتمي                                                                */
/* -------------------------------------------------------------------------- */

export interface ExerciseCheckResult {
  correct: boolean;
  // ⚠️ لا حقل للإجابة الصحيحة هنا عن قصد: النتيجة دي بتروح للعميل عبر
  // الراوت، ومفتاح الإجابات سيرفر-فقط — العميل يشوف صح/غلط ويعيد المحاولة.
}

/** تطبيع الإجابة النصية: صغير، بدون ترميز، مسافات مضغوطة. */
export function normalizeExerciseAnswer(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’'`]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * يصحّح إجابة العميل حتميًا. المدخل: { exerciseId, choice? (index) ، text? } —
 * أي تمرين مجهول ⇒ null (سلوك آمن). لا يثق بأي إجابة مرسلة من العميل،
 * والنتيجة فيها correct فقط — بلا أي كشف للمفتاح.
 */
export function checkExerciseAnswer(
  exerciseId: string,
  input: { choice?: unknown; text?: unknown },
): ExerciseCheckResult | null {
  const ex = LANGUAGE_EXERCISES.find((e) => e.id === exerciseId);
  if (!ex) return null;

  if (typeof ex.answer === "number") {
    // اختيار من متعدد — العميل يرسل فهرس الخيار فقط.
    const choice = typeof input.choice === "number" && Number.isFinite(input.choice) ? Math.trunc(input.choice) : -1;
    return { correct: choice === ex.answer };
  }

  // إكمال نصي — مقارنة مطبَّعة ضد answer + accept.
  const given = normalizeExerciseAnswer(typeof input.text === "string" ? input.text : "");
  const accepted = [ex.answer, ...(ex.accept ?? [])].map(normalizeExerciseAnswer);
  return { correct: accepted.includes(given) };
}
