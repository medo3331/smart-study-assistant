/**
 * 🧩 التوليد المجزأ للسبورة — فصل فصل (2026-12-18)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * المعماارية القياسية في أدوات الدروس المرئية (Gamma/NotebookLM وأمثالها):
 * مفيش نداء واحد ضخم — التدرس بيتقسم **فصول** (سلايد = فصل)، وكل فصل بيتولّد
 * **بنداء صغير متتابع**، وبعدين بيتدمج محليًا.
 *
 * ليه ده بيحل مشكلة الـ 429:
 *   النداء الواحد كان بيطلب 4,000–7,500 توكن مرة واحدة مقابل سقف 8k/دقيقة
 *   ⇒ أي ضغط بسيط = 429 مضمون + JSON مقطوع. النداء المجزأ ≈ 2.5-4k توكن،
 *   والفشل في فصل ما يمسّش باقي الفصول (تدهور رشيق بدل خطأ صلب).
 *
 * إعادة استخدام التحقق: الموديل بيرجّع فصل واحد، وبنلفّه في
 * parseWhiteboardLesson كدرس بفصل واحد — نفس قواعد التطبيع بالظبط، صفر تكرار.
 */

import type { AiChatMessage } from "@/lib/ai/types";
import {
  parseWhiteboardLesson,
  MAX_CHAPTERS,
  MAX_SEGMENTS_PER_CHAPTER,
  MAX_DRAWS_PER_SEGMENT,
  type WhiteboardChapter,
} from "./types";
import type { WhiteboardImageCatalog, WhiteboardSteer } from "./generate";

/** سقوف النص لكل فصل — أصغر بكتير من التوليد الموحد. */
export const CHAPTER_MAX_TOKENS_STANDARD = 2_500;
export const CHAPTER_MAX_TOKENS_DEEP = 3_600;
/** مقتطف التفريغ الممرر لكل فصل — مش كله، الحاجة اللي تخص الفصل بس. */
export const CHAPTER_TRANSCRIPT_CHARS = 600;

const CHAPTER_SCHEMA_HINT = `{
  "title": "عنوان الفصل (زي ما اتقالك)",
  "source": "lecture أو files",
  "quiz": { "question": "...", "options": ["..", "..", ".."], "answer": 1, "explain": "سطر" },
  "segments": [
    { "narration": "جملة لجملتين تعليق مدرّس حي", "draws": [
      { "kind": "rect", "x": 100, "y": 80, "w": 220, "h": 90, "label": "نص", "cue": "عبارة من narration" },
      { "kind": "icon", "icon": "heart", "x": 380, "y": 200, "w": 150, "h": 150, "label": "القلب", "color": "red", "cue": "..." },
      { "kind": "arrow", "x1": 320, "y1": 170, "x2": 490, "y2": 150, "color": "red", "cue": "..." },
      { "kind": "text", "x": 500, "y": 320, "text": "نص", "cue": "..." }
    ] }
  ]
}`;

/**
 * تعليمات مختصرة لكل فصل — أهم القواعد بس (النسخة الكاملة طويلة ومش هنكررها
 * في كل نداء: كلفة توكنز × عدد الفصول).
 */
