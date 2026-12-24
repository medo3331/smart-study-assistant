// lib/language-academy/cefr.ts
//
// Phase 5 — Language Academy: مستويات CEFR (A1..C2) + اختبار تحديد مستوى
// سيرفر-سايد حتمي + خطة شخصية مبنية على المستوى والهدف.
//
// القواعد الأمنية (نفس عقد lib/academy/placement.ts):
//   - الإجابات الصحيحة (answer) **سيرفر-فقط** — ما يخرج للعميل هو
//     buildClientPlacementQuiz: نص السؤال والخيارات فقط، بلا أي مؤشر إجابة.
//   - التصحيح حتمي بالكامل: نفس الإجابات ⇒ نفس النتيجة دايمًا (قابل للاختبار).
//   - العميل يرسل { questionId, choice } فقط — السيرفر يجلب الإجابة الصحيحة
//     من البنك المحلي، ولا يثق بأي قيمة مرسلة عن الإجابة الصحيحة.
//
// نقي 100%: بلا DB، بلا I/O، بلا Date.now، بلا LLM.

import { CEFR_LEVEL_LABELS } from "./labels";

export const CEFR_LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;
export type CefrLevel = (typeof CEFR_LEVELS)[number];

export function isCefrLevel(value: unknown): value is CefrLevel {
  return typeof value === "string" && (CEFR_LEVELS as readonly string[]).includes(value);
}

/** أهداف التعلم — whitelist حتمي (يُخزَّن في language_academy_profiles.goal). */
export const LANGUAGE_GOALS = ["general", "travel", "work", "exam", "conversation"] as const;
export type LanguageGoal = (typeof LANGUAGE_GOALS)[number];

export function isLanguageGoal(value: unknown): value is LanguageGoal {
  return typeof value === "string" && (LANGUAGE_GOALS as readonly string[]).includes(value);
}

/* -------------------------------------------------------------------------- */
/* بنك أسئلة التحديد — 3 أسئلة لكل مستوى، من الأسهل للأصعب                     */
/* -------------------------------------------------------------------------- */

export interface PlacementQuestion {
  id: string;
  level: CefrLevel;
  /** مهارة يقيسها السؤال — لتغذية التقرير التفصيلي. */
  skill: "grammar" | "vocabulary" | "reading";
  /** نص السؤال بالإنجليزية — هو نفسه مادة الاختبار. */
  prompt: string;
  options: string[];
  /** سيرفر-فقط: فهرس الإجابة الصحيحة داخل options. */
  correctIndex: number;
}

