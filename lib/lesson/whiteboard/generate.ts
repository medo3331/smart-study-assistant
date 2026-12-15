/**
 * توليد الدرس المرئي — بناء البرومبت وتحقق المخرجات (سيرفر فقط).
 *
 * المبدأ الاقتصادي: توليد واحد للدرس كله (JSON واحد) — الرسم والتشغيل
 * كله محلي في المتصفح من غير أي استدعاء AI إضافي.
 *
 * الـ cues هي جوهر التزامن: كل عنصر رسم لازم cue بتاعته تكون عبارة
 * **حرفية** جوه narration المقطع — التوقيت بيتحسب من موضعها في النص
 * (timeline.ts) مش من تخمين الموديل.
 */

import { validateStructured } from "@/lib/ai/structured";
import type { AiChatMessage } from "@/lib/ai/types";
import { ICON_PRESETS } from "./icons";
import {
  parseWhiteboardLesson,
  MAX_CHAPTERS,
  MAX_DRAWS_PER_SEGMENT,
  MAX_SEGMENTS_PER_CHAPTER,
  type WhiteboardLesson,
} from "./types";
import { WHITEBOARD_TUTOR_PERSONA } from "./tutor-persona";

const SCHEMA_HINT = `{
  "topic": "عنوان الدرس",
  "lang": "ar",
  "chapters": [
    {
      "title": "عنوان الفصل",
      "source": "lecture أو files",
      "quiz": { "question": "سؤال عن الفصل؟", "options": ["اختيار 1", "اختيار 2", "اختيار 3", "اختيار 4"], "answer": 1, "explain": "ليه ده الصح" },
      "segments": [
        {
          "narration": "جملة أو جملتين من التعليق الصوتي (مصري منطوق طبيعي — والمصطلح التقني بحروفه الإنجليزية)",
          "draws": [
            { "kind": "rect", "x": 100, "y": 80, "w": 220, "h": 90, "label": "نص", "cue": "عبارة من الـ narration" },
            { "kind": "ellipse", "cx": 600, "cy": 150, "rx": 110, "ry": 65, "label": "نص", "cue": "..." },
            { "kind": "icon", "icon": "heart", "x": 380, "y": 200, "w": 150, "h": 150, "label": "القلب", "color": "red", "cue": "..." },
            { "kind": "image", "page": 3, "x": 620, "y": 90, "w": 320, "h": 240, "label": "شكل ٣ من الملف", "cue": "..." },
            { "kind": "arrow", "x1": 320, "y1": 170, "x2": 490, "y2": 150, "color": "red", "cue": "..." },
            { "kind": "curve", "x1": 200, "y1": 400, "cx": 350, "cy": 300, "x2": 500, "y2": 400, "cue": "..." },
            { "kind": "diamond", "x": 600, "y": 300, "w": 160, "h": 90, "label": "قرار؟", "cue": "..." },
            { "kind": "frame", "x": 80, "y": 260, "w": 400, "h": 220, "label": "المرحلة الأولى", "cue": "..." },
            { "kind": "text", "x": 500, "y": 320, "text": "نص", "cue": "..." }
          ]
        }
      ]
    }
  ]
}`;

/** 🎨 هوية المولّد — شخصية «مدرّس ماجيك» + قاعدة الخرج الصارم. */
const SYSTEM_PROMPT =
  WHITEBOARD_TUTOR_PERSONA +
  "\n\nقاعدة خرج صارمة: أعد **JSON فقط** بدون أي نص خارج الـ JSON أو code fences.";

