/**
 * lib/lesson/whiteboard/vision-handwriting.ts — قراءة خط الطالب بالرؤية (P1).
 *
 * بدل ما الموديل يقرأ كتابة الطالب كنص مرقّم (مسار feedback.ts النصي)،
 * الكلاينت بيبعت **صورة السبورة** (data URL PNG) والموديل بيقرا خط الطالب
 * والرسومات **من الصورة نفسها** — وده أدق للخط اليدوي ومش بيعتمد على
 * تحويل النقاط لنص.
 *
 * · بناء رسائل الرؤية: buildVisionFeedbackMessages (content parts:
 *   text prompt بالعربية المصرية + image_url).
 * · تحقيق صورة السبورة: readBoardImage (data URL PNG بس، سقف ~2MB).
 * · parsing: نفس بوابة parseFeedbackResponse من feedback.ts — نفس الـ schema.
 *
 * الملف **نقّي** (pure) — مافيش fetch ولا process.env.
 * لو مفيش موديل رؤية متاح في الـ registry، الراوت بيرجع للمسار النصي
 * القديم عادي (fallback آمن) — ده مش مسؤولية الملف ده.
 */

import type { AiChatMessage } from "@/lib/ai/types";
import {
  FEEDBACK_SCHEMA_HINT,
  JSON_ONLY_RULE,
  type FeedbackMode,
} from "./feedback";
import { WHITEBOARD_TUTOR_PERSONA } from "./tutor-persona";

/** نفس بوابة التحقق — الموديل بيرد بـ JSON ونفس الـ schema في المسارين. */
export { parseFeedbackResponse } from "./feedback";

/* ═════════════════ 1) تحقيق صورة السبورة ═════════════════ */

/**
 * سقف صورة السبورة كـ data URL — ~2MB باينري بعد الـ base64 (base64 يكبّر
 * الحجم ≈ ×1.37): 2MiB ⇒ ≈2,796,214 حرف مع الـ prefix. السقف 2,800,000.
 */
export const MAX_BOARD_IMAGE_DATA_URL_CHARS = 2_800_000;

const BOARD_IMAGE_PREFIX = "data:image/png;base64,";

/**
 * تحقق صورة السبورة القادمة من الكلاينت — **data URL PNG بـ base64 بس**،
 * وبحجم مقيد. بيرجع الـ data URL لو صالح، أو null لو مكسور/مش PNG/كبير.
 *
 * ⚠️ بيرجع null في الحالتين: غايب أو باطل — الراوت هو اللي يفرّق
 * (غايب ⇒ مسار نصي عادي؛ باطل ⇒ 400).
 */
export function readBoardImage(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (!raw.startsWith(BOARD_IMAGE_PREFIX)) return null;
  if (raw.length > MAX_BOARD_IMAGE_DATA_URL_CHARS) return null;
  const payload = raw.slice(BOARD_IMAGE_PREFIX.length);
  if (payload.length === 0) return null;
  // فحص خفيف لأبجدية base64 (من غير decode كامل للحمولة).
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) return null;
  return raw;
}

/* ═════════════════ 2) بناء رسائل الرؤية ═════════════════ */

