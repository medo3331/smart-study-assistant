/**
 * 🎓 محرك نمط الدكتور — تحليل امتحان دكتور + توليد تدريبات بنفس النمط.
 *
 * العقد الحاكم: «مفيش وعود بنعرف أسئلة الدكتور الجاية» — إحنا بنحلل
 * **نمط** أسئلة فعلية الطالب وفرها (صياغة/صعوبة/تكرار)، وبنولّد أسئلة
 * **جديدة** بنفس النمط من محاضرات الطالب نفسه. مفيش سؤال يتولد بدون
 * محتوى محاضرات، والنمط بيدخل الـprompt بس كوصف أسلوب.
 *
 * قواعد التحقق كلها pure ومُختبَرة. الراوت هيحمل الكروت (guard/refund).
 */

import { validateStructured, type Validator } from "@/lib/ai/structured";
import {
  dedupeBySimilarity,
  validateMcqs,
  type Mcq,
} from "@/lib/ai/lecture-study";
import { chunkTranscript, DEFAULT_CHUNK_CHARS } from "@/lib/ai/lecture-prompts";
import { runAiTask } from "@/lib/ai/tasks/runner";
import {
  sanitizeGeneratedMcqs,
  AI_DIAGNOSTIC_MIN_QUESTIONS,
  DiagnosticGenerationError,
  type LectureSource,
} from "@/lib/ai/diagnostic-ai";

export const PROFESSOR_GUARD_MODEL_ID = "openai/gpt-oss-120b";
/** أقصى نص امتحان بيتحلل — الفوق بيتقص (الامتحانات القصيرة هي الواقع). */
export const PROFESSOR_SOURCE_MAX_CHARS = 40000;
/** أقل نص يعتبر امتحان حقيقي — تحته مفيش نمط نحلله. */
export const PROFESSOR_SOURCE_MIN_CHARS = 50;
/** عدد أسئلة التدريب الواحد. */
export const PROFESSOR_TRAIN_QUESTION_COUNT = 8;

/* ============================================================================
   ١) ملخص النمط — الشكل المقبول + مُحقِّق صارم
   ========================================================================== */

export interface ProfessorStyleSummary {
  /** أنواع الأسئلة المرصودة بالترتيب — مثل ["mcq", "essay", "solve"]. */
  questionTypes: string[];
  /** وصف صعوبة قصير من التحليل — بدون درجات مخترعة. */
  difficultyLevel: string;
  /** ملاحظات صياغة — كيف الدكتور بيكتب أسئلته. */
  phrasingNotes: string[];
  /** المواضيع المتكررة في الامتحان. */
  recurringTopics: string[];
  /** توزيع الدرجات لو ظاهر في الورقة — null لو مش موجود. */
  marksDistribution: string | null;
  /** ملاحظات حرة إضافية — null لو مفيش. */
  notes: string | null;
}

function asStringArray(value: unknown, max: number, maxLen: number): string[] | null {
  if (!Array.isArray(value)) return null;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (trimmed.length === 0 || trimmed.length > maxLen) continue;
    out.push(trimmed);
    if (out.length >= max) break;
  }
  return out;
}

/** مُحقِّق ملخص النمط — يرمي على أي شكل ناقص، الحفظ بعده فقط. */
export const validateProfessorStyleSummary: Validator<ProfessorStyleSummary> = (
  value
) => {
  if (typeof value !== "object" || value === null) {
    throw new Error("style summary must be an object");
  }
  const v = value as Record<string, unknown>;

  const questionTypes = asStringArray(v.questionTypes, 8, 60);
  if (!questionTypes || questionTypes.length === 0) {
    throw new Error("questionTypes must be a non-empty string array");
  }
  const phrasingNotes = asStringArray(v.phrasingNotes, 10, 300);
  if (!phrasingNotes || phrasingNotes.length === 0) {
    throw new Error("phrasingNotes must be a non-empty string array");
  }
  const recurringTopics = asStringArray(v.recurringTopics, 15, 120) ?? [];

  const difficultyLevel =
    typeof v.difficultyLevel === "string" && v.difficultyLevel.trim().length > 0
      ? v.difficultyLevel.trim().slice(0, 200)
      : null;
  if (!difficultyLevel) {
    throw new Error("difficultyLevel must be a non-empty string");
  }

  const marksDistribution =
    typeof v.marksDistribution === "string" && v.marksDistribution.trim().length > 0
      ? v.marksDistribution.trim().slice(0, 300)
      : null;
  const notes =
    typeof v.notes === "string" && v.notes.trim().length > 0
      ? v.notes.trim().slice(0, 1000)
      : null;

  return {
    questionTypes,
    difficultyLevel,
    phrasingNotes,
    recurringTopics,
    marksDistribution,
    notes,
  };
};