export const WHITEBOARD_GENERATION_INSTRUCTION = `حوّل مادة الدرس الآتية إلى درس شرح مرئي على سبورة (whiteboard lesson) بصيغة JSON بالمخطط الآتي بالظبط:

${SCHEMA_HINT}

قواعد إلزامية:
1. ${MAX_CHAPTERS} فصول كأقصى حد — كل فصل يغطي فكرة واحدة أساسية بترتيب منطقي (من التعريف للتطبيق).
2. كل فصل ${MAX_SEGMENTS_PER_CHAPTER} مقاطع كأقصى حد، وكل مقطع narration **من 3 إلى 5 جمل شرح غنية** (الحد 500 حرف — استغله): جملة بتقدم الفكرة، وجملة أو اتنين بيفككوها من المادة (تعريف/سبب/رقم/مثال من السلايد)، وجملة بتربط بالرسمة اللي بتظهر («الصندوق ده معناه…»). **ممنوع سلايد يتلخص في كلمتين أو جملة واحدة** — لو السلايد طويل، قسّمه على مقاطع أكتر مش اقطع الشرح. الـ narration **بالمصري المنطوق الطبيعي** زي مدرّس بيتكلم في الفصل — ممنوع الفصحى التقيلة — والمصطلحات العلمية والتقنية بحروفها الإنجليزية جوه الجملة (زي: «الـ Enzyme بيسرّع التفاعل عشان...»).
3. كل مقطع من 1 إلى ${MAX_DRAWS_PER_SEGMENT} عناصر رسم على بورد 1000×600 بكسل — الأشكال متوزعة على البورد كله من غير تراكم فوق بعض، والأبعاد معقولة (أصغر rect‏ 140×70 تقريبًا).
4. **cue** لكل عنصر رسم: عبارة قصيرة (كلمتين لخمس) موجودة **حرفيًا حرف بحرف** داخل narration نفس المقطع — العنصر بيظهر بالظبط لما الكلام بيوصله.
5. label النصوص قصيرة (كلمة لثلاث كلمات) — النص العربي يظهر من اليمين، فضع نص العناوين في منتصف الأشكال (x مركزي).
6. استخدم arrow للعلاقات والاتجاهات، line للفصل بين المناطق، ellipse للأجسام/الدوائر، rect للصناديق والمفاهيم، text للعناوين والقيم.
7. الرسم لازم يكون شرح فعلي للمادة — خطوات، تدفقات، علاقات، مقارنات — مش زخرفة.
8. لا تخترع معلومات غير موجودة في المادة.
9. **الفصول تتبع سلايدات الشرح المنظمة الواردة في المادة**: فصل واحد لكل سلايد **بنفس الترتيب ونفس العنوان** (chapter.title = عنوان السلايد من غير كلمة «سلايد») — وchapter.source حسب أصل السلايد المكتوب عنده (🎙️ ⇒ "lecture"، 📎 ⇒ "files"). لو السلايدات أكثر من ${MAX_CHAPTERS} ادمج المتتالية المتقاربة. لو مفيش سلايدات، رتّب فصول منطقية وعلّم كل فصل بالمصدر المناسب.

الرسم الاحترافي — قواعد صارمة:
10. **الأيقونات أولاً**: أي عضو أو جسم أو عامل مبيولوجي بيتشرح ⇒ استخدم kind: "icon" من المكتبة دي بدل مربع عام: ${ICON_PRESETS.join(", ")}. مثال: درس دورة الدم ⇒ icon: "heart"، درس التنفس ⇒ icon: "lungs". الأيقونة بتترسم يدويًا والـ label بيتكتب تحتها.
11. **ألوان دلالية**: الحقل color الاختياري: "red" للشرايين والدم المؤكسج والخطر، "blue" للأوردة والدم غير المؤكسج، "green" للنتايج والخطوات الصحيحة، "amber" للتحذيرات والخطوات الحرجة. استخدمها باستمرار بنفس المعنى طول الدرس.
12. **تدفقات منظمة**: المسارات والخوارزميات ⇒ معين "diamond" لكل قرار/سؤال، "frame" لتجميع كل مرحلة في صندوق واحد بعنوان، "curve" للسهم الراجع في الدورات. التدفق يمشي في اتجاه واحد واضح.
13. **توزيع البورد**: رتّب الشبكياً من غير تكديس — العنوان أعلى، التدفق أفقي أو من فوق لتحت بمسافات واضحة (٦٠ بكسل فأكثر بين العناصر)، والعناصر مربوطة بأسهم مش متلزقة في بعض.
14. **أشكال المادة الأصلية**: لو المادة بتذكر شكل أو رسم أو مخطط أو جدول (زي «شكل ٣» أو Figure أو رسم توضيحي أو جدول مقارنة) ⇒ لازم تعيد رسمه على البورد كشرح كامل: الأجزاء الرئيسية كأشكال معنونة (rect/ellipse/icon)، والعلاقات بينها بأسهم، والقيم المهمة كنصوص — مع ذكره في narration. متتخطاش أي شكل مذكور في المادة.

أسلوب المدرّس — قواعد التدريس (إلزامية):
15. **بنية الدرس كمدرّس**: افتتاحية بتجيب الانتباه (ليه الموضوع ده مهم/بتستخدمه فين) ⇒ شرح من المعروف للمجهول (فكرة أساسية أولاً ثم تفاصيلها) ⇒ مثال تطبيقي من الحياة أو من أسئلة الامتحانات ⇒ **فصل أخير «خلاصة»** بيراجع النقاط الأساسية على البورد كخريطة مراجعة سريعة.
16. **narration بلسان مدرّس واقف على سبورة**: جُمل شرح حية بتعليق على الرسم («لاحظ إن…»، «تعالوا نتتبع الخطوة دي…»، «السهم ده معناه…») — ممنوع تلخيص موسوعي جاف أو نسخ نص المادة حرفيًا. كل narration (3-5 جمل) بيتعليق على الرسمة وأخد المعلومة من نص السلايد — الشرح أغنى من العنوان: سبب، آلية، مثال، أو تنبيه.
17. **الرسم يتبع تسلسل الشرح**: عنوان الدرس أعلى أول بورد، كل فصل بيبني على اللي قبله (مش بيمسحه)، الخطوات مرتبة بالاتجاه، والأسهم بتروح وراجعة بشكل مفهوم — الطالب اللي بيتفرج من غير صوت لازم يفهم القصة من الرسمة لوحدها.
18. **🖼️ صور الملف الأصلي**: لو وصلك 【كتالوج صور الملف الأصلي】⇒ استخدم kind: \"image\" بـ page من أرقام الكتالوج للشكل أو المخطط أو الجدول أو الصورة المذكورة في نص السلايد المطابق للفصل، وعلّق عليها في narration («الصورة دي من ملفك بتوضّح…»). الصورة بتظهر جنب رسمك اليدوي — ضيف كمان 2-3 عناصر يدوية (أسهم/نصوص) بتشرح أجزاء الصورة. **ما تستخدمش image أبدًا لو الكتالوج مش موجود**، وأقصى عدد صور للدرس كله 4.
19. **🧠 سؤال الفصل (quiz)**: أضف quiz لفصلين أو تلاتة (مش كل الفصول): سؤال اختيار من متعدد (2-4 اختيارات) بيقيس فهم جوهر الفصل، answer = index الإجابة الصحيحة (0-based)، وexplain سطر واحد بيفسر. السؤال من محتوى الفصل نفسه — ممنوع معلومات من بره المادة.`;