/** تعليمات كل وضع تصحيح — بنسخة الرؤية: الموديل بيقرأ من الصورة مش من أرقام. */
const VISION_MODE_INSTRUCTIONS: Record<FeedbackMode, string> = {
  understand: `المطلوب: بص على صورة السبورة واقرأ خط الطالب والرسومات اللي كتبها.
- commentary: اكتب إيه اللي الطالب كتبه بالظبط وبترتيبه، بالعربي الواضح والمصري المنطوق.
- marks: حط علامة hint على كل عنصر مهم في كتابته مع ملاحظة قصيرة بتوضح معناه. index = ترتيب العنصر لما قرأته من الصورة (أول عنصر = 0).
- لو الخط مش واضح، قول ده بصدق واقترح عليه يكتب أوضح.
- مفيش score ولا strengths ولا weakSpots في الوضع ده.`,
  check: `المطلوب: بص على صورة السبورة وصَحِّح حل الطالب زي مدرّس خبير.
- قيّم كل عنصر مهم شفته في كتابته: correct (صح)، wrong (غلط)، hint (ناقص أو محتاج انتباه) — مع ملاحظة قصيرة. index = ترتيب العنصر لما قرأته من الصورة (أول عنصر = 0).
- overlays: حدد على اللوحة (إحداثيات البورد 1000×600): دايرة حوالين الغلطة (ellipse color: red)، سهم للخطوة الناقصة (arrow color: amber)، ✓ خضرا على الصحيح (text color: green).
- strengths وweakSpots: نقطة أو اتنين لكل واحدة — من حلّه الفعلي مش عموميات.
- لو الحل كله صح، قول له بوضوح وامدحه من غير مبالغة. ممنوع تخترع معلومة.`,
  exam_check: `المطلوب: الطالب في وضع امتحان — كتب حله على السبورة من غير ما يشوف المذكور. بص على صورة السبورة وقيّم الحل تقييم امتحاني عادل.
- صحّح عنصر عنصر بنفس قواعد التصحيح (marks + overlays تحدد على اللوحة بإحداثيات 1000×600). index = ترتيب العنصر لما قرأته من الصورة (أول عنصر = 0).
- strengths وweakSpots: من حلّه الفعلي — weakSpots هي نقاط ضعفه المحددة اللي لازم يراجعها.
- score: درجة من 100 تعكس اكتمال وصحة الحل — عادل مش متساهل.
- في الآخر وقّف عليه بخطوة عملية واحدة يحسّن بيها (commentary).`,
};

export type VisionFeedbackPromptArgs = {
  mode: FeedbackMode;
  topic: string;
  subject?: string;
  /** سؤال أو المطلوب اللي الطالب بيحله — اختياري. */
  question?: string;
  /** عناوين فصول الدرس — سياق إيه اللي اتشرح قبل كده. */
  chapterTitles?: string[];
  /** 🧠 نقاط ضعف سابقة (تدريس تكيفي) — نفس المسار النصي. */
  previousWeakSpots?: string[];
  /** صورة السبورة كـ data URL — لازم تكون عدّت readBoardImage. */
  boardImage: string;
};

/** سقف نقاط الضعف المتاحة — نفس سقف المسار النصي. */
const MAX_PREVIOUS_WEAK_SPOTS = 5;

/**
 * بناء رسائل الرؤية للتصحيح — نظام بشخصية مدرّس ماجيك + مستخدم فيه:
 * جزء نص (السياق + تعليمات الوضع + مخطط JSON) وجزء صورة (image_url).
 */
export function buildVisionFeedbackMessages(
  args: VisionFeedbackPromptArgs,
): AiChatMessage[] {
  const subject = args.subject?.trim() ? `${args.subject.trim()} — ` : "";
  const outline = args.chapterTitles?.length
    ? `\n\nفصول الدرس اللي اتشرح قبل كده على السبورة:\n${args.chapterTitles.slice(0, 12).map((t, i) => `${i + 1}. ${t}`).join("\n")}`
    : "";
  const weakSpots = (args.previousWeakSpots ?? []).filter(Boolean).slice(0, MAX_PREVIOUS_WEAK_SPOTS);
  const adaptive = weakSpots.length
    ? `\n\n🧠 ذاكرة الطالب — نقاط ضعف اتسجلت من تصحيحات سابقة لنفس الطالب:\n${weakSpots.map((w) => `- ${w}`).join("\n")}\nالتزم بيها: ركّز عليها لو الحل الجديد لمسها، بسّط فيها أكتر من العادة، ولو اتحسّنت قول له بوضوح إنه تحسّن فيها.`
    : "";
  const question = args.question?.trim()
    ? `\n\nالمطلوب من الطالب (سؤاله أو المسألة): «${args.question.trim().slice(0, 400)}»`
    : "";

  const text = `الدرس: ${subject}${args.topic}${outline}${question}${adaptive}

📷 دي **صورة السبورة كما شافها الطالب** — اقرأ خط يده والرسومات منها مباشرة، متعتمدش على تخمين.

${VISION_MODE_INSTRUCTIONS[args.mode]}

أعد JSON بالمخطط ده بالظبط (البورد 1000×600، والـ overlays جواه):
${FEEDBACK_SCHEMA_HINT}`;

  return [
    { role: "system", content: WHITEBOARD_TUTOR_PERSONA + JSON_ONLY_RULE },
    {
      role: "user",
      content: [
        { type: "text", text },
        { type: "image_url", image_url: { url: args.boardImage } },
      ],
    },
  ];
}