/** تحليل نص امتحان الدكتور → ملخص نمط مُتحقَّق منه. يرمي لو المخرجات بايظة. */
export async function analyzeProfessorExam(
  subjectName: string,
  sourceText: string
): Promise<ProfessorStyleSummary> {
  const text = sourceText.slice(0, PROFESSOR_SOURCE_MAX_CHARS);
  const response = await runAiTask("chat", {
    messages: [
      {
        role: "system",
        content: analyzePrompt(subjectName),
      },
      { role: "user", content: text },
    ],
    options: { temperature: 0.2 },
  });
  const result = validateStructured(response.content, validateProfessorStyleSummary);
  if (!result.ok) {
    throw new DiagnosticGenerationError(
      "BAD_ANALYSIS_OUTPUT",
      "تحليل النمط طلع مش مكتمل — جرّب تاني."
    );
  }
  return result.value;
}

export function analyzePrompt(subjectName: string): string {
  return [
    `أنت محلل امتحانات لمادة «${subjectName}». هتبعتلك نص امتحان حقيقي من دكتور.`,
    "حلّل **نمط** الأسئلة فقط — ممنوع تخترع أسئلة جديدة أو إجابات أو تقييم للمادة.",
    'رجّع JSON بالشكل ده فقط:',
    "{",
    '  "questionTypes": ["نوع كل سؤال بالترتيب: mcq / true_false / essay / short / solve / definition ..."],',
    '  "difficultyLevel": "وصف صعوبة قصير مبني على الورقة نفسها",',
    '  "phrasingNotes": ["كيف الدكتور بيصيغ أسئلته — صياغة، بدايات، طول، تفاصيل"],',
    '  "recurringTopics": ["المواضيع المتكررة في الامتحان"],',
    '  "marksDistribution": "توزيع الدرجات لو ظاهر، وإلا null",',
    '  "notes": "أي ملاحظة مهمة على نمط الدكتور، وإلا null"',
    "}",
    "قواعد صارمة: مبنية على النص المرسل فقط. لو حاجة مش ظاهرة اكتب null أو مصفوفة فاضية — ممنوع التخمين.",
  ].join("\n");
}

/* ============================================================================
   ٢) توليد تدريب بنفس النمط — grounded في محاضرات الطالب
   ========================================================================== */

/** نص تدريب: نمط الدكتور وصف أسلوب، والمحتوى من المحاضرات فقط. */
export function professorTrainPrompt(
  subjectName: string,
  style: ProfessorStyleSummary,
  count: number,
  partLabel: string
): string {
  return [
    `أنت بتعمل اختبار تدريبي لمادة «${subjectName}».`,
    `لديك وصف لنمط أسئلة دكتور المادة (من امتحانات سابقة حقيقية):`,
    `- أنواع الأسئلة المعتادة: ${style.questionTypes.join("، ")}`,
    `- مستوى الصعوبة: ${style.difficultyLevel}`,
    `- أسلوب الصياغة: ${style.phrasingNotes.join(" · ")}`,
    style.recurringTopics.length > 0
      ? `- مواضيع يكررها الدكتور: ${style.recurringTopics.join("، ")}`
      : "",
    "",
    `اكتب ${count} أسئلة اختيار من متعدد **جديدة تمامًا** عن المحتوى المرفق أسفل،`,
    "بأسلوب الدكتور في الصياغة ومستوى صعوبته — لكن **ممنوع** تنسخ سؤالًا من نص النمط أو تخترع محتوى مش موجود في المحاضرات.",
    "كل سؤال: ٤ اختيارات، فهرس الإجابة الصحيحة، وشرح قصير لسبب الإجابة.",
    partLabel,
    'رجّع JSON array بالشكل: [{"question":"...","options":["أ","ب","ج","د"],"correctAnswer":0,"explanation":"..."}]',
  ]
    .filter(Boolean)
    .join("\n");
}