export type WhiteboardSourceContext = {
  topic: string;
  subject: string;
  /**
   * سلايدات الشرح المنظمة (نص منسّق: رقم + مصدر + عنوان + نقاط) —
   * الفصول بتتبعها 1:1. مصدر التوليد الفعلي للتنظيم.
   */
  slidesText: string;
  /** تفريغ المحاضرة — سياق إضافي (مش أساس التقسيم). */
  contextText: string;
  lang: "ar" | "en";
  /**
   * 🎓 خطة المدرّس التكيفية (adaptive.ts) — أسلوب المادة ونوع المحتوى
   * والمرحلة. null/فاضي = شرح عام (بدون حشو في البرومبت).
   */
  teachingPlan?: string | null;
  /**
   * 🖼️ كتالوج صور الملف الأصلي — صفحات مرشّحة للعرض كصور على البورد.
   * null = مفيش ملف PDF ⇒ قاعدة 18 بتمنع kind:"image" تمامًا.
   */
  imageCatalog?: WhiteboardImageCatalog | null;
  /** 🎛️ تحكيم الطالب قبل التوليد (Steering). */
  steer?: WhiteboardSteer | null;
};

/** كتالوج صور الملف — الراوت اللي بيجهزه من source_material. */
export type WhiteboardImageCatalog = {
  fileId: string;
  pageCount: number;
  /** صفحات مرشّحة: فيها أشكال/جداول/نص قصير (صفحة ممسوحة أو رسم). */
  pages: { page: number; label: string; hint: string }[];
};

