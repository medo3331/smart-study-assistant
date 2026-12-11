/**
 * تشخيص AI — توليد أسئلة تشخيص لكل مادة من محاضرات الطالب نفسه.
 *
 * WHY NOT THE EXAM BANK: بنك الامتحانات عقد موثّق له — «رسمي/متحقق منه فقط،
 * ممنوع أسئلة AI خام» (db/diagnostic-question-bank-foundation.sql). أسئلة
 * التشخيص دي مبنية على محتوى الطالب فبتعيش في جداولها (db/173) ومسار تصحيحها
 * منفصل — مفتاح الإجابة مايخرجش من السيرفر أبدًا.
 *
 * الجودة: نفس خط توليد الـMCQs المستخدم في مساحة الدرس —
 * generateStudyContent مع chunking + dedup + validateStructured(validateMcqs).
 * الراوت هو اللي يحمل كروت (guard/refund) — الملف ده pure generation.
 */

import {
  generateStudyContent,
  type Mcq,
} from "@/lib/ai/lecture-study";
import { chunkTranscript, DEFAULT_CHUNK_CHARS } from "@/lib/ai/lecture-prompts";
import { runAiTask } from "@/lib/ai/tasks/runner";

export const AI_DIAGNOSTIC_GUARD_MODEL_ID = "openai/gpt-oss-120b";

/** عدد أسئلة التشخيص الواحد — صغير عشان تكلفة كريدت واحدة. */
export const AI_DIAGNOSTIC_QUESTION_COUNT = 8;
/** أقل عدد أسئلة صالح نرضى نقدمه للطالب. */
export const AI_DIAGNOSTIC_MIN_QUESTIONS = 4;
/** أقصى محاضرات بتدخل في تشخيص واحد — تحديد التكلفة والسياق. */
export const AI_DIAGNOSTIC_MAX_LECTURES = 5;

export interface LectureSource {
  id: string;
  title: string;
  transcriptText: string;
}

/** نص المادة المُجمّع — كل محاضرة بعنوانها عشان الموديل يميّز المصادر. */
export function buildDiagnosticTranscript(lectures: LectureSource[]): string {
  return lectures
    .map((l) => `## محاضرة: ${l.title}\n${l.transcriptText}`)
    .join("\n\n");
}

/**
 * تنقية مخرجات الموديل قبل الحفظ — pure وقابلة للاختبار.
 * الأسئلة غير المكتملة (اختيارات ناقصة/فهرس بره المدى/نص فاضي) تتشال.
 */
export function sanitizeGeneratedMcqs(
  items: unknown,
  max: number = AI_DIAGNOSTIC_QUESTION_COUNT
): Mcq[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: Mcq[] = [];
  for (const raw of items) {
    if (typeof raw !== "object" || raw === null) continue;
    const m = raw as Partial<Mcq>;
    if (typeof m.question !== "string" || m.question.trim().length < 3) continue;
    if (
      !Array.isArray(m.options) ||
      m.options.length !== 4 ||
      m.options.some((o) => typeof o !== "string" || o.trim().length === 0)
    ) {
      continue;
    }
    if (
      typeof m.correctAnswer !== "number" ||
      !Number.isInteger(m.correctAnswer) ||
      m.correctAnswer < 0 ||
      m.correctAnswer > 3
    ) {
      continue;
    }
    // dedupe على نص السؤال المطبّع — الموديل بيبوّظ ويعيد نفس السؤال.
    const key = m.question.replace(/\s+/g, " ").trim();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      question: m.question.trim(),
      options: (m.options as string[]).map((o) => o.trim()),
      correctAnswer: m.correctAnswer,
      explanation: typeof m.explanation === "string" ? m.explanation : "",
    });
    if (out.length >= max) break;
  }
  return out;
}

/**
 * توليد أسئلة التشخيص من تفريغ المحاضرات — يرمي لو المخرجات غير كافية.
 * الراوت لازم يعمل refund قبل ما يعرض الخطأ ده للطالب.
 */
export async function generateDiagnosticQuestions(
  subjectName: string,
  lectures: LectureSource[]
): Promise<Mcq[]> {
  const transcript = buildDiagnosticTranscript(lectures);
  const { items } = await generateStudyContent({
    kind: "mcq",
    transcript: `المادة: ${subjectName}\n\n${transcript}`,
    count: AI_DIAGNOSTIC_QUESTION_COUNT,
    deps: {
      runTask: runAiTask,
      chunk: chunkTranscript,
      chunkChars: DEFAULT_CHUNK_CHARS,
    },
  });
  const clean = sanitizeGeneratedMcqs(items);
  if (clean.length < AI_DIAGNOSTIC_MIN_QUESTIONS) {
    throw new DiagnosticGenerationError(
      "TOO_FEW_VALID_QUESTIONS",
      "ما قدرناش نولّد عدد كفاية من الأسئلة السليمة من المحاضرات دي. جرب تاني أو زوّد محاضرات فيها تفريغ نصي."
    );
  }
  return clean;
}

export class DiagnosticGenerationError extends Error {
  constructor(
    public code: string,
    message: string
  ) {
    super(message);
    this.name = "DiagnosticGenerationError";
  }
}