/** توليد أسئلة تدريب بنمط الدكتور من محاضرات الطالب — نفس خط الجودة والتكرار. */
export async function generateProfessorStyleQuestions(
  subjectName: string,
  lectures: LectureSource[],
  style: ProfessorStyleSummary,
  count: number = PROFESSOR_TRAIN_QUESTION_COUNT
): Promise<Mcq[]> {
  const transcript = lectures
    .map((l) => `## محاضرة: ${l.title}\n${l.transcriptText}`)
    .join("\n\n");
  const chunks = chunkTranscript(transcript, DEFAULT_CHUNK_CHARS);
  if (chunks.length === 0) {
    throw new DiagnosticGenerationError(
      "EMPTY_TRANSCRIPT",
      "مفيش نص في المحاضرات دي نتعامل معاه."
    );
  }

  const perChunk =
    chunks.length > 1 ? Math.ceil((count * 1.6) / chunks.length) + 2 : count;

  const collected: Mcq[] = [];
  for (const [index, chunk] of chunks.entries()) {
    const partLabel =
      chunks.length > 1
        ? `هذا الجزء ${index + 1} من ${chunks.length} من المحاضرات.`
        : "";
    const response = await runAiTask("chat", {
      messages: [
        {
          role: "system",
          content: professorTrainPrompt(subjectName, style, perChunk, partLabel),
        },
        { role: "user", content: chunk },
      ],
      options: { temperature: 0.5 },
    });
    // نفس مُحقِّق الـMCQs المستخدم في مساحة الدرس — الشكل واحد.
    const result = validateStructured(response.content, validateMcqs);
    if (result.ok) collected.push(...result.value);
  }

  const deduped = dedupeBySimilarity(collected, (item) => item.question);
  const clean = sanitizeGeneratedMcqs(deduped, count);
  if (clean.length < AI_DIAGNOSTIC_MIN_QUESTIONS) {
    throw new DiagnosticGenerationError(
      "TOO_FEW_VALID_QUESTIONS",
      "ما قدرناش نولّد عدد كفاية من الأسئلة السليمة بنمط الدكتور من المحاضرات دي. جرب تاني أو زوّد محاضرات."
    );
  }
  return clean;
}

/* ============================================================================
   ٣) توجيه موحد — أسلوب الدكتور في الشرح والأسئلة
   ---------------------------------------------------------------------------
   نفس بروفايل الدكتور (من امتحاناته السابقة) بيتحقن في قناتين: شرح الدرس
   (lesson-content) وأسئلة الدرس (lesson-quiz) — كتلة نصية واحدة صريحة،
   ومفيش تخمين: مفيش بروفايل للمادة ⇒ مفيش توجيه.
   ========================================================================== */

/** كتلة توجيه قصيرة تُحقن في برومبت الشرح أو الأسئلة — صريحة ومحكومة. */
export function professorStyleDirective(style: ProfessorStyleSummary): string {
  const lines: string[] = [
    "🎓 توجيه أسلوب الدكتور (من تحليل امتحاناته السابقة الحقيقية):",
  ];
  if (style.phrasingNotes.length > 0) {
    lines.push(`- صياغته المعتادة: ${style.phrasingNotes.slice(0, 5).join(" · ")}`);
  }
  if (style.questionTypes.length > 0) {
    lines.push(`- أنواع أسئلته المعتادة: ${style.questionTypes.slice(0, 6).join("، ")}`);
  }
  if (style.difficultyLevel) {
    lines.push(`- مستوى الصعوبة: ${style.difficultyLevel}`);
  }
  if (style.recurringTopics.length > 0) {
    lines.push(`- مواضيع بيركز عليها: ${style.recurringTopics.slice(0, 6).join("، ")}`);
  }
  if (style.notes) {
    lines.push(`- ملاحظات: ${style.notes}`);
  }
  if (lines.length === 1) return ""; // مفيش بيانات فعلية ⇒ مفيش توجيه
  lines.push(
    "التزم بده في الصياغة والتركيز — لكن المحتوى من المادة نفسها فقط، وممنوع تخترع معلومة."
  );
  return lines.join("\n");
}
