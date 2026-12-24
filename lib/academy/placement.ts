// lib/academy/placement.ts
//
// Phase 4 — اختبار تحديد المستوى لأكاديمية البرمجة (نقي، server-scored).
//
// القواعد الأمنية (نمط lesson_quiz_attempts):
//   - الإجابات الصحيحة (correctIndex) **سيرفر-فقط** — ما يخرج للعميل هو
//     buildClientPlacementQuiz: نص السؤال والخيارات فقط، بلا أي مؤشر إجابة.
//   - التصحيح حتمي بالكامل: نفس الإجابات ⇒ نفس النتيجة دايمًا (قابلة للاختبار).
//   - العميل يرسل { questionId, choice } فقط — السيرفر يجلب الإجابة الصحيحة
//     من البنك المحلي، ولا يثق بأي قيمة مرسلة عن الإجابة الصحيحة.
//
// المستويات (A1-like): beginner (مبتدئ تمامًا) / elementary (أساسي) /
// intermediate (متوسط) — تُحوّل لroadmap عبر startingLessonIdForLevel.

import {
  startingLessonIdForLevel,
  type AcademyLevel,
} from "./curriculum";

export { startingLessonIdForLevel };
export type { AcademyLevel };

export interface PlacementQuestion {
  id: string;
  /** موضوع السؤال — لتغذية تقرير Result لكل موضوع. */
  topic: string;
  prompt: string;
  options: string[];
  /** سيرفر-فقط: فهرس الإجابة الصحيحة داخل options. */
  correctIndex: number;
}

/** بنك الأسئلة — حتمي ومحلي، مرتب من الأسهل للأصعب. */
export const PLACEMENT_QUESTIONS: readonly PlacementQuestion[] = [
  {
    id: "pq-variables",
    topic: "variables",
    prompt: "أي مما يلي يعرّف متغير نصي (string) في بايثون بشكل صحيح؟",
    options: [
      "name = 'Ahmed'",
      "string name = 'Ahmed'",
      "var name: string = 'Ahmed'",
      "name := 'Ahmed'",
    ],
    correctIndex: 0,
  },
  {
    id: "pq-type",
    topic: "variables",
    prompt: "ما ناتج type(10) في بايثون؟",
    options: ["<class 'str'>", "<class 'int'>", "<class 'float'>", "<class 'bool'>"],
    correctIndex: 1,
  },
  {
    id: "pq-input",
    topic: "input-output",
    prompt: "كيف تقرأ رقمًا صحيحًا من المدخل وتخزّنه في n؟",
    options: [
      "n = input()",
      "n = int(input())",
      "n = readInt()",
      "n = scanf('%d')",
    ],
    correctIndex: 1,
  },
  {
    id: "pq-print",
    topic: "input-output",
    prompt: "أي كود يطبع النص Hello متبوعًا بسطر جديد ثم الرقم 5؟",
    options: [
      "print('Hello', 5)",
      "print('Hello\\n5')",
      "echo 'Hello'; echo 5",
      "console.log('Hello', 5)",
    ],
    correctIndex: 1,
  },
  {
    id: "pq-condition",
    topic: "conditions",
    prompt: "أي شرط يتحقق عندما تكون x تساوي 10 بالضبط؟",
    options: ["if x = 10:", "if x == 10:", "if x := 10:", "if x === 10:"],
    correctIndex: 1,
  },
  {
    id: "pq-loop-range",
    topic: "loops",
    prompt: "أي حلقة تطبع الأرقام من 1 إلى 5 (كل رقم في سطر)؟",
    options: [
      "for i in range(1, 5): print(i)",
      "for i in range(1, 6): print(i)",
      "for i in range(5, 1): print(i)",
      "while i < 5: print(i)",
    ],
    correctIndex: 1,
  },
  {
    id: "pq-function",
    topic: "functions",
    prompt: "كيف تَعرف دالة تجمع رقمين وترجع ناتج جمعهما؟",
    options: [
      "function add(a, b) { return a + b; }",
      "def add(a, b): return a + b",
      "def add(a, b) { return a + b; }",
      "fn add(a, b) => a + b",
    ],
    correctIndex: 1,
  },
  {
    id: "pq-list",
    topic: "lists-dicts",
    prompt: "كيف تصل للعنصر الأول في القائمة fruits = ['apple', 'banana']؟",
    options: ["fruits[1]", "fruits[0]", "fruits('apple')", "fruits->0"],
    correctIndex: 1,
  },
] as const;

