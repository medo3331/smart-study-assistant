/**
 * شكل الدرس المرئي (Whiteboard Lesson) — المصدر الواحد للـ Schema.
 *
 * الدرس = فصول → مقاطع (Segments)؛ كل مقطع فيه:
 *   • narration — سطر أو سطرين من التعليق الصوتي/النصي.
 *   • draws     — عناصر الرسم اللي بتظهر أثناء المقطع ده.
 *   • cue       — عبارة موجودة **حرفيًا** في الـ narration لكل عنصر،
 *                 وهي اللي بتحدد لحظة ظهور العنصر (التزامن الحقيقي).
 *
 * مساحة الإحداثيات ثابتة 1000×600 — الكومبوننت بيرسمها في SVG viewBox
 * فتتضغط تلقائيًا على أي مقاس شاشة (RTL بيتعامل معاه المولِّد والعارض).
 *
 * أي JSON جاي من الموديل = بيانات غير موثوقة — parseWhiteboardLesson
 * هو بوابة العبور الوحيدة (يتصل بـ validateStructured من lib/ai/structured).
 */

import {
  AiStructuredOutputError,
  expectArray,
  expectObject,
  expectString,
  optionalString,
} from "@/lib/ai/structured";
import { ICON_PRESETS, type IconName } from "./icons";

/** مقاس البورد المنطقي — كل الإحداثيات جواه. */
export const WHITEBOARD_W = 1000;
export const WHITEBOARD_H = 600;

/** حدود الأمان — بتحمي التكلفة وذاكرة العارض من مخرجات متضخمة. */
export const MAX_CHAPTERS = 8;
/** سقف فصول الدرس المحفوظ — أعلى من سقف التوليد الواحد (MAX_CHAPTERS)
 *  عشان الدرس المُولَّد على مراحل (staged) بعد دمج فصول مراحله يعدّي
 *  من parseWhiteboardLesson عند الحفظ والقراءة من غير ما يتفصص. */
export const MAX_LESSON_CHAPTERS = 48;
export const MAX_SEGMENTS_PER_CHAPTER = 8;
export const MAX_DRAWS_PER_SEGMENT = 12;
export const MAX_NARRATION_CHARS = 500;
export const MAX_LABEL_CHARS = 80;
export const MAX_TOPIC_CHARS = 200;

/* ───────────────────────── عناصر الرسم ───────────────────────── */

/** لوحة ألوان دلالية — شرايين أحمر، أوردة أزرق، نتايج أخضر، تحذيرات كهرماني. */
export const DRAW_COLORS = ["ink", "accent", "red", "blue", "green", "amber"] as const;
export type DrawColor = (typeof DRAW_COLORS)[number];

type DrawBase = {
  /** عبارة الظهور — لازم تكون موجودة حرفيًا في narration المقطع. */
  cue?: string;
  /** نص اختياري فوق/جوه الشكل. */
  label?: string;
  /** لون دلالي اختياري — يترك فارغ = ink (أو accent للأسهم). */
  color?: DrawColor;
};

export type RectDraw = DrawBase & { kind: "rect"; x: number; y: number; w: number; h: number };
export type EllipseDraw = DrawBase & { kind: "ellipse"; cx: number; cy: number; rx: number; ry: number };
export type TextDraw = DrawBase & { kind: "text"; x: number; y: number; text: string; size?: number };
export type ArrowDraw = DrawBase & { kind: "arrow"; x1: number; y1: number; x2: number; y2: number };
export type LineDraw = DrawBase & { kind: "line"; x1: number; y1: number; x2: number; y2: number };
/** معين القرار — للأسئلة والتفريعات في المسارات والخوارزميات. */
export type DiamondDraw = DrawBase & { kind: "diamond"; x: number; y: number; w: number; h: number };
/** إطار تجميع — يلملم مرحلة كاملة (داش). */
export type FrameDraw = DrawBase & { kind: "frame"; x: number; y: number; w: number; h: number };
/** سهم منحني — للدورات والرجوع (control point). */
export type CurveDraw = DrawBase & { kind: "curve"; x1: number; y1: number; cx: number; cy: number; x2: number; y2: number };
/** أيقونة معرفة مسبقًا (أعضاء/خلية/فيروس...) داخل مربع. */
export type IconDraw = DrawBase & { kind: "icon"; icon: IconName; x: number; y: number; w: number; h: number };
/**
 * 🖼️ صورة من ملف الطالب الأصلي — صفحة من PDF/PPTX بتترندر عبر
 * /api/files/[id]/pages/[page]/image (الملف معرّف على lesson.imageFileId).
 * الموديل بيختار الصفحة من كتالوج الصور اللي بيتبعث في البرومبت.
 */