const CHAPTER_INSTRUCTION = `أنت مدرّس خبير بيشرح على سبورة بيضاء 1000×600 بكسل — ده **فصل واحد** من درس أكبر (هتولّد فحده بالظبط، من غير مقدمات عن باقي الدرس).

أعد **JSON فقط** بالمخطط ده بالظبط، من غير أي نص بره الـ JSON أو code fences:

${CHAPTER_SCHEMA_HINT}

قواعد إلزامية:
1. ${MAX_SEGMENTS_PER_CHAPTER} مقاطع كأقصى حد — كل مقطع narration من جملة لجملتين بلسان مدرّس حي («لاحظ إن…»، «تعالوا نتتبع…») — ممنوع تلخيص جاف أو نسخ نص المادة حرفيًا.
2. كل مقطع من 1 إلى ${MAX_DRAWS_PER_SEGMENT} عناصر رسم موزّعة على البورد من غير تراكم (مسافة 60 بكسل فأكثر)، والأبعاد معقولة (أصغر rect‏ 140×70).
3. **cue** لكل عنصر رسم: عبارة (كلمتين لخمس) موجودة **حرفيًا حرف بحرف** داخل narration نفس المقطع.
4. الأيقونات أولاً لأي عضو/جسم/عامل: kind: "icon" من المكتبة: heart, lungs, brain, stomach, kidney, cell, dna, bacteria, virus, molecule, atom, flask, book, calculator, globe, clock, money, chart, lightbulb, gear, plant, sun, water_drop — بدل مربع عام.
5. ألوان دلالية: red للخطر/الشرايين، blue للأوردة، green للنتايج، amber للتحذيرات.
6. التدفقات: diamond للقرار، frame لتجميع مرحلة، curve للسهم الراجع، arrow للعلاقات، ellipse للأجسام، text للعناوين والقيم.
7. الرسم شرح فعلي (خطوات/علاقات/مقارنات) — ممنوع زخرفة، وممنوع اختراع معلومات مش في المادة. الفصل بيبني على اللي قبله مش بيمسحه.
8. لو وصلك 【كتالوج صور الملف الأصلي】 واستخدمت kind: "image" فلازم page من أرقام الكتالوج. **ما تستخدمش image أبدًا لو مفيش كتالوج.**
9. المصطلحات العلمية بالإنجليزية جوه النص العربي.`;

export type WhiteboardChapterPlanItem = {
  title: string;
  text: string;
  source: "lecture" | "files";
};

export type WhiteboardChapterContext = {
  topic: string;
  subject: string;
  chapterIndex: number;
  chapterCount: number;
  plan: WhiteboardChapterPlanItem;
  /** مقتطف تفريغ يخص الفصل ده (اختياري — ≤600 حرف). */
  transcriptExcerpt?: string;
  /** عنوان الفصل اللي قبله — عشان التسلسل. */
  prevTitle?: string;
  teachingPlan?: string | null;
  imageCatalog?: WhiteboardImageCatalog | null;
  steer?: WhiteboardSteer | null;
  /** نطلب quiz في الفصل ده؟ (بنوزّعه على فصول بدل كلها). */
  wantQuiz: boolean;
  deep: boolean;
};

/** رسائل نداء فصل واحد — البرومبت كله ≈ 1.5-2.5k توكن بدل 4-7.5k. */
export function buildWhiteboardChapterMessages(ctx: WhiteboardChapterContext): AiChatMessage[] {
  const { plan } = ctx;
  const lines: string[] = [
    `الدرس: «${ctx.topic}»${ctx.subject ? ` — مادة: ${ctx.subject}` : ""}.`,
    `الفصل رقم ${ctx.chapterIndex + 1} من ${ctx.chapterCount}: **«${plan.title}»** (مصدره: ${plan.source === "lecture" ? "🎙️ محاضرة" : "📎 ملفات"}).`,
    ctx.prevTitle ? `الفصل اللي قبله: «${ctx.prevTitle}» — كمّل منه مش من الصفر.` : "ده أول فصل — ابدأ بجملة افتتاحية تجيب الانتباه.",
    "",
    "【مادة الفصل — مصدر الشرح الوحيد، ممنوع الخروج عنها】",
    "<<<",
    plan.text.slice(0, 700),
    ">>>",
  ];
  if (ctx.transcriptExcerpt?.trim()) {
    lines.push("", "【مقتطف تفريغ للمادة نفسها — سياق إضافي بس】", "<<<", ctx.transcriptExcerpt.slice(0, CHAPTER_TRANSCRIPT_CHARS), ">>>");
  }
  if (ctx.teachingPlan?.trim()) {
    lines.push("", "【أسلوب المادة — التزم به】", "<<<", ctx.teachingPlan.trim().slice(0, 500), ">>>");
  }
  if (ctx.imageCatalog && ctx.imageCatalog.pages.length > 0) {
    lines.push(
      "",
      "【كتالوج صور الملف الأصلي — استخدم page من الأرقام دي فقط】",
      `الملف: ${ctx.imageCatalog.pageCount} صفحة.`,
      ...ctx.imageCatalog.pages.slice(0, 8).map((p) => `- صفحة ${p.page} (${p.label}): ${p.hint}`),
    );
  }
  if (ctx.steer?.focus?.trim() && ctx.deep) {
    lines.push("", `【تركيز الطالب — اعمله جوه الفصل ده لو ليه علاقة بمادته】: ${ctx.steer.focus.trim().slice(0, 200)}`);
  }
  if (ctx.deep) {
    lines.push(
      "",
      "🎬 **نمط مفصّل**: narration أغنى (3-4 جمل لكل مقطع ضمن 500 حرف)، رسم أدق بتفاصيل أكثر، واشرح خطوة بخطوة ببطء.",
    );
  }
  if (ctx.wantQuiz) {
    lines.push("", "🧠 **ضيف quiz للفصل ده**: سؤال اختيار من متعدد (2-4 اختيارات) عن جوهر الفصل، answer = index الإجابة (0-based)، explain سطر واحد.");
  } else {
    lines.push("", "من غير quiz في الفصل ده — سيب الحقل كله أو فاضي.");
  }
  return [
    { role: "system" as const, content: CHAPTER_INSTRUCTION },
    { role: "user" as const, content: lines.join("\n") },
  ];
}

