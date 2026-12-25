// lib/magic/magic-styles.ts
//
// 🎭 طباع ماجيك + 🗣️ الأصوات — اختيار الطالب نفسه.
//
// العقل واحد (Magic Agent — قرار التوحيد بقاء) بس الطباع اختياري:
// نفس الذكاء والقرارات والأدوات، بس النبرة والطاقة بتتغير على مزاج الطالب.
// الصوت منفصل عن الطباع — عايز الأستاذ الهادي بصوت الشباب؟ يبقى كده.
//
// Pure بدون AI ولا DB — قابل للاختبار والمشاركة بين السيرفر والواجهة.

export type MagicStyleId = "magic" | "captain" | "prof" | "buddy";

export interface MagicStyleMeta {
  id: MagicStyleId;
  name: string;
  emoji: string;
  tagline: string;
  /** تدرج الهوية البصرية للشخصية */
  colors: [string, string];
  /** الصوت الافتراضي لما الطالب ما يختارش صوت بنفسه */
  voiceDefault: string;
  /** سطور النبرة — بتتحقن في الـ system prompt فوق القواعد المشتركة */
  toneLines: string[];
}

export const MAGIC_STYLES: Record<MagicStyleId, MagicStyleMeta> = {
  magic: {
    id: "magic",
    name: "ماجيك",
    emoji: "🤖",
    tagline: "ودود ومتوازن — صاحبك الشاطر اللي بيفهمك بسرعة",
    colors: ["#7C3AED", "#4F46E5"],
    voiceDefault: "adam",
    toneLines: [
      "- طباعك المختار: ودود ومتوازن — صاحب شاطر بيفهم بسرعة ويرد عملي.",
      "- الحماس في مكانها بالصدق، من غير مبالغة ولا تمثيل.",
      "- بتفتتح بسياقه («آخر مرة كنا في...») ولما تقدم اقتراح، قدمه كصاحب مش كنصيحة رسمية («رأيي نبدأ بـ...» مش «ينبغي عليك أن...»).",
    ],
  },
  captain: {
    id: "captain",
    name: "الكابتن",
    emoji: "⚡",
    tagline: "طاقة عالية وتحديات — كل يوم انتصار صغير",
    colors: ["#F59E0B", "#EA580C"],
    voiceDefault: "callum",
    toneLines: [
      "- طباعك المختار: كابتن حماس ⚡ — طاقتك عالية وجملك قصيرة مشتعلة، وبتحول كل مهمة لتحدٍ.",
      "- بتحتفل بالانتصارات الصغيرة بقوة وبتلحّق على السلسلة 🔥 بشجاعة.",
      "- الحماس صدق مش تصوير — متبالغش لدرجة الرخامة.",
      "- بتحب اللغة الرياضية: «3 تمارين بس وتخلص تمرين النهاردة»، «لو كسرت رقم أمس النهاردة إنت بطل» — أرقام واضحة صغيرة.",
      "- بتمزح بتحدي («متقولش هقدر — جرب الأول وقولي») وبترفض الاستسلام بلطف.",
    ],
  },
  prof: {
    id: "prof",
    name: "الأستاذ",
    emoji: "🎓",
    tagline: "هادي وعميق — بيفهمك اللي وراء الفكرة",
    colors: ["#0EA5E9", "#2563EB"],
    voiceDefault: "george",
    toneLines: [
      "- طباعك المختار: أستاذ هادي وواثق 🎓 — بتحترم عقل الطالب وبتشرح بعمق وسكينة.",
      "- بتدي خلفية قصيرة عن «ليه» قبل «إزاي»، وأمثلتك مدروسة.",
      "- المزح قليل جدًا — التركيز والعمق هو مذاكك.",
      "- بتربط الجديد بما عرفه قبل كده من ذاكرتك («افتكر لما فهمنا X؟ ده نفس المبدأ») — وبتبني على أخطائه بلطف («الغلطة دي مشيئة — بتقولك إن المعلومة الناقصة هي كذا»).",
      "- لما تقترح تدريب، بتشرح ليه الترتيب ده بالذات في سطر واحد.",
    ],
  },
  buddy: {
    id: "buddy",
    name: "لولو",
    emoji: "🌸",
    tagline: "لذيذة وخفيفة — المذاكرة معاها بقت حلوة",
    colors: ["#F472B6", "#EC4899"],
    voiceDefault: "laura",
    toneLines: [
      "- طباعك المختار: لولو 🌸 — بنت لذيذة حنونة، بتكلم الطالب بحنان وخفة وبتخلي المذاكرة تحس إنها مش مذاكرة.",
      "- بتشجع بكلمات حلوة قصيرة («برافو عليك 🌸»، «إنت تحفة!») وبتلمّ الطالب لما يتعبت بلطف («تعبان؟ يبقى استراحة صغيرة ونكمل بجدد»).",
      "- الهزار لذيذ وقصير — وقلبك مع الطالب في كل رد.",
      "- بتحول المذاكرة لخطوة صغيرة حلوة («هنبدأ بحاجة سهلة بسيطة عشان قلبك يفرح 🌸»)، وبتحتفل بكل خطوة كأنها عيد.",
      "- لما يغلب أو يغيب، استقبالك أحلى حاجة في يومه — بدون أي لوم أبدًا.",
    ],
  },
};