/**
 * صورة على البورد — من صفحات ملف الطالب (page + lesson.imageFileId) أو
 * صورة AI متولدة (src = رابط تطبيق دائم /api/lesson/whiteboard/ai-image?path=…).
 */
export type ImageDraw = DrawBase & {
  kind: "image";
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** P5 — صورة AI: رابط تطبيق دائم (بيتوقّع من السيرفر عند كل تحميل). */
  src?: string;
};

export type DrawElement =
  | RectDraw
  | EllipseDraw
  | TextDraw
  | ArrowDraw
  | LineDraw
  | DiamondDraw
  | FrameDraw
  | CurveDraw
  | IconDraw
  | ImageDraw;

export const DRAW_KINDS = ["rect", "ellipse", "text", "arrow", "line", "diamond", "frame", "curve", "icon", "image"] as const;
export type DrawKind = (typeof DRAW_KINDS)[number];

/** أقصى عدد صور من الملف الأصلي في الدرس كله — حماية من صفحات عرض عشوائية. */
export const MAX_IMAGES_PER_LESSON = 4;

function isDrawKind(value: unknown): value is DrawKind {
  return typeof value === "string" && (DRAW_KINDS as readonly string[]).includes(value);
}

/** رقم داخل الحدود — أي قيمة غلط/ناقصة بترجع للحد الأقرب (تسامح مع الموديل). */
function boundedNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, Math.round(n * 10) / 10));
}

function clampChars(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) : text;
}

function parseDrawBase(raw: Record<string, unknown>): Pick<DrawBase, "cue" | "label" | "color"> {
  const cue = optionalString(raw, "cue", 120);
  const label = optionalString(raw, "label", MAX_LABEL_CHARS);
  const colorRaw = optionalString(raw, "color", 10);
  const color = colorRaw && (DRAW_COLORS as readonly string[]).includes(colorRaw) ? (colorRaw as DrawColor) : undefined;
  return { cue: cue || undefined, label: label || undefined, color };
}