/**
 * تحقق مخرجات فصل واحد — بنعيد استخدام parseWhiteboardLesson كدرس بفصل واحد
 * (نفس قواعد التطبيع: حدود الرسم، cue، quiz التالف بينساه… إلخ).
 */
export function parseWhiteboardChapter(
  modelText: string,
  topic: string
): { ok: true; chapter: WhiteboardChapter } | { ok: false; error: string } {
  const match = modelText.match(/\{[\s\S]*\}/);
  if (!match) return { ok: false, error: "مفيش JSON في الرد" };
  let value: unknown;
  try {
    value = JSON.parse(match[0]);
  } catch (e) {
    return { ok: false, error: `JSON مش صالح: ${e instanceof Error ? e.message.slice(0, 80) : "parse error"}` };
  }
  try {
    const root = (value && typeof value === "object" && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
    // الفصل ممكن يجي لافًا أو جوه chapters — بنقبل الشكلين.
    const chapterValue = Array.isArray(root.chapters) && root.chapters.length > 0 ? root.chapters[0] : root;
    const lesson = parseWhiteboardLesson({ topic, lang: "ar", chapters: [chapterValue] });
    if (lesson.chapters.length === 0) return { ok: false, error: "الفصل طلع من غير مقاطع صالحة" };
    return { ok: true, chapter: lesson.chapters[0] };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message.slice(0, 160) : "تحقق الفصل فشل" };
  }
}

/**
 * مقتطف تفريغ يخص الفصل: بن_dوّر على كلمات العنوان في التفريغ وناخد اللي حواليها —
 * بدل ما نكرر التفريغ كله في كل نداء.
 */
export function transcriptExcerptForChapter(transcriptText: string, title: string): string {
  const t = transcriptText.trim();
  if (!t) return "";
  const words = title
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !/^(في|من|على|عن|الى|إلى|ال|مع|هذا|هذه|و)$/.test(w));
  for (const word of words) {
    const idx = t.indexOf(word);
    if (idx >= 0) {
      const start = Math.max(0, idx - 150);
      return t.slice(start, start + CHAPTER_TRANSCRIPT_CHARS);
    }
  }
  return "";
}

/** عدد الفصول المتوقع = عدد السلايدات (قاعدة 9: فصل لكل سلايد 1:1). */
export function planChaptersFromSlides(slides: WhiteboardChapterPlanItem[]): WhiteboardChapterPlanItem[] {
  return slides.slice(0, MAX_CHAPTERS);
}
