/**
 * 🧠 الفلاش كاردز الذكية — أولوية نقاط الضعف (Final Survival 2.0)
 * ═══════════════════════════════════════════════════════════════════
 * الطالب غلط في أسئلة اختبارات الدروس ⇒ بطاقات محاضراته الضعيفة تيجي
 * الأول في المراجعة، والأسئلة اللي غلطت فيها تظهر بإجابتها الصحيحة.
 *
 * المصدر: lesson_quiz_attempts المكتملة (passed/failed — تصحيح سيرفري):
 *   questions: [{ question, options[4], correctIndex }] — المحاولة المحفوظة
 *   answers:   رقم اختيار الطالب لكل سؤال
 * والربط: attempt.day_id → exam_plan_days.lecture_ids → المحاضرات.
 *
 * Pure — بلا قاعدة بيانات ⇒ قابل للاختبار مباشرة. مفيش أي افتراض:
 * سؤال ناقص البيانات بيتتجاهل بدل ما يتحطل جواب مخترع.
 */

export interface WeaknessAttempt {
  dayId: string | null;  /** محتوى questions في المحاولة — غير موثوق، بيتراجع صارمًا. */
  questions: unknown;
  /** محتوى answers في المحاولة — غير موثوق، بيتراجع صارمًا. */
  answers: unknown;
}

/** سؤال الطالب غلط فيه — بجوابه الصحيح ورابط محاضرته. */
export interface WeaknessItem {
  /** أول محاضرة لليوم اللي جه منه السؤال. */
  lectureId: string | null;
  lectureTitle: string | null;
  question: string;
  /** نص الخيار الصحيح — من المحاولة المحفوظة، مش متولّد. */
  correctAnswer: string;
}

export interface WeaknessResult {
  /** المحاضرات اللي فيها أخطاء — بطاقاتها تيجي الأول. */
  weakLectureIds: string[];
  /** أسئلة الطالب الغلط فيها بترتيب الأحدث. */
  wrongQuestions: WeaknessItem[];
}

/** استخراج سؤال وخياره الصحيح من صف questions — صارم. */
function parseQuestion(raw: unknown): { question: string; correctAnswer: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const q = (raw as { question?: unknown }).question;
  const options = (raw as { options?: unknown }).options;
  const correctIndex = (raw as { correctIndex?: unknown }).correctIndex;
  if (typeof q !== "string" || !q.trim()) return null;
  if (!Array.isArray(options) || typeof correctIndex !== "number") return null;
  const correct = options[correctIndex];
  if (typeof correct !== "string" || !correct.trim()) return null;
  return { question: q.trim(), correctAnswer: correct.trim() };
}

/**
 * يستخرج نقاط الضعف من محاولات مكتملة.
 * @param attempts محاولات الطالب (الأحدث أولًا — الترتيب بيحافظ عليه في المخرجات)
 * @param lecturesByDay day_id → محاضراته {id, title} من الخطة الفعلية
 */
export function extractWeaknesses(
  attempts: WeaknessAttempt[],
  lecturesByDay: Map<string, Array<{ id: string; title: string }>>
): WeaknessResult {
  const weakSet = new Set<string>();
  const wrongQuestions: WeaknessItem[] = [];

  for (const attempt of attempts) {
    if (!attempt.dayId) continue;
    const lectures = lecturesByDay.get(attempt.dayId) ?? [];
    if (lectures.length === 0) continue;

    if (!Array.isArray(attempt.questions) || !Array.isArray(attempt.answers)) continue;

    let dayHasWrong = false;
    const len = Math.min(attempt.questions.length, attempt.answers.length);
    for (let i = 0; i < len; i++) {
      const parsed = parseQuestion(attempt.questions[i]);
      if (!parsed) continue;
      const studentAnswer = attempt.answers[i];
      const correctIndex = (attempt.questions[i] as { correctIndex?: unknown }).correctIndex;
      if (studentAnswer === correctIndex) continue;
      dayHasWrong = true;
      wrongQuestions.push({
        lectureId: lectures[0]?.id ?? null,
        lectureTitle: lectures[0]?.title ?? null,
        question: parsed.question,
        correctAnswer: parsed.correctAnswer,
      });
    }
    if (dayHasWrong) {
      for (const l of lectures) weakSet.add(l.id);
    }
  }

  return { weakLectureIds: [...weakSet], wrongQuestions };
}

/**
 * ترتيب البطاقات: محاضرات الضعف الأول، وباقي البطاقات بعدها.
 * (الخلط العشوائي جوه كل مجموعة بيقوم به العارض — الترتيب هنا بالأولوية بس.)
 */
export function orderByWeakness<T extends { lectureId: string }>(
  cards: T[],
  weakLectureIds: string[]
): T[] {
  if (weakLectureIds.length === 0) return cards;
  const weak = new Set(weakLectureIds);
  const first = cards.filter((c) => weak.has(c.lectureId));
  const rest = cards.filter((c) => !weak.has(c.lectureId));
  return [...first, ...rest];
}