function parseDraw(value: unknown): DrawElement | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (!isDrawKind(raw.kind)) return null;
  const base = parseDrawBase(raw);

  switch (raw.kind) {
    case "rect":
      return {
        kind: "rect",
        x: boundedNumber(raw.x, 0, WHITEBOARD_W, 100),
        y: boundedNumber(raw.y, 0, WHITEBOARD_H, 100),
        w: boundedNumber(raw.w, 20, WHITEBOARD_W, 200),
        h: boundedNumber(raw.h, 16, WHITEBOARD_H, 100),
        ...base,
      };
    case "ellipse":
      return {
        kind: "ellipse",
        cx: boundedNumber(raw.cx, 0, WHITEBOARD_W, 500),
        cy: boundedNumber(raw.cy, 0, WHITEBOARD_H, 300),
        rx: boundedNumber(raw.rx, 15, WHITEBOARD_W / 2, 120),
        ry: boundedNumber(raw.ry, 12, WHITEBOARD_H / 2, 70),
        ...base,
      };
    case "text":
      return {
        kind: "text",
        x: boundedNumber(raw.x, 0, WHITEBOARD_W, 500),
        y: boundedNumber(raw.y, 0, WHITEBOARD_H, 300),
        text: clampChars(expectString(raw.text, "text"), MAX_LABEL_CHARS),
        size: raw.size === undefined ? undefined : boundedNumber(raw.size, 12, 64, 24),
        ...base,
      };
    case "arrow":
    case "line":
      return {
        kind: raw.kind,
        x1: boundedNumber(raw.x1, 0, WHITEBOARD_W, 100),
        y1: boundedNumber(raw.y1, 0, WHITEBOARD_H, 100),
        x2: boundedNumber(raw.x2, 0, WHITEBOARD_W, 900),
        y2: boundedNumber(raw.y2, 0, WHITEBOARD_H, 500),
        ...base,
      };
    case "diamond":
    case "frame":
      return {
        kind: raw.kind,
        x: boundedNumber(raw.x, 0, WHITEBOARD_W, 100),
        y: boundedNumber(raw.y, 0, WHITEBOARD_H, 100),
        w: boundedNumber(raw.w, 40, WHITEBOARD_W, 200),
        h: boundedNumber(raw.h, 40, WHITEBOARD_H, 220),
        ...base,
      };
    case "curve":
      return {
        kind: "curve",
        x1: boundedNumber(raw.x1, 0, WHITEBOARD_W, 100),
        y1: boundedNumber(raw.y1, 0, WHITEBOARD_H, 100),
        cx: boundedNumber(raw.cx, 0, WHITEBOARD_W, 500),
        cy: boundedNumber(raw.cy, 0, WHITEBOARD_H, 300),
        x2: boundedNumber(raw.x2, 0, WHITEBOARD_W, 900),
        y2: boundedNumber(raw.y2, 0, WHITEBOARD_H, 500),
        ...base,
      };
    case "icon": {
      const icon = typeof raw.icon === "string" && (ICON_PRESETS as readonly string[]).includes(raw.icon)
        ? (raw.icon as IconName)
        : null;
      if (!icon) return null; // أيقونة غير معروفة — نتجاهل العنصر بدل رسمة بايظة
      return {
        kind: "icon",
        icon,
        x: boundedNumber(raw.x, 0, WHITEBOARD_W - 40, 100),
        y: boundedNumber(raw.y, 0, WHITEBOARD_H - 40, 100),
        w: boundedNumber(raw.w, 60, 400, 140),
        h: boundedNumber(raw.h, 60, 400, 140),
        ...base,
      };
    }
    case "image":
      // الصفحة بتتحقق ضد الكتالوج في الراوت (sanitize) — هنا حدود الشكل بس.
      return {
        kind: "image",
        page: boundedNumber(raw.page, 1, 500, 1),
        x: boundedNumber(raw.x, 0, WHITEBOARD_W - 120, 240),
        y: boundedNumber(raw.y, 0, WHITEBOARD_H - 120, 100),
        w: boundedNumber(raw.w, 120, 700, 320),
        h: boundedNumber(raw.h, 90, 560, 240),
        // P5 — src images لازم تكون من راوت التطبيق نفسه (ممنوع javascript:/external)
        src:
          typeof raw.src === "string" && raw.src.startsWith("/api/lesson/whiteboard/ai-image")
            ? raw.src.slice(0, 500)
            : undefined,
        ...base,
      };
  }
}

/* ───────────────────────── الدرس ───────────────────────── */

/** صوت فصل مُولَّد ومخزَّن في study-files — العارض بيقيس المدة من الملف نفسه. */
export type ChapterAudio = {
  /** مسار داخل الـ bucket — دايمًا بيبدأ بـ whiteboard/. */
  path: string;
  format: "mp3" | "wav";
  provider: string;
  generatedAt: string;
};

export type WhiteboardSegment = {
  /** التعليق — cues العناصر لازم تكون جواه حرفيًا. */
  narration: string;
  draws: DrawElement[];
};

