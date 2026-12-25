/**
 * lib/lesson/whiteboard/feedback.ts — محرك فهم وتصحيح كتابة الطالب (P3+P4).
 *
 * الطالب بيحل على السبورة بالقلم، والمحرك ده بيحوّل خطوطه لنص مضغوط
 * الموديل يقدر يقراه، ويبني برومبت «مدرّس ماجيك المُصحِّح» في 3 أوضاع:
 *   • understand — «افهم كتابتي»: يقرا اللي الطالب كتبه ويشرحه.
 *   • check      — «صحّح حلي»: تقييم عنصر عنصر على حل معلوم المطلوب.
 *   • exam_check — «سلّم الحل»: تقييم امتحاني + نقاط قوة/ضعف + درجة.
 *
 * الملف **نقّي** (pure) — مافيش fetch ولا process.env — والتحقق كله
 * بوابته parseFeedbackResponse (validateStructured) عشان رد الموديل
 * دايمًا بيانات غير موثوقة.
 */

import { validateStructured, expectObject, expectArray, expectString } from "@/lib/ai/structured";
import type { AiChatMessage } from "@/lib/ai/types";
import {
  MAX_ANNOTATIONS,
  MAX_TUTOR_COMMENTARY_CHARS,
  MAX_TUTOR_LIST_ITEM_CHARS,
  MAX_TUTOR_LIST_ITEMS,
  MAX_TUTOR_MARKS,
  MAX_TUTOR_NOTE_CHARS,
  MAX_TUTOR_OVERLAYS,
  type TutorFeedback,
  type TutorMark,
  type TutorOverlay,
  type WhiteboardAnnotation,
} from "./types";
import { WHITEBOARD_TUTOR_PERSONA } from "./tutor-persona";

/** أوضاع التصحيح الثلاثة. */
export type FeedbackMode = "understand" | "check" | "exam_check";

/** سقوف الإرسال — كل خط بيتعرض لـ16 نقطة كفاية لفهم الشكل. */
const MAX_SENT_ANNOTATIONS = 120;
const MAX_SENT_POINTS = 16;

export type TutorFeedbackResult = {
  commentary: string;
  marks: TutorMark[];
  overlays: TutorOverlay[];
  feedback: TutorFeedback;
};

/* ═════════════════ 1) تسلسل كتابة الطالب لنص الموديل ═════════════════ */

function downsample(pts: [number, number][], max: number): [number, number][] {
  if (pts.length <= max) return pts;
  const step = (pts.length - 1) / (max - 1);
  const out: [number, number][] = [];
  for (let i = 0; i < max; i += 1) out.push(pts[Math.round(i * step)]);
  return out;
}

/**
 * كتابة الطالب → نص مرقّم الموديل يقراه.
 * كل عنصر برقمه (نفس الـ index اللي هيترجع في marks) — النصوص زي ما هي،
 * والخطوط بـ نقاط معاينة مختصرة. السقف 120 عنصر بيفضل البرومبت داخل الميزانية.
 */
export function serializeAnnotationsForTutor(annotations: WhiteboardAnnotation[]): string {
  const lines: string[] = [];
  const items = annotations.slice(0, MAX_SENT_ANNOTATIONS);
  for (let i = 0; i < items.length; i += 1) {
    const a = items[i];
    if (a.text) {
      const [x, y] = a.pts[0];
      lines.push(`${i}. نص مكتوب: «${a.text}» عند (${x},${y})`);
      continue;
    }
    const pts = downsample(a.pts, MAX_SENT_POINTS)
      .map(([x, y]) => `(${x},${y})`)
      .join("→");
    const color = a.color && a.color !== "ink" ? ` لون ${a.color}` : "";
    const isHighlight = (a.width ?? 0) > 6;
    lines.push(`${i}. ${isHighlight ? "تظليل هايلايتر" : "خط"}: ${pts}${color}`);
  }
  if (annotations.length > MAX_SENT_ANNOTATIONS) {
    lines.push(`(وفيه ${annotations.length - MAX_SENT_ANNOTATIONS} عنصر إضافي اتجاهل)`);
  }
  return lines.join("\n");
}

