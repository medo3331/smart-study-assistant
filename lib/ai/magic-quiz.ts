/** رد آمن عند توليد اختبار تفاعلي داخل الشات. */
export interface QuizArtifactLike {
  kind: string;
  title?: string;
}

/**
 * بنستبدل نص الموديل الخام بالكامل برسالة قصيرة؛ الأسئلة والإجابات تبقى في
 * الـ artifact التفاعلي وظهورها مش مشروط بنجاح grounding أو ببث NDJSON.
 */
export function magicQuizArtifactReply(artifacts: readonly QuizArtifactLike[]): string | null {
  const quiz = artifacts.find((artifact) => artifact.kind === "quiz");
  if (!quiz) return null;
  const title = typeof quiz.title === "string" && quiz.title.trim()
    ? quiz.title.trim()
    : "الاختبار";
  return `جهزتلك اختبار «${title}» تفاعلي 👇\nهيسألك سؤال سؤال، وبعد اختيارك هتعرف الصح والشرح فورًا.`;
}