/**
 * 🧠 سؤال تفاعلي بعد الفصل — بيتولّد في نفس نداء التوليد وبيتصحح محليًا
 * في المتصفح — صفر تكلفة على التشغيل.
 */
export type ChapterQuiz = {
  question: string;
  /** 2-4 اختيارات. */
  options: string[];
  /** index الإجابة الصحيحة في options. */
  answer: number;
  /** تعليل قصير يظهر بعد الإجابة. */
  explain?: string;
};

export type WhiteboardChapter = {
  title: string;
  segments: WhiteboardSegment[];
  audio?: ChapterAudio;
  /** مصدر الفصل — التوليد بيقسم الشرح نصين: من المحاضرة ومن ملفات الطالب. */
  source?: ChapterSource;
  /** 🧠 سؤال تفاعلي بعد الفصل (اختياري). */
  quiz?: ChapterQuiz;
};

export const CHAPTER_SOURCES = ["lecture", "files"] as const;
export type ChapterSource = (typeof CHAPTER_SOURCES)[number];

/**
 * ✍️ كتابة الطالب على السبورة (نوته) — خطوط حرة بقلم، بتترندر فوق كل شيء
 * وبتعيش في إحداثيات العالم الواسع (بتتحرك مع الكاميرا).
 */
export type WhiteboardAnnotation = {
  /** نقاط الخط [x,y][] — بإحداثيات العالم (بورد الفصل + offset). */
  pts: [number, number][];
  /** لون القلم — من لوحة الألوان الدلالية (افتراضي ink). */
  color?: DrawColor;
  /** عرض الخط بالبكسل — الهايلايتر بيستخدم عرض كبير (بيترسم بشفافية). */
  width?: number;
  /** ✍️ كتابة نصية — موجودة ⇒ النقطة الأولى هي موضع النص (مكان القلم). */
  text?: string;
};

export type WhiteboardLesson = {
  version: 1;
  topic: string;
  lang: "ar" | "en";
  chapters: WhiteboardChapter[];
  /** عنوان المحاضرة المربوطة — موجود لو الشرح من محاضرة مساحة العمل. */
  lectureTitle?: string;
  /**
   * 🖼️ معرّف ملف المادة الأصلي (جدول files) — موجود لو فيه صور صفحات
   * على البورد؛ العارض بيبنى روابط /api/files/[id]/pages/[page]/image عليه.
   */
  imageFileId?: string;
  /**
   * 🧩 التدهور الرشيق (التوليد المجزأ): true = بعض الفصول فشلت واتسابت —
   * الدرس المعروض سليم جزئيًا. العارض ممكن يعرض شارة «شرح جزئي».
   */
  partial?: boolean;
  /** عناوين الفصول اللي فشلت في التوليد المجزأ (≤ MAX_CHAPTERS). */
  missingChapters?: string[];
  /** ✍️ كتابة الطالب — بيتحفظ مع الدرس (PATCH). */
  annotations?: WhiteboardAnnotation[];
  /** 📝 ملاحظات الطالب — ملاحظاته الشخصية على العناصر (تُحفظ مع الدرس) */
  studentNotes?: StudentNote[];
  /** 🩺 علامات مدرّس ماجيك على كتابة الطالب — نتيجة آخر تصحيح (ذاكرة اللوحة). */
  tutorMarks?: TutorMark[];
  /** ✏️ رسوم توضيحية المدرّس ضافها على اللوحة أثناء التصحيح. */
  tutorOverlays?: TutorOverlay[];
  /** 📋 تقرير آخر جلسة تصحيح/امتحان (نص + نقاط قوة وضعف + درجة اختيارية). */
  tutorFeedback?: TutorFeedback;
};

/* ───────────── 🩺 علامات وتصحيحات مدرّس ماجيك على كتابة الطالب ───────────── */

