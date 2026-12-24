/**
 * lib/lesson/whiteboard/ai-image.ts — بناء برومبت صورة توضيحية تعليمية للسبورة.
 *
 * دالة **نقية** (pure) — مافيش fetch ولا process.env ولا أي side effect.
 * بتحوّل موضوع الدرس (مع عنوان الفصل والمادة اختيارياً) لبرومبت **إنجليزي**
 * لموديلات توليد الصور (Flux / DALL-E / etc.): دياگرام أو توضيح تعليمي نظيف،
 * وبدون نصوص جوه الصورة عشان نتجنب النصوص المكسرة (garbled text) اللي
 * موديلات الصور بتنتجها لو طلبنا منها تكتب.
 *
 * البرومبت الإنجليزي اختياري هنا لأن موديلات الصور بتدي أفضل جودة بالإنجليزي،
 * و"ممنوع نص" تعليمات عالمية مفهومة من كل الموديلات.
 */

export interface WhiteboardImagePromptInput {
  /** موضوع الدرس — إجباري. */
  topic: string;
  /** عنوان الفصل — بيضيق تركيز الصورة على جزئية محددة. */
  chapterTitle?: string;
  /** المادة (فيزياء، أحياء، رياضة...) — سياق إضافي. */
  subject?: string;
}

/** سقف أحرف الموضوع — نفس سقف topic في feedback. */
const MAX_TOPIC_CHARS = 200;
/** سقف عنوان الفصل. */
const MAX_CHAPTER_CHARS = 120;
/** سقف اسم المادة. */
const MAX_SUBJECT_CHARS = 120;

/**
 * يبني برومبت إنجليزي لصورة توضيحية تعليمية من موضوع الدرس.
 *
 * الخصايص:
 * - دياگرام/توضيح تعليمي نظيف (infographic-style، ألوان فاتحة، خطوط بسيطة)
 * - استعارات بصرية بتوضح المفاهيم المجردة
 * - **ممنوع نصوص** جوه الصورة — تجنب النصوص المكسرة
 * - سياق المادة والفصل بيضيّقوا التركيز لو موجودين
 */
export function buildWhiteboardImagePrompt(input: WhiteboardImagePromptInput): string {
  const topic = input.topic.trim().slice(0, MAX_TOPIC_CHARS);
  const chapter = input.chapterTitle?.trim().slice(0, MAX_CHAPTER_CHARS) ?? "";
  const subject = input.subject?.trim().slice(0, MAX_SUBJECT_CHARS) ?? "";

  const parts: string[] = [];

  // الوصف الأساسي — دياگرام تعليمي نظيف
  parts.push(
    `Educational diagram illustrating the concept of "${topic}". ` +
      `Clean, clear infographic-style illustration suitable for students. ` +
      `Bright colors, simple shapes, visual metaphors that make abstract concepts concrete. ` +
      `Textbook-quality illustration.`,
  );

  // سياق المادة (لو موجود)
  if (subject) {
    parts.push(`Subject area: ${subject}.`);
  }

  // عنوان الفصل (لو موجود) — بيضيق التركيز
  if (chapter) {
    parts.push(`Specifically focusing on: ${chapter}.`);
  }

  // تعليمات تجنب النصوص المكسرة — أهم جزء
  parts.push(
    `Important: Do not include any written text, words, letters, numbers, or labels in the image. ` +
      `Pure visual diagram only, no typography.`,
  );

  return parts.join(" ");
}
