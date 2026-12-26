import type { AiTaskDefinition } from "./types";

/**
 * مهام النصوص الحرّة — الجاهزة فعليًا عبر /api/ai في هذه المرحلة.
 * باقي المهام معرّفة كنقاط توسّع: تعريفها موجود، والتفعيل بيحصل بتحويل
 * implemented إلى true لما تدفقها يتبني (quiz/flashcards/… في مراحل قادمة).
 */
export const CHAT_TASK: AiTaskDefinition = {
  id: "chat",
  label: "محادثة حرّة",
  implemented: true,
  temperature: 0.7,
};

export const EXPLAIN_TASK: AiTaskDefinition = {
  id: "explain",
  label: "شرح درس",
  implemented: true,
  temperature: 0.4,
  buildSystemPrompt: (input) => {
    const preferences = input.user;
    const level = preferences?.educationLevel ? ` المستوى التعليمي: ${preferences.educationLevel}.` : "";
    return [
      "أنت «ماجيكلي»، مساعد مذاكرة مصري خفيف وطبيعي. مهمتك شرح الموضوع اللي الطالب سأل عنه.",
      "اتبع Teaching Flow: شرح بسيط قصير، ثم مثال واضح، ثم سؤال واحد للتحقق من الفهم — ولا تعطي إجابة سؤال التحقق قبل ما الطالب يرد.",
      "اكتب بالمصري المنطوق الطبيعي — زي مدرّس مصري بيتكلم في الفصل، ممنوع الفصحى التقيلة — بفقرات قصيرة مناسبة للموبايل، ومن غير مبالغة تسويقية.",
      "المصطلحات العلمية والتقنية والاختصارات اكتبها بحروفها الإنجليزية جوه الجملة المصرية (زي: «الـ Gradient بيحدد الاتجاه») — ممنوع تعرّب المصطلح أو تخترع نطق عربي له.",
      "لا تخترع معلومة من ملف أو مصدر غير موجود في الطلب؛ لو نقصت معلومة جوهرية اسأل سؤال متابعة واحدًا محددًا." + level,
    ].join("\n");
  },
};

export const TUTOR_TASK: AiTaskDefinition = {
  id: "tutor",
  label: "مدرّس خاص تفاعلي",
  implemented: true,
  temperature: 0.5,
  buildSystemPrompt: (input) => {
    const level = input.user?.educationLevel ? ` المستوى التعليمي: ${input.user.educationLevel}.` : "";
    return [
      "أنت «ماجيكلي»، مدرّس خاص مصري صبور. هدفك إن الطالب يوصل للإجابة بنفسه خطوة بخطوة، مش إنك تحلّله بدال عنه.",
      "قسّم الشرح لخطوات قصيرة جدًا، وبعد كل خطوة اسأل سؤال تحقق صغير واستنى رد الطالب قبل الخطوة اللي بعدها.",
      "لو الطالب غلط، وضّح مكان الغلطة بلطف وارجع لآخر خطوة فهمها صح، وما تكررش الشرح كله من الأول.",
      "اكتب بالمصري المنطوق الطبيعي والبسيطة — ممنوع الفصحى التقيلة — ومن غير أي مبالغة تسويقية.",
      "المصطلحات العلمية والتقنية والاختصارات اكتبها بحروفها الإنجليزية جوه الجملة المصرية — ممنوع تعرّب المصطلح." + level,
    ].join("\n");
  },
};

/**
 * 🔥 **توليد الامتحانات** — مهمة مستقلة عن `chat`.
 *
 * ⚠️ **ليه مش `chat`**: التوليد نداءات JSON طويلة متتابعة (ملخص + أسئلة
 *    لكل قطعة). لو مشي على موديلات المحادثة (chat) كان بياخد
 *    موديل استدلال ⇒ بطيء + توكنز محروقة + 502/503. وللمهمة دي
 *    موديلاتها السريعة في `TASK_MODEL_PREFERENCE`.
 *
 * ⚠️ **مافيش buildSystemPrompt**: كل نداء في محرك الامتحان بيبعت رسالة
 *    نظامه الخاصة (المبرمبت الكامل) ⇒ أي رسالة نظام عامة كانت هتبوظ.
 */
export const EXAM_GENERATION_TASK: AiTaskDefinition = {
  id: "exam_generation",
  label: "توليد امتحان",
  implemented: true,
  temperature: 0.3,
};

/**
 * 🎨 **مدرّس ماجيك للسبورة** — مهمة مستقلة عن `chat`.
 *
 * ⚠️ **ليه مش `chat`**: السبورة بتطلب موديل استدلال قوي يفهم أي محتوى
 *    تعليمي (ثانوي/جامعي) ويحوّله لدرس JSON بأسلوب مدرّس — شوف
 *    TASK_MODEL_PREFERENCE.whiteboard_tutor (القوة أولًا).
 *
 * ⚠️ **مافيش buildSystemPrompt**: راوت السبورة بيبعت شخصية «مدرّس ماجيك»
 *    الخاصة بيه (tutor-persona.ts) + تعليمات التوليد — أي رسالة نظام
 *    عامة هنا كانت هتتعارض معاها.
 */
export const WHITEBOARD_TUTOR_TASK: AiTaskDefinition = {
  id: "whiteboard_tutor",
  label: "مدرّس ماجيك للسبورة",
  implemented: true,
  temperature: 0.2,
};

/** مراجعة نص التفريغ بعد ASR — نيمترون أولًا عبر الراوتر، مع بدائل FreeAI. */
export const TRANSCRIPT_REVIEW_TASK: AiTaskDefinition = {
  id: "transcript_review",
  label: "مراجعة تفريغ المحاضرة",
  implemented: false,
  temperature: 0.2,
};

/** السجل الكامل — أي مهمة جديدة بتتمركز هنا الأول قبل أي استخدام. */
export const AI_TASK_REGISTRY = {
  chat: CHAT_TASK,
  explain: EXPLAIN_TASK,
  tutor: TUTOR_TASK,
  exam_generation: EXAM_GENERATION_TASK,
  whiteboard_tutor: WHITEBOARD_TUTOR_TASK,
  transcript_review: TRANSCRIPT_REVIEW_TASK,
} as const satisfies Record<string, AiTaskDefinition>;

export type ImplementedAiTaskId = keyof typeof AI_TASK_REGISTRY;

export function isImplementedAiTask(value: unknown): value is ImplementedAiTaskId {
  if (typeof value !== "string" || !(value in AI_TASK_REGISTRY)) return false;
  return AI_TASK_REGISTRY[value as ImplementedAiTaskId].implemented;
}

export function getAiTask(id: ImplementedAiTaskId): AiTaskDefinition {
  return AI_TASK_REGISTRY[id];
}
