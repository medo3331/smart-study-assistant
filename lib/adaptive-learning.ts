/**
 * 🧠 محرك التعلّم التكيّفي — Phase 3 (Final Survival 2.0)
 * ═══════════════════════════════════════════════════════════════════
 * دالة بحتة تحوّل قياسات الطالب الفعلية على الدرس الواحد (أحدثها أولًا)
 * إلى استراتيجية تعلّم: نمط الشرح، توجيه توليد الاختبار، وعدد الأسئلة.
 *
 * العقد الصادق: مفيش قياس ⇒ مفيش ادعاء مستوى — الاستراتيجية «محاولة
 * أولى» القياسية. القرار مبني على نفس عتبات lib/final-survival.ts
 * (WEAK_THRESHOLD=60، SOLID_THRESHOLD=80) عشان النظام كله يتكلم لغة واحدة.
 *
 * الأنماط (الأخطر أولًا):
 *   from_scratch      — آخر قياس أقل من 40%: الأساسيات نفسها وقعت.
 *   rebuild_basics    — فشل متكرر (≥2 تحت 60) أو آخر قياس تحت 60:
 *                       نجاح عابر بعد فشلين مش إتقان (نفس منطق Phase 1).
 *   practice_examples — آخر قياس 60..79: فاهم النص بس محتاج تطبيق.
 *   retrieval_review  — بدأ قوي (≥80) وآخر قياس نزل تحت 80: نسيان —
 *                       استرجاع مش إعادة شرح.
 *   harder_questions  — آخر قياس ≥80: متقن — الصعوبة ترتفع.
 *   first_attempt     — مفيش قياسات: مسار قياسي.
 */

export type LearningMode =
  | "first_attempt"
  | "from_scratch"
  | "rebuild_basics"
  | "practice_examples"
  | "retrieval_review"
  | "harder_questions";

export interface LearningStrategy {
  mode: LearningMode;
  /** توجيه يُحقن في برومبت توليد الاختبار. */
  promptHint: string;
  /** مضاعف عدد أسئلة الاختبار — يُضرب ويُقص بين 1 و10 في الراوت. */
  quizCountMultiplier: number;
  /** مفتاح من EXPLANATION_STYLES (lib/ai/explanation-styles.ts) أو null. */
  explainStyle: string | null;
  /** رسالة للطالب بالعربية تشرح ليه الاختبار اتظبط ليه. */
  message: string;
}

export function learningStrategy(
  /** نسب مئوية 0..100 — أحدث قياس أولًا. */
  scores: readonly number[],
  weakThreshold = 60,
  solidThreshold = 80
): LearningStrategy {
  const valid = (scores ?? []).filter((s) => Number.isFinite(s) && s >= 0 && s <= 100);
  if (valid.length === 0) {
    return {
      mode: "first_attempt",
      promptHint: "",
      quizCountMultiplier: 1,
      explainStyle: null,
      message: "",
    };
  }

  const latest = valid[0];
  const failedAttempts = valid.filter((s) => s < weakThreshold).length;

  if (latest < 40) {
    return {
      mode: "from_scratch",
      promptHint:
        "نتيجة الطالب الأخيرة على الدرس ضعيفة جدًا — الأساسيات نفسها مش واضحة. ابدأ الأسئلة من المفاهيم الأولية للدرس، بصياغة مباشرة وسهلة، وقبل ما توصل لأسئلة التفاصيل.",
      quizCountMultiplier: 1.5,
      explainStyle: "simpler",
      message: "الأساسيات محتاجة تثبيت — هنبدأ من الأول وبخطوات أبسط 💪",
    };
  }

  if (failedAttempts >= 2 || latest < weakThreshold) {
    return {
      mode: "rebuild_basics",
      promptHint:
        "الطالب فشل في اختبارات سابقة على الدرس. ركّز الأسئلة على المفاهيم الأساسية والتعريفات والقواعد التي تتكرر غالبًا في الامتحانات، بمستوى صعوبة معتدل مباشر.",
      quizCountMultiplier: 1.5,
      explainStyle: "simpler",
      message: "فيه فجوات متكررة في الدرس ده — الاختبار ده هيركّز على الأساسيات الأول.",
    };
  }

  if (valid.length >= 2 && valid[valid.length - 1] >= solidThreshold && latest < solidThreshold) {
    // بدأ قوي ونزل — نسيان: استرجاع، مش إعادة شرح.
    return {
      mode: "retrieval_review",
      promptHint:
        "الطالب كان متقنًا للدرس وبدأت تُنسى عليه بعض التفاصيل. اجعل الأسئلة استرجاعية — تغطي النقاط التي كان يجيب عنها جيدًا سابقًا، وبصياغة تطلب التذكر والتطبيق السريع.",
      quizCountMultiplier: 1,
      explainStyle: "brief",
      message: "مراجعة استرجاعية سريعة — عشان نثبّت اللي بدأ ينسى ⏳",
    };
  }

  if (latest < solidThreshold) {
    return {
      mode: "practice_examples",
      promptHint:
        "الطالب فاهم الأساسيات لكنه لم يصل لمستوى الإتقان. ركّز الأسئلة على التطبيق والأمثلة العملية وحل المسائل أكثر من التعريفات الحرفية.",
      quizCountMultiplier: 1.25,
      explainStyle: "example",
      message: "الفهم تمام — محتاجين تدريب تطبيقي أكتر ✍️",
    };
  }

  return {
    mode: "harder_questions",
    promptHint:
      "الطالب متقن للدرس (نتائجه قوية). اجعل الأسئلة أعلى صعوبة: تطبيق مركّب، تحليل، مواقف مقارنة، وأسئلة أقرب لأسلوب الامتحان الحقيقي.",
    quizCountMultiplier: 1,
    explainStyle: null,
    message: "إتقان ممتاز — هنرفع مستوى الأسئلة للتحدي 🔥",
  };
}

/** يضرب عدد الأسئلة بالمضاعف ويقصّه في الحدود القانونية للراوت (1..10). */
export function applyQuizCountMultiplier(base: number, multiplier: number): number {
  const m = Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1;
  return Math.min(Math.max(Math.round(base * m), 1), 10);
}