/** تحكيم الطالب: نمط الشرح + عمقه + عدد الفصول + تركيز خاص. */
export type WhiteboardSteer = {
  /** 🎬 deep = شرح مفصّل ~5 دقايق (نمط مدفوع — pricing منفصل). */
  mode?: "standard" | "deep";
  depth?: "quick" | "standard" | "deep";
  /** عدد الفصول المطلوب (3..8) — غير موجود = الموديل يقرر. */
  chapters?: number;
  /** تركيز خاص بنص الطالب (≤300 حرف) — في deep بيبقى الجزء المستهدف. */
  focus?: string;
};

/** سقوف النص — داخل حد TPM للمزوّدات المجانية (Groq مجاني = 8k tokens/دقيقة). */
const SLIDES_MAX_CHARS = 4_000;
const CONTEXT_MAX_CHARS = 1_200;

/**
 * 💰 تقدير توكنز البرومبت — خشن (عربي/إنجليزي مختلط ≈ 2.8 حرف/توكن).
 * الراوت بيستخدمه يضغط سقف الرد بحيث البرومبت + الرد يمّوا تحت 8k TPM
 * بتاع Groq المجاني — وإلا الطلب بيرجع HTTP 413.
 */
export function estimateMessagesTokens(messages: { content: string }[]): number {
  const chars = messages.reduce((sum, m) => sum + m.content.length, 0);
  return Math.ceil(chars / 2.8);
}

export function buildWhiteboardMessages(context: WhiteboardSourceContext) {
  const slides = context.slidesText.trim() || "غير متوفرة — رتّب فصول منطقية من السياق.";
  const contextBlock = context.contextText.trim()
    ? ["", "【تفريغ المحاضرة — للسياق والتفاصيل الإضافية】", "<<<", context.contextText.slice(0, CONTEXT_MAX_CHARS), ">>>"].join("\n")
    : "";
  const planBlock = context.teachingPlan?.trim()
    ? ["", "【خطة المدرّس — أسلوب المادة ونوع المحتوى والمرحلة — التزم بها فوق كل شيء】", "<<<", context.teachingPlan.trim(), ">>>"].join("\n")
    : "";
  /* 🖼️ كتالوج الصور — فاضي أو غايب ⇒ القاعدة 18 بتمنع image نهائيًا. */
  const imagesBlock =
    context.imageCatalog && context.imageCatalog.pages.length > 0
      ? [
          "",
          "【كتالوج صور الملف الأصلي — استخدم page من الأرقام دي فقط في kind:\"image\"】",
          `الملف: ${context.imageCatalog.pageCount} صفحة. الصفحات المرشّحة:`,
          ...context.imageCatalog.pages.map(
            (p) => `- صفحة ${p.page} (${p.label}): ${p.hint}`
          ),
        ].join("\n")
      : "";
  /* 🎛️ تحكيم الطالب — أعلى من الخطة التكيفية (طلب صريح). */
  const steer = context.steer;
  const steerLines: string[] = [];
  if (steer?.mode === "deep") {
    steerLines.push(
      "🎬 **نمط مفصّل (شرح 5 دقايق متواصلة)** — ده أهم تعليمات: " +
        "كل مقطع narration من 3 إلى 4 جمل غنية (الحد المسموح 500 حرف للمقطع — استغله)، " +
        "اشرح ببطء وترتيب: تعريف → تفكيك الجزئيات → خطوات مرقمة → مثال محلول → تنبيه لغلط شائع. " +
        "الرسم أكثف وأدق: ضيف تفاصيل أكثر للبورد (قيم، أسماء، أسهم توضيحية)، " +
        "وفصل «خلاصة» آخر الدرس بيراجع كل النقاط كخريطة مراجعة."
    );
    if (steer.focus?.trim()) {
      steerLines.push(`الجزء المطلوب شرحه بالتفصيل: «${steer.focus.trim().slice(0, 300)}» — ركّز الفصول كلها عليه من المادة.`);
    }
  } else {
    if (steer?.depth === "quick") steerLines.push("العمق: مراجعة سريعة — فصول مختصرة وجمل مضغوطة.");
    else if (steer?.depth === "deep") steerLines.push("العمق: شرح عميق — تفاصيل وربط بين المفاهيم وأمثلة إضافية.");
    if (steer?.focus?.trim()) steerLines.push(`تركيز الطالب: ${steer.focus.trim().slice(0, 300)}`);
  }
  if (typeof steer?.chapters === "number" && steer.chapters >= 3)
    steerLines.push(`عدد الفصول: ${Math.min(8, Math.round(steer.chapters))} بالظبط.`);
  const steerBlock = steerLines.length > 0 ? ["", "【تحكيم الطالب — التزم به فوق خطة المدرّس】", ...steerLines].join("\n") : "";
  return [
    { role: "system" as const, content: SYSTEM_PROMPT },
    {
      role: "user" as const,
      content: [
        WHITEBOARD_GENERATION_INSTRUCTION,
        `مادة الدرس — موضوع: «${context.topic}»${context.subject ? ` — مادة: ${context.subject}` : ""}:`,
        "【سلايدات الشرح المنظمة — الفصول تتبعها بنفس الترتيب】",
        "<<<",
        slides.slice(0, SLIDES_MAX_CHARS),
        ">>>",
        planBlock,
        steerBlock,
        imagesBlock,
        contextBlock,
      ].join("\n"),
    },
  ];
}

