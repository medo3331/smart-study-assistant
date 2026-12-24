/**
 * lib/lesson/whiteboard/ask.ts — سؤال الموديل عن الرسم نفسه (P6 backend).
 *
 * الطالب بيسأل مدرّس ماجيك عن حاجة شايفاها على السبورة: «ده إيه؟» أو
 * «ليه الطلوع ده طلع كده؟». الراوت بيبعت السؤال + (اختياريًا) صورة السبورة،
 * والموديل — vision لو الصورة موجودة — بيجاوب **معتمداً على الرسم نفسه**
 * + سياق الدرس، باللهجة المصرية من شخصية مدرّس ماجيك.
 *
 * · buildAskMessages — رسائل نصية أو رؤية حسب وجود الصورة.
 * · readAskQuestion / readChapterTitles — تحقيق مدخلات الكلاينت.
 * · parseAskResponse — تنظيف رد الموديل (نص plain، مش JSON).
 *
 * الملف **نقّي** (pure) — مافيش fetch ولا process.env.
 */

import type { AiChatMessage } from "@/lib/ai/types";
import { WHITEBOARD_TUTOR_PERSONA } from "./tutor-persona";

/** سقف سؤال الطالب — نفس سقف سؤال التصحيح في feedback. */
export const MAX_ASK_QUESTION_CHARS = 400;
/** سقف إجابة الموديل — رد قصير مفيد للطالب على الشاشة. */
export const MAX_ASK_ANSWER_CHARS = 1_200;

/* ═════════════════ 1) تحقيق مدخلات الكلاينت ═════════════════ */

/** سؤال الطالب — string غير فاضي بعد التقليم، وإلا بيرجع "" (الراوت يرد 400). */
export function readAskQuestion(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.trim().slice(0, MAX_ASK_QUESTION_CHARS);
}

/** عناوين فصول الدرس — نفس نمط feedback route: strings غير فاضية بتتفلتر. */
export function readChapterTitles(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return (raw as unknown[])
    .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
    .map((t) => t.trim().slice(0, 120))
    .slice(0, 12);
}

/* ═════════════════ 2) بناء رسائل الموديل ═════════════════ */

export type AskPromptArgs = {
  question: string;
  /** موضوع الدرس — من الكلاينت أو من الدرس المحفوظ. */
  topic?: string;
  subject?: string;
  chapterTitles?: string[];
  /** صورة السبورة كـ data URL (عدّت readBoardImage) — vision لو موجودة. */
  boardImage?: string | null;
};

/**
 * بناء رسائل سؤال الطالب:
 * · مع صورة ⇒ content parts (نص + image_url) والموديل بيعتمد على الرسم نفسه.
 * · من غير صورة ⇒ نص عادي بسياق الدرس بس.
 */
export function buildAskMessages(args: AskPromptArgs): AiChatMessage[] {
  const subject = args.subject?.trim() ? `${args.subject.trim()} — ` : "";
  const topic = args.topic?.trim() || "الدرس";
  const outline = args.chapterTitles?.length
    ? `\n\nفصول الدرس:\n${args.chapterTitles.slice(0, 12).map((t, i) => `${i + 1}. ${t}`).join("\n")}`
    : "";
  const context = `الدرس: ${subject}${topic}${outline}`;
  const question = args.question.trim().slice(0, MAX_ASK_QUESTION_CHARS);

  if (args.boardImage) {
    const text = `${context}

سؤال الطالب عن الرسم على السبورة: «${question}»

📷 بص على صورة السبورة واوضّحله السؤال ده **معتمداً على الرسم نفسه** — اقرأ خط الطالب والرسومات من الصورة ورد عليه بالمصري المنطوق، بجمل قصيرة وواضحة زي مدرّس في الفصل. لو جزء من الرسم مش واضح قول له ده بصدق وماتخترعش.`;

    return [
      { role: "system", content: WHITEBOARD_TUTOR_PERSONA },
      {
        role: "user",
        content: [
          { type: "text", text },
          { type: "image_url", image_url: { url: args.boardImage } },
        ],
      },
    ];
  }

  const text = `${context}

سؤال الطالب: «${question}»

اجاوبه بالمصري المنطوق زي مدرّس في الفصل — بجمل قصيرة واضحة، واعتمد على سياق الدرس. لو محتاج معلومة مش موجودة في السياق قول له بصدق وماتخترعش.`;

  return [
    { role: "system", content: WHITEBOARD_TUTOR_PERSONA },
    { role: "user", content: text },
  ];
}

/* ═════════════════ 3) تنظيف رد الموديل ═════════════════ */

/**
 * رد السؤال نص plain مش JSON — مجرد تقليم وسقف طول، مع رفض الرد الفاضي
 * (الراوت بيعتبرها فشل ويعيد المحاولة / يسترجع الكريدت).
 */
export function parseAskResponse(text: string): string {
  const answer = text.trim().slice(0, MAX_ASK_ANSWER_CHARS);
  if (!answer) throw new Error("Ask answer is empty");
  return answer;
}
