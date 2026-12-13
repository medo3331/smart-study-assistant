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
import { ICON_PRESETS } from "./icons";
import {
  parseWhiteboardLesson,
  MAX_CHAPTERS,
  MAX_DRAWS_PER_SEGMENT,
  MAX_SEGMENTS_PER_CHAPTER,
  type WhiteboardLesson,
} from "./types";

const SCHEMA_HINT = `{
  "topic": "عنوان الدرس",
  "lang": "ar",
  "chapters": [
    {
      "title": "عنوان الفصل",
      "source": "lecture أو files",
      "segments": [
        {
          "narration": "جملة أو جملتين من التعليق الصوتي (عربي واضح)",
          "draws": [
            { "kind": "rect", "x": 100, "y": 80, "w": 220, "h": 90, "label": "نص", "cue": "عبارة من الـ narration" },
            { "kind": "ellipse", "cx": 600, "cy": 150, "rx": 110, "ry": 65, "label": "نص", "cue": "..." },
            { "kind": "icon", "icon": "heart", "x": 380, "y": 200, "w": 150, "h": 150, "label": "القلب", "color": "red", "cue": "..." },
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

const SYSTEM_PROMPT =
  "أنت مُعلّم خبير بيشرح على سبورة بيضاء بالرسم اليدوي. " +
  "المصطلحات التقنية والعلمية تُكتب بالإنجليزية داخل النصوص العربية. " +
  "أعد **JSON فقط** بدون أي نص خارج الـ JSON أو code fences.";

export const WHITEBOARD_GENERATION_INSTRUCTION = `حوّل مادة الدرس الآتية إلى درس شرح مرئي على سبورة (whiteboard lesson) بصيغة JSON بالمخطط الآتي بالظبط:

${SCHEMA_HINT}

قواعد إلزامية:
1. ${MAX_CHAPTERS} فصول كأقصى حد — كل فصل يغطي فكرة واحدة أساسية بترتيب منطقي (من التعريف للتطبيق).
2. كل فصل ${MAX_SEGMENTS_PER_CHAPTER} مقاطع كأقصى حد، وكل مقطع narration من جملة لجملتين (عربي فصيح مبسّط مناسب لطالب).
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
14. **أشكال المادة الأصلية**: لو المادة بتذكر شكل أو رسم أو مخطط أو جدول (زي «شكل ٣» أو Figure أو رسم توضيحي أو جدول مقارنة) ⇒ لازم تعيد رسمه على البورد كشرح كامل: الأجزاء الرئيسية كأشكال معنونة (rect/ellipse/icon)، والعلاقات بينها بأسهم، والقيم المهمة كنصوص — مع ذكره في narration. متتخطاش أي شكل مذكور في المادة.`;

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
};

/** سقوف النص — داخل حد TPM للمزوّدات المجانية (Groq مجاني = 8k tokens/دقيقة). */
const SLIDES_MAX_CHARS = 6_000;
const CONTEXT_MAX_CHARS = 2_000;

export function buildWhiteboardMessages(context: WhiteboardSourceContext) {
  const slides = context.slidesText.trim() || "غير متوفرة — رتّب فصول منطقية من السياق.";
  const contextBlock = context.contextText.trim()
    ? ["", "【تفريغ المحاضرة — للسياق والتفاصيل الإضافية】", "<<<", context.contextText.slice(0, CONTEXT_MAX_CHARS), ">>>"].join("\n")
    : "";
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