/* ═════════════════ 2) بناء رسائل الموديل ═════════════════ */

/** مخطط JSON اللي الموديل بيرجّع عليه — مشترك بين المسار النصي ومسار الرؤية (P1). */
export const FEEDBACK_SCHEMA_HINT = `{
  "commentary": "الشرح/التصحيح للطالب — عربي مبسّط من 2 لـ6 جمل",
  "marks": [{ "index": 0, "verdict": "correct|wrong|hint", "note": "ملاحظة قصيرة عن العنصر ده" }],
  "overlays": [
    { "kind": "arrow", "x1": 100, "y1": 200, "x2": 300, "y2": 200, "color": "red", "label": "هنا الغلطة" },
    { "kind": "ellipse", "cx": 500, "cy": 300, "rx": 90, "ry": 50, "color": "green", "label": "صح" },
    { "kind": "rect", "x": 400, "y": 100, "w": 180, "h": 70, "color": "amber", "label": "الخطوة الناقصة" },
    { "kind": "text", "x": 600, "y": 420, "text": "x = 5", "color": "green" }
  ],
  "strengths": ["نقطة قوة"],
  "weakSpots": ["نقطة ضعف"],
  "score": 70
}`;

/** قاعدة الخرج المشترك — JSON فقط في كل أوضاع التصحيح (نصي ورؤية). */
export const JSON_ONLY_RULE =
  "\n\nقاعدة خرج صارمة: أعد **JSON فقط** بدون أي نص خارج الـ JSON أو code fences.";

const MODE_INSTRUCTIONS: Record<FeedbackMode, string> = {
  understand: `المطلوب: اقرا كتابة الطالب على السبورة واشرحه إيه اللي كتبه بالظبط.
- interpretation في commentary: الحل/الملاحظات اللي الطالب كتبها بترتيبها، بالعربي الواضح.
- marks: حط علامة hint لكل عنصر مهم في كتابته مع ملاحظة بتوضح معناه.
- لو الكتابة مش واضحة، قول ده بصدق واقترح عليه يكتب أوضح.
- مفيش score ولا strengths ولا weakSpots في الوضع ده.`,
  check: `المطلوب: صحّح حل الطالب على السبورة صحّح مدرّس خبير.
- قيّم كل عنصر مهم في كتابته: correct (صح)، wrong (غلط)، hint (ناقص أو محتاج انتباه) — مع ملاحظة قصيرة لكل واحد.
- استخدم overlays عشان تحدد على اللوحة: دايرة حوالين الغلطة (ellipse color: red)، سهم للخطوة الناقصة (arrow color: amber)، صح خضرا على الصحيح (text «✓» color: green).
- strengths وweakSpots: نقطة أو اتنين لكل واحدة — من حلّه فعليًا مش عموميات.
- لو الحل كله صح، قول له بوضوح وامدحه من غير مبالغة. ممنوع تخترع معلومة.`,
  exam_check: `المطلوب: الطالب في وضع امتحان — كتب حله على السبورة من غير ما يشوف المذكور. قيّم الحل تقييم امتحاني عادل.
- صحّح عنصر عنصر بنفس قواعد التصحيح (marks + overlays تحدد على اللوحة).
- strengths وweakSpots: من حلّه الفعلي — weakSpots هي نقاط ضعفه المحددة اللي لازم يراجعها.
- score: درجة من 100 تعكس اكتمال وصحة الحل — عادل مش متساهل.
- في الآخر وقّف عليه بخطوة عملية واحدة يحسّن بيها (commentary).`,
};