export const PLACEMENT_QUESTIONS: readonly PlacementQuestion[] = [
  // ── A1 ──────────────────────────────────────────────────────────────
  {
    id: "pq-a1-1",
    level: "A1",
    skill: "grammar",
    prompt: "Choose the correct sentence:",
    options: ["She is a student.", "She are a student.", "She be a student.", "She were a student."],
    correctIndex: 0,
  },
  {
    id: "pq-a1-2",
    level: "A1",
    skill: "vocabulary",
    prompt: "What does “apple” mean?",
    options: ["تفاحة", "موزة", "برتقالة", "عنب"],
    correctIndex: 0,
  },
  {
    id: "pq-a1-3",
    level: "A1",
    skill: "grammar",
    prompt: "Complete: “I ___ from Cairo.”",
    options: ["am", "is", "are", "be"],
    correctIndex: 0,
  },
  // ── A2 ──────────────────────────────────────────────────────────────
  {
    id: "pq-a2-1",
    level: "A2",
    skill: "grammar",
    prompt: "Complete: “She ___ to school every day.”",
    options: ["go", "goes", "going", "gone"],
    correctIndex: 1,
  },
  {
    id: "pq-a2-2",
    level: "A2",
    skill: "vocabulary",
    prompt: "Which word means “کتاب” (a book)?",
    options: ["book", "pen", "bag", "desk"],
    correctIndex: 0,
  },
  {
    id: "pq-a2-3",
    level: "A2",
    skill: "grammar",
    prompt: "Choose the correct past form: “Yesterday I ___ a film.”",
    options: ["watch", "watches", "watched", "watching"],
    correctIndex: 2,
  },
  // ── B1 ──────────────────────────────────────────────────────────────
  {
    id: "pq-b1-1",
    level: "B1",
    skill: "grammar",
    prompt: "Complete: “If I ___ rich, I would travel the world.”",
    options: ["am", "was/were", "were being", "have been"],
    correctIndex: 1,
  },
  {
    id: "pq-b1-2",
    level: "B1",
    skill: "reading",
    prompt: "“The meeting was postponed because the manager was ill.” What does this mean?",
    options: [
      "The meeting happened as planned.",
      "The meeting was delayed.",
      "The manager cancelled everything.",
      "The meeting was online.",
    ],
    correctIndex: 1,
  },
  {
    id: "pq-b1-3",
    level: "B1",
    skill: "grammar",
    prompt: "Choose the correct sentence:",
    options: [
      "I have lived here since five years.",
      "I have lived here for five years.",
      "I lived here since five years.",
      "I am living here for five years.",
    ],
    correctIndex: 1,
  },
  // ── B2 ──────────────────────────────────────────────────────────────
  {
    id: "pq-b2-1",
    level: "B2",
    skill: "grammar",
    prompt: "Complete: “I wish I ___ more free time.”",
    options: ["have", "had", "would have", "having"],
    correctIndex: 1,
  },
  {
    id: "pq-b2-2",
    level: "B2",
    skill: "reading",
    prompt: "“Although the task seemed simple, it required careful planning.” What is the main idea?",
    options: [
      "The task was easy.",
      "The task looked easy but needed care.",
      "Planning is unnecessary.",
      "The task was impossible.",
    ],
    correctIndex: 1,
  },
  {
    id: "pq-b2-3",
    level: "B2",
    skill: "vocabulary",
    prompt: "Which word is closest in meaning to “reliable”?",
    options: ["untrustworthy", "dependable", "careless", "slow"],
    correctIndex: 1,
  },
  // ── C1 ──────────────────────────────────────────────────────────────
  {
    id: "pq-c1-1",
    level: "C1",
    skill: "grammar",
    prompt: "Choose the most appropriate sentence:",
    options: [
      "Not only I missed the bus but also I was late.",
      "Not only did I miss the bus but I was also late.",
      "Not only I did miss the bus but also late I was.",
      "Not only missed I the bus but I was late too.",
    ],
    correctIndex: 1,
  },
  {
    id: "pq-c1-2",
    level: "C1",
    skill: "reading",
    prompt: "“The proposal, albeit generously funded, failed to gain traction.” What does “albeit” mean here?",
    options: ["because", "although", "therefore", "until"],
    correctIndex: 1,
  },
  {
    id: "pq-c1-3",
    level: "C1",
    skill: "grammar",
    prompt: "Complete: “Hardly had I stepped outside ___ it started to rain.”",
    options: ["when", "than", "then", "as"],
    correctIndex: 0,
  },
  // ── C2 ──────────────────────────────────────────────────────────────
  {
    id: "pq-c2-1",
    level: "C2",
    skill: "grammar",
    prompt: "Choose the most idiomatic sentence:",
    options: [
      "I looked forward to to hear from you.",
      "I look forward to hearing from you.",
      "I look forward to hear from you.",
      "I am looking forward to hearing from you soonish.",
    ],
    correctIndex: 1,
  },
  {
    id: "pq-c2-2",
    level: "C2",
    skill: "reading",
    prompt: "“The committee’s deliberations were protracted, yet its verdict was swift.” What is the contrast?",
    options: [
      "Discussion was long; the decision was quick.",
      "Discussion was short; the decision was slow.",
      "Both were slow.",
      "Both were quick.",
    ],
    correctIndex: 0,
  },
  {
    id: "pq-c2-3",
    level: "C2",
    skill: "vocabulary",
    prompt: "Which word is closest in meaning to “ephemeral”?",
    options: ["lasting", "short-lived", "ancient", "obscure"],
    correctIndex: 1,
  },
] as const;