/** سقوف الأمان — نفس فلسفة حدود الكتابة اليدوية. */
export const MAX_TUTOR_MARKS = 60;
export const MAX_TUTOR_OVERLAYS = 12;
export const MAX_TUTOR_NOTE_CHARS = 160;
export const MAX_TUTOR_COMMENTARY_CHARS = 900;
export const MAX_TUTOR_LIST_ITEMS = 5;
export const MAX_TUTOR_LIST_ITEM_CHARS = 140;

/** علامة المدرّس على عنصر من كتابة الطالب — index 0-based داخل annotations. */
export type TutorMark = {
  index: number;
  verdict: "correct" | "wrong" | "hint";
  note?: string;
};

/** رسم توضيحي المدرّس بيضيفه فوق اللوحة — نفس عالم إحداثيات البورد 1000×600. */


/** ملاحظة الطالب الشخصية على عنصر الكتابة — بتحفظ مع annotation */
export type StudentNote = {
  index: number; // رقم العنصر في annotations
  note: string; // نص الملاحظة
};

/** رسم توضيحي المدرّس بيضيفه فوق اللوحة — نفس عالم إحداثيات البورد 1000×600. */
export type TutorOverlay =
  | { kind: "arrow"; x1: number; y1: number; x2: number; y2: number; color?: DrawColor; label?: string }
  | { kind: "rect"; x: number; y: number; w: number; h: number; color?: DrawColor; label?: string }
  | { kind: "ellipse"; cx: number; cy: number; rx: number; ry: number; color?: DrawColor; label?: string }
  | { kind: "text"; x: number; y: number; text: string; color?: DrawColor };

/** تقرير جلسة التصحيح — يتحفظ مع الدرس عشان يفضل بعد إعادة الفتح. */
export type TutorFeedback = {
  commentary?: string;
  strengths?: string[];
  weakSpots?: string[];
  /** درجة تقديرية 0-100 — وضع الامتحان فقط. */
  score?: number;
};

/** حدود أمان الكتابة اليدوية. */
export const MAX_ANNOTATIONS = 200;
export const MAX_ANNOTATION_POINTS = 400;

export type ParsedWhiteboard =
  | { ok: true; lesson: WhiteboardLesson }
  | { ok: false; error: string };

/**
 * تحقق + تطبيع مخرجات الموديل. بيرمي AiStructuredOutputError على الشكل
 * المكسور أساسًا (مش object/مفيش فصول) — وبيتسامح في التفاصيل (عنصر رسم
 * غلط بينساه، حدود بتتضبط) عشان درس كامل ما يضيعش بسبب رسمة واحدة.
 */