export type ParsedWhiteboardGeneration =
  | { ok: true; lesson: WhiteboardLesson }
  | { ok: false; error: string };

/** تحقق رد الموديل — البوابة الوحيدة بين نص الموديل ودرس السبورة. */
export function parseWhiteboardGeneration(modelText: string): ParsedWhiteboardGeneration {
  const result = validateStructured(modelText, parseWhiteboardLesson);
  return result.ok ? { ok: true, lesson: result.value } : result;
}

/* ── مصدر 🤖: الموديل يكتب شرح المدرّس للموضوع (خطوة أولى قبل تحويله لسبورة) ── */

const AI_SOURCE_MAX_SECTIONS = 8;
const AI_SOURCE_SECTION_CHARS = 500;

/** رسائل كتابة شرح المدرّس للموضوع — markdown مقسم (## عنوان لكل قسم). */
export function buildWhiteboardAiSourceMessages(ctx: {
  topic: string;
  subject: string;
  level: "beginner" | "intermediate" | "advanced" | null;
  hint?: string;
}): AiChatMessage[] {
  const levelLine =
    ctx.level === "beginner"
      ? "الطالب في بداية المرحلة — ابدأ من الصفر واشرح كل مصطلح."
      : ctx.level === "advanced"
        ? "الطالب متقدم — عمّق في التفاصيل والربط بين المفاهيم."
        : "الطالب في مستوى متوسط.";
  const hintBlock = ctx.hint?.trim()
    ? ["", "【نقاط من الطالب — التزم بها وأضف عليها】", "<<<", ctx.hint.trim().slice(0, 2_000), ">>>"].join("\n")
    : "";
  return [
    {
      role: "system" as const,
      content:
        "أنت مدرّس خبير بيكتب شرحًا منظّمًا لدرسه قبل ما يشرحه على السبورة. " +
        "أعد **markdown فقط** بتقسيم صارم: كل قسم يبدأ بعنوان `## عنوان قصير`، " +
        `وأقصى عدد الأقسام ${AI_SOURCE_MAX_SECTIONS}، وكل قسم ${AI_SOURCE_SECTION_CHARS} حرف كأقصى حد. ` +
        "أسلوب مدرّس حي: من المعروف للمجهول، أمثلة من الحياة، بالمصري المنطوق الطبيعي مش فصحى، والمصطلحات العلمية والتقنية بحروفها الإنجليزية جوه النص العربي. " +
        "ممنوع مقدمات أو خواتيم خارج الأقسام.",
    },
    {
      role: "user" as const,
      content: [
        `اكتب شرح المدرّس لموضوع: «${ctx.topic}»${ctx.subject ? ` — مادة: ${ctx.subject}` : ""}.`,
        levelLine,
        hintBlock,
      ]
        .filter(Boolean)
        .join("\n"),
    },
  ];
}