/* -------------------------------------------------------------------------- */
/* الواجهة الآمنة للعميل                                                        */
/* -------------------------------------------------------------------------- */

export interface ClientPlacementQuestion {
  id: string;
  level: CefrLevel;
  skill: "grammar" | "vocabulary" | "reading";
  prompt: string;
  options: string[];
}

/** قصّ عميل آمن — بلا correctIndex وبلا أي حقل إجابة. */
export function buildClientPlacementQuiz(): ClientPlacementQuestion[] {
  return PLACEMENT_QUESTIONS.map((q) => ({
    id: q.id,
    level: q.level,
    skill: q.skill,
    prompt: q.prompt,
    options: [...q.options],
  }));
}

/* -------------------------------------------------------------------------- */
/* التصحيح الحتمي                                                               */
/* -------------------------------------------------------------------------- */

export interface CefrPlacementReport {
  level: CefrLevel;
  levelLabel: string;
  correctCount: number;
  totalCount: number;
  /** نسبة التصحيح 0..100 محسوبة من الإجابات الحقيقية فقط. */
  percent: number;
  /** نتيجة كل مستوى على حدة — شفافية كاملة بلا نسب مخترَعة. */
  byLevel: { level: CefrLevel; correct: number; total: number; passed: boolean }[];
  bySkill: { skill: string; correct: number; total: number }[];
}

/** حد اجتياز مستوى واحد: صحّ 2 من 3 أسئلة على الأقل. */
export const PLACEMENT_PASS_CORRECT = 2;

/**
 * يصحّح إجابات العميل سيرفر-سايد. المدخل: مصفوفة { questionId, choice } فقط —
 * أي questionId مجهول أو choice خارج المدى يُعدّ إجابة خاطئة (سلوك آمن).
 *
 * قاعدة التحديد: نمشي بالمستويات بالترتيب A1→C2، ونوقف عند أول مستوى لم
 * يجتزه الطالب (≥ 2 صح من 3). المستوى الناتج = آخر مستوى اجتازه؛ ولو فشل
 * مستوى A1 فالنتيجة A1 (نقطة بداية أساسية).
 */
export function scoreCefrPlacement(
  answers: readonly { questionId: string; choice: number }[],
): CefrPlacementReport {
  const byId = new Map(PLACEMENT_QUESTIONS.map((q) => [q.id, q]));
  const chosen = new Map<string, number>();
  for (const a of answers) {
    if (typeof a?.questionId === "string" && byId.has(a.questionId)) {
      chosen.set(a.questionId, Math.trunc(a.choice));
    }
  }

  let correct = 0;
  const byLevel = new Map<CefrLevel, { correct: number; total: number }>();
  const bySkill = new Map<string, { correct: number; total: number }>();
  for (const q of PLACEMENT_QUESTIONS) {
    const isCorrect = chosen.get(q.id) === q.correctIndex;
    if (isCorrect) correct += 1;

    const lvl = byLevel.get(q.level) ?? { correct: 0, total: 0 };
    lvl.total += 1;
    if (isCorrect) lvl.correct += 1;
    byLevel.set(q.level, lvl);

    const skill = bySkill.get(q.skill) ?? { correct: 0, total: 0 };
    skill.total += 1;
    if (isCorrect) skill.correct += 1;
    bySkill.set(q.skill, skill);
  }

  const total = PLACEMENT_QUESTIONS.length;
  const percent = total > 0 ? Math.round((correct / total) * 100) : 0;

  // التحديد المتدرج: أول مستوى مفقود ⇒ نوقف.
  let level: CefrLevel = "A1";
  const levelReport: CefrPlacementReport["byLevel"] = [];
  for (const lvl of CEFR_LEVELS) {
    const stats = byLevel.get(lvl) ?? { correct: 0, total: 0 };
    const passed = stats.total > 0 && stats.correct >= PLACEMENT_PASS_CORRECT;
    levelReport.push({ level: lvl, correct: stats.correct, total: stats.total, passed });
    if (passed) level = lvl;
    else break;
  }

  return {
    level,
    levelLabel: CEFR_LEVEL_LABELS[level],
    correctCount: correct,
    totalCount: total,
    percent,
    byLevel: levelReport,
    bySkill: [...bySkill.entries()].map(([skill, s]) => ({ skill, ...s })),
  };
}

