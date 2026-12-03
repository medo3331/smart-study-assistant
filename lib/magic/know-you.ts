// lib/magic/know-you.ts
//
// 🔍 المرحلة 1 — «ماجيك يعرفك»: حوار التعارف الذكي.
//
// أول مرة الطالب يفتح ماجيك والبيانات عنه ناقصة، ماجيك بيفتح حوار تعارف
// قصير (4 أسئلة بحد أقصى — مش استجواب): هدفه، طريقته في المذاكرة،
// المواد الصعبة عليه، وأسلوب التدريب اللي بيحبه.
// كل إجابة بتتحفظ تلقائيًا بأداة save_memory في الذاكرة الدائمة —
// ومن يومها ماجيك بيفتتح أي حوار بسياقه.
//
// Pure بدون AI ولا DB — قابل للاختبار.

export interface KnowYouInput {
  /** عدد الذكريات الدائمة الحالية — أقل من 3 يعني ماجيك لسه مش عارفه. */
  memoriesCount: number;
  /** عنده هدف تعلّم مسجل في البروفايل؟ */
  hasLearningGoal: boolean;
  /** عنده نقاط ضعف فعلية مسجلة من امتحاناته؟ */
  hasWeaknesses: boolean;
}

/** الحد اللي فوقه نعتبر ماجيك عارف الطالب كفاية. */
export const KNOW_YOU_MEMORY_THRESHOLD = 3;

export function shouldStartKnowYou(input: KnowYouInput): boolean {
  if (input.memoriesCount >= KNOW_YOU_MEMORY_THRESHOLD) return false;
  // عنده هدف + نقاط ضعف = معروف كفاية حتى لو ذاكرته قليلة
  if (input.hasLearningGoal && input.hasWeaknesses) return false;
  return true;
}

/** أسئلة التعارف بالترتيب — سؤال واحد في كل رد، مش استجواب. */
export const KNOW_YOU_QUESTIONS = [
  { id: "goal", hint: "هدفه في المذاكرة", memoryKind: "goal" },
  { id: "method", hint: "طريقته في المذاكرة", memoryKind: "preferred_style" },
  { id: "weak", hint: "المواد/المواضيع الصعبة عليه", memoryKind: "weak_topic" },
  { id: "training", hint: "أسلوب التدريب اللي بيحبه", memoryKind: "preferred_style" },
] as const;

/**
 * بلوك تعليمات حوار التعارف — يتحقن في الـ system prompt لما البيانات ناقصة.
 * فاضي ⇒ ماجيك عارف الطالب كفاية والرد عادي.
 */
export function buildKnowYouDirective(input: KnowYouInput): string {
  if (!shouldStartKnowYou(input)) return "";
  const known: string[] = [];
  if (input.hasLearningGoal) known.push("هدفه مسجل في البروفايل — متسألش عنه تاني");
  if (input.hasWeaknesses) known.push("نقاط ضعفه من امتحاناته موجودة في السياق — متسألش عنها تاني");

  return [
    "🔍 حوار التعارف — بتعرف على الطالب عشان تفيدك بجد بعدين:",
    "- لسه مش عارفه كفاية. في الحوار ده استكشف منه بهدوء، **سؤال واحد بس في كل رد** — مش استجواب ولا قايمة أسئلة دفعة واحدة.",
    "- استخدم أسئلة طبيعية مفتوحة زي: «عايز توصل لإيه السنة دي؟»، «بتذاكر إزاي عادة وبتذاكر فين؟»، «أنهي مادة بيقولك لأ وانت بتذاكرها؟»، «بتحب تتمرن إزاي — امتحانات سريعة ولا شرح ولا تمارين؟».",
    "- 🧠 أول ما يجاوب على أي سؤال، سجّل إجابته فورًا بأداة save_memory (الـ kind المناسب) — من غير ما تقول له بشكل رسمي «هحفظ بياناتك».",
    "- لو سألك حاجة تانية في نص التعارف، جاوبه الأول وافيه — مساعدته أهمن من التعارف.",
    "- متسألش عن حاجة عارفها أصلًا:" + (known.length > 0 ? ` ${known.join("، ")}.` : " ابدأ من أقرب سؤال منطقي."),
    "- لما تعرف كفاية أو تحس إنه بدأ يتململ، اقفل التعارف واستخدم اللي عرفته في اقتراح واحد محدد فورًا («طيب يبقى ابدأ بامتحان سريع في اللي بيقولك له؟»).",
  ].join("\n");
}