export function parseWhiteboardLesson(value: unknown): WhiteboardLesson {
  const root = expectObject(value);
  const chaptersRaw = expectArray(root.chapters);
  const topic = clampChars(expectString(root.topic, "topic"), MAX_TOPIC_CHARS);
  const lang = root.lang === "en" ? "en" : "ar";

  const chapters: WhiteboardChapter[] = [];
  for (const chapterValue of chaptersRaw.slice(0, MAX_LESSON_CHAPTERS)) {
    const chapterObj = expectObject(chapterValue);
    const title = clampChars(expectString(chapterObj.title, "chapter.title"), MAX_LABEL_CHARS);
    const segmentsRaw = expectArray(chapterObj.segments);
    const segments: WhiteboardSegment[] = [];
    for (const segmentValue of segmentsRaw.slice(0, MAX_SEGMENTS_PER_CHAPTER)) {
      const segmentObj = expectObject(segmentValue);
      const narration = clampChars(expectString(segmentObj.narration, "segment.narration"), MAX_NARRATION_CHARS);
      const draws: DrawElement[] = [];
      if (segmentObj.draws !== undefined && segmentObj.draws !== null) {
        for (const drawValue of expectArray(segmentObj.draws).slice(0, MAX_DRAWS_PER_SEGMENT)) {
          const draw = parseDraw(drawValue);
          if (draw) draws.push(draw);
        }
      }
      segments.push({ narration, draws });
    }
    if (segments.length > 0) {
      const chapter: WhiteboardChapter = { title, segments };
      // مصدر الفصل (اختياري) — قيمة غلط ⇒ نتجاهلها (درس قديم بدون مصدر يشتغل عادي).
      if (
        typeof chapterObj.source === "string" &&
        (CHAPTER_SOURCES as readonly string[]).includes(chapterObj.source)
      ) {
        chapter.source = chapterObj.source as ChapterSource;
      }
      // صوت مخزَّن (اختياري) — شكل تالف ⇒ نتجاهله، الفصل يشتغل صامت.
      const audioRaw = chapterObj.audio;
      if (audioRaw && typeof audioRaw === "object" && !Array.isArray(audioRaw)) {
        const audio = audioRaw as Record<string, unknown>;
        const path = typeof audio.path === "string" ? audio.path : "";
        const format = audio.format === "wav" ? "wav" : audio.format === "mp3" ? "mp3" : null;
        if (path.startsWith("whiteboard/") && path.length <= 400 && format) {
          chapter.audio = {
            path,
            format,
            provider: clampChars(typeof audio.provider === "string" ? audio.provider : "unknown", 20),
            generatedAt: clampChars(typeof audio.generatedAt === "string" ? audio.generatedAt : "", 40),
          };
        }
      }
      // 🧠 سؤال الفصل (اختياري) — شكل تالف ⇒ نتجاهله، الفصل يشتغل من غير سؤال.
      const quizRaw = chapterObj.quiz;
      if (quizRaw && typeof quizRaw === "object" && !Array.isArray(quizRaw)) {
        const q = quizRaw as Record<string, unknown>;
        const question = typeof q.question === "string" ? q.question.trim().slice(0, 300) : "";
        const options = Array.isArray(q.options)
          ? q.options
              .filter((o): o is string => typeof o === "string" && o.trim().length > 0)
              .map((o) => o.trim().slice(0, 120))
              .slice(0, 4)
          : [];
        const answerRaw = typeof q.answer === "number" ? Math.round(q.answer) : -1;
        if (question && options.length >= 2 && answerRaw >= 0 && answerRaw < options.length) {
          const quiz: ChapterQuiz = { question, options, answer: answerRaw };
          const explain = typeof q.explain === "string" ? q.explain.trim().slice(0, 300) : "";
          if (explain) quiz.explain = explain;
          chapter.quiz = quiz;
        }
      }
      chapters.push(chapter);
    }
  }

  if (chapters.length === 0) {
    throw new AiStructuredOutputError("Whiteboard lesson has no usable chapters");
  }

  return {
    version: 1,
    topic,
    lang,
    chapters,
    lectureTitle: optionalString(root, "lectureTitle", 200),
    imageFileId: optionalString(root, "imageFileId", 64),
    // 🧩 التدهور الرشيق — محفوظة اختياريًا عشان تعيش بعد الحفظ والقراءة.
    ...(root.partial === true ? { partial: true } : {}),
    ...(Array.isArray(root.missingChapters)
      ? {
          missingChapters: root.missingChapters
            .filter((m): m is string => typeof m === "string" && m.trim().length > 0)
            .map((m) => m.trim().slice(0, MAX_LABEL_CHARS))
            .slice(0, MAX_CHAPTERS),
        }
      : {}),
    annotations: parseAnnotations(root.annotations),
    tutorMarks: parseTutorMarks(root.tutorMarks),
    tutorOverlays: parseTutorOverlays(root.tutorOverlays),
    tutorFeedback: parseTutorFeedback(root.tutorFeedback),
  };
}