export type FeedbackPromptArgs = {
  mode: FeedbackMode;
  topic: string;
  subject?: string;
  /** سؤال أو المطلوب اللي الطالب بيحله — اختياري. */
  question?: string;
  /** عناوين فصول الدرس — سياق إيه اللي اتشرح على السبورة. */
  chapterTitles?: string[];
  annotations: WhiteboardAnnotation[];
  /**
   * 🧠 نقاط الضعف من الجلسات السابقة (ذاكرة الطالب) — التدريس التكيفي:
   * المدرّس بيربط التصحيح الجديد بعيوبه المتكررة ويبسّط فيها أكتر.
   */
  previousWeakSpots?: string[];
};

/** سقف نقاط الضعف المتاحة — عشان ميزانية البرومبت. */
const MAX_PREVIOUS_WEAK_SPOTS = 5;

export function buildFeedbackMessages(args: FeedbackPromptArgs): AiChatMessage[] {
  const subject = args.subject?.trim() ? `${args.subject.trim()} — ` : "";
  const outline = args.chapterTitles?.length
    ? `\n\nفصول الدرس اللي اتشرح قبل كده على السبورة:\n${args.chapterTitles.slice(0, 12).map((t, i) => `${i + 1}. ${t}`).join("\n")}`
    : "";
  /* 🧠 التدريس التكيفي — نقاط الضعف المتكررة بتحقن كذاكرة مدرّس. */
  const weakSpots = (args.previousWeakSpots ?? []).filter(Boolean).slice(0, MAX_PREVIOUS_WEAK_SPOTS);
  const adaptive = weakSpots.length
    ? `\n\n🧠 ذاكرة الطالب — نقاط ضعف اتسجلت من تصحيحات سابقة لنفس الطالب:\n${weakSpots.map((w) => `- ${w}`).join("\n")}\nالتزم بيها: ركّز عليها لو الحل الجديد لمسها، بسّط فيها أكتر من العادة، ولو اتحسّنت قول له بوضوح إنه تحسّن فيها.`
    : "";
  const question = args.question?.trim()
    ? `\n\nالمطلوب من الطالب (سؤاله أو المسألة): «${args.question.trim().slice(0, 400)}»`
    : "";
  const ink = serializeAnnotationsForTutor(args.annotations);

  const userText = `الدرس: ${subject}${args.topic}${outline}${question}${adaptive}

كتابة الطالب على السبورة (كل عنصر برقمه — استخدم الرقم في marks.index):
${ink}

${MODE_INSTRUCTIONS[args.mode]}

أعد JSON بالمخطط ده بالظبط (البورد 1000×600، والـ overlays جواه):
${FEEDBACK_SCHEMA_HINT}`;

  return [
    { role: "system", content: WHITEBOARD_TUTOR_PERSONA + JSON_ONLY_RULE },
    { role: "user", content: userText },
  ];
}

/* ═════════════════ 3) بوابة تحقق الرد ═════════════════ */

function parseScore(raw: unknown): number | undefined {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return undefined;
  const n = Math.round(raw);
  return n >= 0 && n <= 100 ? n : undefined;
}

function parseStringList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const items = raw
    .slice(0, MAX_TUTOR_LIST_ITEMS)
    .map((i) => (typeof i === "string" ? i.trim().slice(0, MAX_TUTOR_LIST_ITEM_CHARS) : ""))
    .filter(Boolean);
  return items.length > 0 ? items : undefined;
}

/**
 * تحقق رد الموديل — يرمي AiStructuredOutputError على الشكل المكسور أساسًا،
 * وبيتسامح في التفاصيل (mark غلط بينساه، overlay تالف يتخطاه).
 */