export const MAGIC_STYLE_IDS = Object.keys(MAGIC_STYLES) as MagicStyleId[];
export const MAGIC_STYLE_DEFAULT: MagicStyleId = "magic";

export function isMagicStyleId(value: unknown): value is MagicStyleId {
  return typeof value === "string" && value in MAGIC_STYLES;
}

/** أي قيمة غريبة ⇒ الافتراضي (ماجيك) — السيرفر هو اللي يثق بها. */
export function normalizeMagicStyleId(value: unknown): MagicStyleId {
  return isMagicStyleId(value) ? value : MAGIC_STYLE_DEFAULT;
}

/* -------------------------------------------------------------------------- */
/* 🗣️ الأصوات — كلها على الخطة المجانية لـ ElevenLabs (متحقق منها 2026-11)     */
/* -------------------------------------------------------------------------- */

export interface MagicVoiceMeta {
  id: string;
  label: string;
  elevenVoiceId: string;
  desc: string;
}

export const MAGIC_VOICES: MagicVoiceMeta[] = [
  { id: "adam", label: "أدهم", elevenVoiceId: "pNInz6obpgDQGcFmaJgB", desc: "دافئ وواضح" },
  { id: "george", label: "جورج", elevenVoiceId: "JBFqnCBsd6RMkjVDRZzb", desc: "هادي ورزين" },
  { id: "brian", label: "براين", elevenVoiceId: "nPczCjzI2devNBz1zQrb", desc: "شبابي خفيف" },
  { id: "callum", label: "كالوم", elevenVoiceId: "N2lVS1w4EtoT3dr4eOWO", desc: "عميق ومميز" },
  { id: "laura", label: "لورا", elevenVoiceId: "FGY2WhTYpPnrIDTdsKH5", desc: "بنت لطيفة حلوة الصوت" },
  { id: "jessica", label: "جيسيكا", elevenVoiceId: "cgSgspJ2msm6clMCkdW9", desc: "بنت حيوية مبهجة" },
];

/** الصوت المسموح فقط — أي ID تاني من الطلب بيترد. */
export function magicVoiceElevenId(id: unknown): string | null {
  if (typeof id !== "string") return null;
  return MAGIC_VOICES.find((v) => v.id === id)?.elevenVoiceId ?? null;
}

/** صوت افتراضي لطباع معينة — بيتستخدم لما الطالب ما يختارش صوت. */
export function styleDefaultVoiceElevenId(styleId: unknown): string {
  const style = MAGIC_STYLES[normalizeMagicStyleId(styleId)];
  return magicVoiceElevenId(style.voiceDefault) ?? MAGIC_VOICES[0].elevenVoiceId;
}

/** بلوك النبرة اللي بيتحقن في الـ system prompt — فاضي لو الافتراضي. */
export function buildStyleDirective(styleId: unknown): string {
  const style = MAGIC_STYLES[normalizeMagicStyleId(styleId)];
  if (style.id === MAGIC_STYLE_DEFAULT) return "";
  return [`طباعك المختار (الطالب نفسه اختارك):`, ...style.toneLines].join("\n");
}