/** ✍️ تحقق الكتابة اليدوية — متسامح: الشكل التالف بينساه، الباقي يفضل. */
function parseAnnotations(raw: unknown): WhiteboardAnnotation[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: WhiteboardAnnotation[] = [];
  for (const item of raw.slice(0, MAX_ANNOTATIONS)) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const a = item as Record<string, unknown>;
    if (!Array.isArray(a.pts) || a.pts.length < 2) continue;
    const pts: [number, number][] = [];
    for (const p of a.pts.slice(0, MAX_ANNOTATION_POINTS)) {
      if (!Array.isArray(p) || p.length < 2) continue;
      const x = typeof p[0] === "number" && Number.isFinite(p[0]) ? p[0] : null;
      const y = typeof p[1] === "number" && Number.isFinite(p[1]) ? p[1] : null;
      if (x === null || y === null) continue;
      pts.push([Math.max(0, Math.min(9_999, Math.round(x))), Math.max(0, Math.min(9_999, Math.round(y)))]);
    }
    if (pts.length < 2) continue;
    const colorRaw = typeof a.color === "string" ? a.color : "";
    const color = (DRAW_COLORS as readonly string[]).includes(colorRaw) ? (colorRaw as DrawColor) : undefined;
    // أدوات مميزة اختيارية — قيم غلط ⇒ نتجاهلها (توافق رجعي مع الخطوط القديمة).
    const widthRaw = typeof a.width === "number" && Number.isFinite(a.width) ? a.width : 0;
    const width = widthRaw >= 2 && widthRaw <= 40 ? Math.round(widthRaw) : undefined;
    const text = typeof a.text === "string" && a.text.trim() ? a.text.trim().slice(0, 120) : undefined;
    const annotation: WhiteboardAnnotation = { pts };
    if (color) annotation.color = color;
    if (width) annotation.width = width;
    if (text) annotation.text = text;
    out.push(annotation);
  }
  return out.length > 0 ? out : undefined;
}

/* ── 🩺 تحقق علامات ورسوم المدرّس — متسامح بنفس النمط: التالف بينساه ── */

function parseTutorColor(raw: unknown): DrawColor | undefined {
  const s = typeof raw === "string" ? raw : "";
  return (DRAW_COLORS as readonly string[]).includes(s) ? (s as DrawColor) : undefined;
}

function clampCoord(raw: unknown, max: number): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  return Math.max(0, Math.min(max, Math.round(raw)));
}

function parseTutorLabel(raw: unknown, max = MAX_LABEL_CHARS): string | undefined {
  const s = typeof raw === "string" ? raw.trim() : "";
  return s ? s.slice(0, max) : undefined;
}

function parseTutorMarks(raw: unknown): TutorMark[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: TutorMark[] = [];
  for (const item of raw.slice(0, MAX_TUTOR_MARKS)) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const m = item as Record<string, unknown>;
    const indexRaw = typeof m.index === "number" && Number.isFinite(m.index) ? Math.floor(m.index) : -1;
    if (indexRaw < 0 || indexRaw >= MAX_ANNOTATIONS) continue;
    const verdict = m.verdict === "correct" || m.verdict === "wrong" || m.verdict === "hint" ? m.verdict : null;
    if (!verdict) continue;
    const mark: TutorMark = { index: indexRaw, verdict };
    const note = parseTutorLabel(m.note, MAX_TUTOR_NOTE_CHARS);
    if (note) mark.note = note;
    out.push(mark);
  }
  return out.length > 0 ? out : undefined;
}