/* -------------------------------------------------------------------------- */
/* الخطة الشخصية — من المستوى + الهدف، حتمية                                    */
/* -------------------------------------------------------------------------- */

export interface LanguagePlanStep {
  seq: number;
  skill: "vocabulary" | "grammar" | "reading" | "listening" | "speaking" | "writing";
  title: string;
  description: string;
}

/**
 * يبني خطة تعلّم مرتبة. الأساس واحد لكل المستويات (مراجعة مفردات ← قواعد ←
 * قراءة ← استماع ← تحدث ← كتابة)، والهدف يغيّر **التركيز** (عدد الخطوات
 * الإضافية ونوعها) بلا أرقام تقدم مخترَعة.
 */
export function buildLanguagePlan(level: CefrLevel, goal: LanguageGoal): LanguagePlanStep[] {
  const steps: LanguagePlanStep[] = [
    {
      seq: 1,
      skill: "vocabulary",
      title: "مراجعة المفردات (Leitner)",
      description: `كروت مفردات مستوى ${level} مستحقة المراجعة الآن بنظام الصناديق.`,
    },
    {
      seq: 2,
      skill: "grammar",
      title: "تمارين القواعد",
      description: `تمارين قواعد حتمية التصحيح تناسب مستوى ${level}.`,
    },
    {
      seq: 3,
      skill: "reading",
      title: "قراءة وفهم",
      description: `نصوص قصيرة مع أسئلة فهم بمستوى ${level}.`,
    },
    {
      seq: 4,
      skill: "listening",
      title: "استماع وفهم",
      description: "نص يُقرأ بصوت عبر TTS ثم أسئلة فهم — بدونpipeline صوت جديد.",
    },
    {
      seq: 5,
      skill: "speaking",
      title: "تحدث متدرج",
      description: "جمل قصيرة تنطقها وتسمعها، والتصحيح حتمي بمطابقة النص.",
    },
    {
      seq: 6,
      skill: "writing",
      title: "تصحيح كتابة بالذكاء الاصطناعي",
      description: "اكتب فقرة بالإنجليزية وتصحيحها عبر الراوتر الموحّد (يستهلك كريدت).",
    },
  ];

  // تركيز الهدف — خطوات إضافية محددة، حتمية.
  if (goal === "travel" || goal === "conversation") {
    steps.push({
      seq: steps.length + 1,
      skill: "speaking",
      title: "محادثة مواقف (سفر/حوار)",
      description: "تمارين تحدث على مواقف يومية عملية حسب هدفك.",
    });
  }
  if (goal === "exam" || goal === "work") {
    steps.push({
      seq: steps.length + 1,
      skill: "writing",
      title: "كتابة أكاديمية/عملية",
      description: "تمارين كتابة أطول مع تصحيح موجه لهدفك.",
    });
  }
  if (goal === "work") {
    steps.push({
      seq: steps.length + 1,
      skill: "reading",
      title: "قراءة مصطلحات مهنية",
      description: "نصوص قصيرة بمصطلحات عمل شائعة.",
    });
  }

  // كلما ارتفع المستوى، تمارين المستوى نفسه هي اللي بتظهر في الواجهة —
  // الخطة نفسها حتمية بلا توليد ديناميكي.
  return steps.map((s, i) => ({ ...s, seq: i + 1 }));
}
