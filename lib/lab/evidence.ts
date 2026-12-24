// lib/lab/evidence.ts
//
// Phase 4 — ربط نتائج مختبر الكود بأدلة الإتقان (skill_evidence).
//
// القاعدة (نفس نمط exam-sessions answers): بعد كل محاولة مسجّلة في lab_attempts،
// يُسجَّل دليل coding_exercise عبر الـ RPC record_skill_evidence ثم
// refresh_user_skill_mastery — **best-effort**: فشل الأدلة لا يفسد result
// التشغيل المحفوظ أصلًا.
//
// Idempotency: source_id = معرّف المحاولة (attempt id) — إعادة نفس المحاولة
// no-op عبر unique(user_id, evidence_type, source_id, topic_name) في القاعدة.
//
// هذا الملف نقي: بناء معاملات الـ RPC حتمي وقابل للاختبار، ولا يحوي أي I/O.
// الكتابة الفعلية تتم في app/api/lab/run/route.ts عبر service role فقط.

export interface CodingEvidenceInput {
  /** user.id من الجلسة المصادقة — **لا يُقبل من body العميل أبدًا**. */
  userId: string;
  /** معرّف المحاولة المحفوظة — مصدر idempotency. */
  attemptId: string;
  /** topic_name من التمرين (سيرفر-فقط). */
  topicName: string | null;
  difficulty: number | null;
  testsTotal: number;
  testsPassed: number;
}

export interface CodingEvidenceParams {
  p_user: string;
  p_evidence_type: "coding_exercise";
  p_source_id: string;
  p_topic: string;
  p_attempts: number;
  p_correct: number;
  p_domain: "programming";
  p_difficulty: number | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** موضوعات يرفضها record_skill_evidence في القاعدة — لا تُرسل. */
const REJECTED_TOPICS: ReadonlySet<string> = new Set([
  "",
  "عام",
  "general",
  "مراجعة عامة",
]);

/**
 * يبني معاملات record_skill_evidence لمحاولة مختبر، أو null لو لا يوجد دليل
 * يستحق التسجيل (لا اختبارات مقيسة / موضوع غير حقيقي / معرّفات غير صالحة).
 * الحتمية الكاملة — نفس المدخلات ⇒ نفس المخرجات دايمًا.
 */
export function buildCodingEvidenceParams(
  input: CodingEvidenceInput,
): CodingEvidenceParams | null {
  const { userId, attemptId, topicName, difficulty, testsTotal, testsPassed } = input;

  if (!UUID_RE.test(userId) || !UUID_RE.test(attemptId)) return null;
  if (!Number.isInteger(testsTotal) || testsTotal <= 0) return null;

  const topic = (topicName ?? "").trim().toLowerCase();
  if (topic.length < 2 || REJECTED_TOPICS.has(topic)) return null;

  const attempts = Math.max(0, Math.trunc(testsTotal));
  const correct = Math.min(Math.max(0, Math.trunc(testsPassed)), attempts);

  const diff =
    typeof difficulty === "number" &&
    Number.isInteger(difficulty) &&
    difficulty >= 1 &&
    difficulty <= 5
      ? difficulty
      : null;

  return {
    p_user: userId,
    p_evidence_type: "coding_exercise",
    p_source_id: attemptId,
    p_topic: topic,
    p_attempts: attempts,
    p_correct: correct,
    p_domain: "programming",
    p_difficulty: diff,
  };
}