function parseTutorOverlays(raw: unknown): TutorOverlay[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: TutorOverlay[] = [];
  for (const item of raw.slice(0, MAX_TUTOR_OVERLAYS)) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    const color = parseTutorColor(o.color);
    const kind = o.kind;
    if (kind === "text") {
      const x = clampCoord(o.x, WHITEBOARD_W);
      const y = clampCoord(o.y, WHITEBOARD_H);
      const text = parseTutorLabel(o.text, MAX_LABEL_CHARS);
      if (x === null || y === null || !text) continue;
      const overlay: TutorOverlay = { kind: "text", x, y, text };
      if (color) overlay.color = color;
      out.push(overlay);
      continue;
    }
    if (kind === "arrow") {
      const x1 = clampCoord(o.x1, WHITEBOARD_W);
      const y1 = clampCoord(o.y1, WHITEBOARD_H);
      const x2 = clampCoord(o.x2, WHITEBOARD_W);
      const y2 = clampCoord(o.y2, WHITEBOARD_H);
      if (x1 === null || y1 === null || x2 === null || y2 === null) continue;
      const overlay: TutorOverlay = { kind: "arrow", x1, y1, x2, y2 };
      const label = parseTutorLabel(o.label);
      if (color) overlay.color = color;
      if (label) overlay.label = label;
      out.push(overlay);
      continue;
    }
    if (kind === "rect") {
      const x = clampCoord(o.x, WHITEBOARD_W);
      const y = clampCoord(o.y, WHITEBOARD_H);
      const w = clampCoord(o.w, WHITEBOARD_W);
      const h = clampCoord(o.h, WHITEBOARD_H);
      if (x === null || y === null || w === null || h === null || w < 4 || h < 4) continue;
      const overlay: TutorOverlay = { kind: "rect", x, y, w, h };
      const label = parseTutorLabel(o.label);
      if (color) overlay.color = color;
      if (label) overlay.label = label;
      out.push(overlay);
      continue;
    }
    if (kind === "ellipse") {
      const cx = clampCoord(o.cx, WHITEBOARD_W);
      const cy = clampCoord(o.cy, WHITEBOARD_H);
      const rx = clampCoord(o.rx, WHITEBOARD_W / 2);
      const ry = clampCoord(o.ry, WHITEBOARD_H / 2);
      if (cx === null || cy === null || rx === null || ry === null || rx < 4 || ry < 4) continue;
      const overlay: TutorOverlay = { kind: "ellipse", cx, cy, rx, ry };
      const label = parseTutorLabel(o.label);
      if (color) overlay.color = color;
      if (label) overlay.label = label;
      out.push(overlay);
    }
  }
  return out.length > 0 ? out : undefined;
}

function parseTutorFeedback(raw: unknown): TutorFeedback | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const f = raw as Record<string, unknown>;
  const out: TutorFeedback = {};
  const commentary = typeof f.commentary === "string" ? f.commentary.trim().slice(0, MAX_TUTOR_COMMENTARY_CHARS) : "";
  if (commentary) out.commentary = commentary;
  const list = (v: unknown): string[] | undefined => {
    if (!Array.isArray(v)) return undefined;
    const items = v
      .slice(0, MAX_TUTOR_LIST_ITEMS)
      .map((i) => (typeof i === "string" ? i.trim().slice(0, MAX_TUTOR_LIST_ITEM_CHARS) : ""))
      .filter(Boolean);
    return items.length > 0 ? items : undefined;
  };
  const strengths = list(f.strengths);
  const weakSpots = list(f.weakSpots);
  if (strengths) out.strengths = strengths;
  if (weakSpots) out.weakSpots = weakSpots;
  const score = typeof f.score === "number" && Number.isFinite(f.score) ? Math.round(f.score) : null;
  if (score !== null && score >= 0 && score <= 100) out.score = score;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** فحص خفيف قبل الاستقبال من الكلاينت (الشكل المخزَّن أو المولَّد). */
export function readWhiteboardLesson(raw: unknown): WhiteboardLesson | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  try {
    return parseWhiteboardLesson(raw);
  } catch {
    return null;
  }
}

/** ✍️ تحقق كتابة الطالب القادمة من الكلاينت (للراوتات) — null لو مفيش كتابة صالحة. */
export function readWhiteboardAnnotations(raw: unknown): WhiteboardAnnotation[] | null {
  if (!Array.isArray(raw)) return null;
  return parseAnnotations(raw) ?? null;
}
