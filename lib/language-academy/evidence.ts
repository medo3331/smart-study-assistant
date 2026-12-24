// lib/language-academy/evidence.ts
//
// Phase 5 — Language Academy: ربط نتائج التمارين الحتمية بأدلة الإتقان
// (skill_evidence) — نفس نمط lib/lab/evidence.ts.
//
// القاعدة: بعد كل محاولة مسجّلة في language_academy_attempts، يُسجَّل دليل
// عبر record_skill_evidence بـ evidence_type = "lesson_quiz" (المصدر الوحيد
// المتاح للخارج غير Coding) و domain = "language_academy" و topic_name =
// `${skill}:${topic}` — فيتغذى user_weaknesses عبر refresh_user_skill_mastery
// (**الكاتب الموحد الوحيد**، نفس نمط lab/run).
//
// Idempotency: source_id = معرّف المحاولة (attempt id) — إعادة نفس المحاولة
// no-op عبر unique(user_id, evidence_type, source_id, topic_name).
//
// ⚠️ المراجعة الذاتية للمفردات (known/unknown) **لا تُسجَّل كدليل** — ليست
// server-scored. تقدم المفردات يأتي من حالة Leitner نفسها.
//
// هذا الملف نقي: بناء معاملات الـ RPC حتمي وقابل للاختبار، ولا يحوي I/O.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** موضوعات يرفضها record_skill_evidence في القاعدة — لا تُرسل. */
const REJECTED_TOPICS: ReadonlySet<string> = new Set(["", "عام", "general", "مراجعة عامة"]);

export interface LanguageEvidenceInput {
  /** user.id من الجلسة المصادقة — **لا يُقبل من body العميل أبدًا**. */
  userId: string;
  /** معرّف المحاولة المحفوظة — مصدر idempotency. */
  attemptId: string;
  /** مهارة مُقاسة حتميًا فقط (بلا writing ولا vocabulary). */
  skill: "grammar" | "reading" | "listening" | "speaking";
  /** موضوع الفرع — من التمرين (سيرفر-فقط) أو "drill" للتحدث. */
  topic: string;
  correct: boolean;
}

export interface LanguageEvidenceParams {
  p_user: string;
  p_evidence_type: "lesson_quiz";
  p_source_id: string;
  p_topic: string;
  p_attempts: number;
  p_correct: number;
  p_domain: "language_academy";
  p_difficulty: null;
}

/**
 * يبني معاملات record_skill_evidence لمحاولة تمرين، أو null لو لا يوجد دليل
 * يستحق التسجيل (معرّفات غير صالحة / موضوع غير حقيقي). حتمية كاملة.
 */
export function buildLanguageEvidenceParams(
  input: LanguageEvidenceInput,
): LanguageEvidenceParams | null {
  const { userId, attemptId, skill, topic, correct } = input;

  if (!UUID_RE.test(userId) || !UUID_RE.test(attemptId)) return null;

  const rawTopic = `${skill}:${topic}`.trim().toLowerCase();
  if (rawTopic.length < 2 || REJECTED_TOPICS.has(rawTopic)) return null;
  if (topic.trim().length < 1) return null;

  return {
    p_user: userId,
    p_evidence_type: "lesson_quiz",
    p_source_id: attemptId,
    p_topic: rawTopic.slice(0, 200),
    p_attempts: 1,
    p_correct: correct ? 1 : 0,
    p_domain: "language_academy",
    p_difficulty: null,
  };
}