export function parseFeedbackResponse(text: string): TutorFeedbackResult {
  const result = validateStructured(text, (value): TutorFeedbackResult => {
    const root = expectObject(value);
    const commentary = expectString(root.commentary, "commentary").trim().slice(0, MAX_TUTOR_COMMENTARY_CHARS);
    if (!commentary) throw new Error("commentary فاضي");

    const marks: TutorMark[] = [];
    if (root.marks !== undefined) {
      for (const item of expectArray(root.marks).slice(0, MAX_TUTOR_MARKS)) {
        if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
        const m = item as Record<string, unknown>;
        const index = typeof m.index === "number" && Number.isFinite(m.index) ? Math.floor(m.index) : -1;
        if (index < 0 || index >= MAX_ANNOTATIONS) continue;
        if (m.verdict !== "correct" && m.verdict !== "wrong" && m.verdict !== "hint") continue;
        const note = typeof m.note === "string" ? m.note.trim().slice(0, MAX_TUTOR_NOTE_CHARS) : "";
        marks.push(note ? { index, verdict: m.verdict, note } : { index, verdict: m.verdict });
      }
    }

    const overlays: TutorOverlay[] = [];
    if (root.overlays !== undefined) {
      for (const item of expectArray(root.overlays).slice(0, MAX_TUTOR_OVERLAYS)) {
        if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
        const o = item as Record<string, unknown>;
        const color = typeof o.color === "string" ? (o.color as TutorOverlay["color"]) : undefined;
        const label = typeof o.label === "string" ? o.label.trim().slice(0, 80) : "";
        const num = (v: unknown): number | null =>
          typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(2_000, Math.round(v))) : null;
        const clamp = (v: unknown, max: number): number | null => {
          const n = num(v);
          return n === null ? null : Math.min(max, n);
        };
        if (o.kind === "text") {
          const x = clamp(o.x, 1_000);
          const y = clamp(o.y, 600);
          const text = typeof o.text === "string" ? o.text.trim().slice(0, 80) : "";
          if (x === null || y === null || !text) continue;
          const overlay: TutorOverlay = { kind: "text", x, y, text };
          if (color) overlay.color = color;
          overlays.push(overlay);
          continue;
        }
        if (o.kind === "arrow") {
          const x1 = clamp(o.x1, 1_000);
          const y1 = clamp(o.y1, 600);
          const x2 = clamp(o.x2, 1_000);
          const y2 = clamp(o.y2, 600);
          if (x1 === null || y1 === null || x2 === null || y2 === null) continue;
          const overlay: TutorOverlay = { kind: "arrow", x1, y1, x2, y2 };
          if (color) overlay.color = color;
          if (label) overlay.label = label;
          overlays.push(overlay);
          continue;
        }
        if (o.kind === "rect") {
          const x = clamp(o.x, 1_000);
          const y = clamp(o.y, 600);
          const w = clamp(o.w, 1_000);
          const h = clamp(o.h, 600);
          if (x === null || y === null || w === null || h === null || w < 4 || h < 4) continue;
          const overlay: TutorOverlay = { kind: "rect", x, y, w, h };
          if (color) overlay.color = color;
          if (label) overlay.label = label;
          overlays.push(overlay);
          continue;
        }
        if (o.kind === "ellipse") {
          const cx = clamp(o.cx, 1_000);
          const cy = clamp(o.cy, 600);
          const rx = clamp(o.rx, 500);
          const ry = clamp(o.ry, 300);
          if (cx === null || cy === null || rx === null || ry === null || rx < 4 || ry < 4) continue;
          const overlay: TutorOverlay = { kind: "ellipse", cx, cy, rx, ry };
          if (color) overlay.color = color;
          if (label) overlay.label = label;
          overlays.push(overlay);
        }
      }
    }

    const feedback: TutorFeedback = {};
    const strengths = parseStringList(root.strengths);
    const weakSpots = parseStringList(root.weakSpots);
    if (strengths) feedback.strengths = strengths;
    if (weakSpots) feedback.weakSpots = weakSpots;
    const score = parseScore(root.score);
    if (score !== undefined) feedback.score = score;
    feedback.commentary = commentary;

    return { commentary, marks, overlays, feedback };
  });
  if (!result.ok) throw new Error(result.error);
  return result.value;
}