/* -------------------------------------------------------------------------- */
/* الواجهة الآمنة للعميل                                                      */
/* -------------------------------------------------------------------------- */

export interface ClientPlacementQuestion {
  id: string;
  topic: string;
  prompt: string;
  options: string[];
}

/** قصّ عميل آمن — بلا correctIndex وبلا أي حقل إجابة. */
export function buildClientPlacementQuiz(): ClientPlacementQuestion[] {
  return PLACEMENT_QUESTIONS.map((q) => ({
    id: q.id,
    topic: q.topic,
    prompt: q.prompt,
    options: [...q.options],
  }));
}

/* -------------------------------------------------------------------------- */
/* التصحيح الحتمي                                                              */
/* -------------------------------------------------------------------------- */

export interface PlacementReport {
  level: AcademyLevel;
  levelLabel: string;
  correctCount: number;
  totalCount: number;
  /** نسبة التصحيح 0..100 محسوبة من الإجابات الحقيقية فقط. */
  percent: number;
  /** الدرس الذي يبدأ منه المسار المخصص. */
  startingLessonId: string;
  /** نتائج لكل موضوع (للعرض التفصيلي). */
  byTopic: { topic: string; correct: number; total: number }[];
}

const LEVEL_LABELS: Record<AcademyLevel, string> = {
  beginner: "مبتدئ تمامًا",
  elementary: "أساسي",
  intermediate: "متوسط",
};

/** حدود المستوى بنسبة التصحيح — حتمية وموثقة. */
export const PLACEMENT_THRESHOLDS = {
  intermediateAbove: 75,
  elementaryAbove: 40,
} as const;

/**
 * يصحّح إجابات العميل سيرفر-سايد. المدخل: مصفوفة { questionId, choice } فقط —
 * أي questionId مجهول أو choice خارج المدى يُعدّ إجابة خاطئة (سلوك آمن).
 */
export function scorePlacement(
  answers: readonly { questionId: string; choice: number }[],
): PlacementReport {
  const byId = new Map(PLACEMENT_QUESTIONS.map((q) => [q.id, q]));
  const chosen = new Map<string, number>();
  for (const a of answers) {
    if (typeof a?.questionId === "string" && byId.has(a.questionId)) {
      chosen.set(a.questionId, Math.trunc(a.choice));
    }
  }

  let correct = 0;
  const topicStats = new Map<string, { correct: number; total: number }>();
  for (const q of PLACEMENT_QUESTIONS) {
    const bucket = topicStats.get(q.topic) ?? { correct: 0, total: 0 };
    bucket.total += 1;
    const choice = chosen.get(q.id);
    if (choice !== undefined && choice === q.correctIndex) {
      bucket.correct += 1;
      correct += 1;
    }
    topicStats.set(q.topic, bucket);
  }

  const total = PLACEMENT_QUESTIONS.length;
  const percent = total > 0 ? Math.round((correct / total) * 100) : 0;
  const level: AcademyLevel =
    percent >= PLACEMENT_THRESHOLDS.intermediateAbove
      ? "intermediate"
      : percent >= PLACEMENT_THRESHOLDS.elementaryAbove
        ? "elementary"
        : "beginner";

  return {
    level,
    levelLabel: LEVEL_LABELS[level],
    correctCount: correct,
    totalCount: total,
    percent,
    startingLessonId: startingLessonIdForLevel(level),
    byTopic: [...topicStats.entries()].map(([topic, s]) => ({ topic, ...s })),
  };
}
