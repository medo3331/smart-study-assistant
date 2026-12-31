/**
 * توقيت السبورة (Timeline) — دوال خالصة في الزمن، بدون أي حالة أو DOM.
 *
 * الفكرة الأساسية (منقولة من نموذج Chalk بعد إعادة تصميمه لنا):
 *   السبورة **دالة في الزمن** — stateAt(t) بيرجّع نفس الحالة البصرية
 *   بالظبط لأي t، فـ Play/Pause/Seek/Restart كله بيبقى مجرد تغيير t.
 *   مفيش أنيميشن بيتبني فوق بعض — الحالة بتتحسب من الصفر كل مرة.
 *
 * مصدر التوقيت:
 *   • مع صوت حقيقي (مرحلة 3): مدة كل فصل = مدة ملف الصوت الفعلي،
 *     والمقاطع بتوزَّع بالنسبة الحرفية لأطوال narrations.
 *   • من غير صوت: مدة تقديرية من طول النص (سرعة قراءة عربية).
 *
 * لحظة ظهور كل عنصر: موضع cue حرفيًا جوه narration — العنصر اللي الـ
 * narration بيتكلم عنه "دلوقتي" هو اللي بيرسم دلوقتي.
 */

import {
  WHITEBOARD_H,
  WHITEBOARD_W,
  type DrawElement,
  type WhiteboardChapter,
  type WhiteboardLesson,
} from "./types";
import { clampDrawToBoard } from "./edit";

/** سرعة القراءة التقديرية (حرف/ثانية) للعربي المنطوق — أساس تقدير المدة. */
const CHARS_PER_SECOND = 14;
const MIN_SEGMENT_SECONDS = 3;
const MAX_SEGMENT_SECONDS = 16;
/** سكتة قصيرة بين الفصول (ثواني). */
const CHAPTER_GAP_SECONDS = 0.8;
/** مدة أنيميشن رسم العنصر نفسه (ثواني) — العارض بيستخدمها. */
export const DRAW_ANIMATION_SECONDS = 0.9;

export type TimedDraw = {
  draw: DrawElement;
  /** لحظة بداية ظهور العنصر (ثواني من بداية الدرس). */
  start: number;
  /** نهاية أنيميشن رسم العنصر. */
  drawnAt: number;
  /**
   * 🎥 إزاحة منطقة الفصل في «العالم الواسع» — كل فصل بورده 1000×600،
   * والكاميرا بتتحرك بين المناطق دي ورا القلم. العارض بيترجم بيها.
   */
  offsetX: number;
};

export type TimedSegment = {
  narration: string;
  start: number;
  end: number;
  draws: TimedDraw[];
};

export type TimedChapter = {
  title: string;
  start: number;
  end: number;
  segments: TimedSegment[];
  /** مصدر الفصل — شارة عرض فقط (🎙️ محاضرة / 📎 ملفات). */
  source?: WhiteboardChapter["source"];
};

export type WhiteboardTimeline = {
  topic: string;
  lang: "ar" | "en";
  total: number;
  chapters: TimedChapter[];
};

/** مدة مقطع تقديرية من طول النص (من غير صوت فعلي). */
export function estimateSegmentSeconds(narration: string): number {
  const seconds = narration.length / CHARS_PER_SECOND;
  return Math.min(MAX_SEGMENT_SECONDS, Math.max(MIN_SEGMENT_SECONDS, seconds));
}

/**
 * تطبيع النص لمطابقة الـ cues — الموديل بيغير أحيانًا همزات/تشكيل،
 * فالحرف الحرفي بيخسر التزامن. التطبيع بيوحّد أشكال الألف وال ياء
 * ويشيل التشكيل والتطويل **على الطرفين معًا** فالمطابقة تفضل عادلة.
 */
export function normalizeForCue(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "") // تشكيل + تطويل
    .replace(/[أإآٱ]/g, "ا")
    .replace(/[ىی]/g, "ي") // ياء عربية/فارسية
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * نصيب العنصر من مدة المقطع: موضع الـ cue داخل الـ narration (نسبة حرفية)
 * × مدة المقطع. من غير cue ⇒ توزيع متساوٍ على باقي العناصر.
 */
function drawStartsInSegment(
  narration: string,
  draws: DrawElement[],
  segmentStart: number,
  segmentDuration: number,
  chapterOffsetX: number
): TimedDraw[] {
  if (draws.length === 0) return [];

  const lower = normalizeForCue(narration);
  const positions: number[] = draws.map((draw) => {
    const cue = draw.cue?.trim();
    if (cue) {
      const index = lower.indexOf(normalizeForCue(cue));
      if (index >= 0) return index;
    }
    return -1;
  });

  const withCue = positions.filter((p) => p >= 0);
  const noCueCount = positions.filter((p) => p < 0).length;
  // العناصر من غير cue بتتوزع بعد آخر عنصر مُعنوَن (أو من أول المقطع).
  const fallbackBase = withCue.length
    ? (Math.max(...withCue) / Math.max(1, lower.length)) * segmentDuration
    : 0;

  let fallbackSeen = 0;
  return draws.map((draw, i) => {
    const pos = positions[i];
    let fraction: number;
    if (pos >= 0) {
      fraction = pos / Math.max(1, lower.length);
    } else {
      // بعد آخر عنصر مُعنوَن — التوزيع المتساوي في المساحة المتبقية.
      const baseFrac = Math.min(0.9, fallbackBase / Math.max(0.001, segmentDuration));
      fraction = baseFrac + ((fallbackSeen++ + 1) / (noCueCount + 1)) * (1 - baseFrac);
    }
    const start = segmentStart + Math.min(0.95, Math.max(0, fraction)) * segmentDuration;
    return {
      draw: clampDrawToBoard(draw, chapterOffsetX),
      start,
      drawnAt: start + DRAW_ANIMATION_SECONDS,
      offsetX: chapterOffsetX,
    };
  });
}

/**
 * ✍️ نص اصطناعي لمقطع من غير رسم — الكلام اللي بيقال لازم يتكتب على السبورة.
 * بناخد أول جملة معبرة (لحد 60 حرف) ونكتبها فوق البورد — القلم بيكتبها
 * والمتحدث بيتكلمها، فمفيش لحظة الكلام بيمشي والسبورة فاضية.
 */
export function captionDrawFor(narration: string): DrawElement | null {
  const clean = narration.replace(/\s+/g, " ").trim();
  if (clean.length < 8) return null;
  const short = clean.length > 60 ? `${clean.slice(0, 58).trimEnd()}…` : clean;
  return {
    kind: "text",
    x: WHITEBOARD_W / 2,
    y: 64,
    text: short,
    size: 24,
  };
}

export type TimelineOptions = {
  /**
   * مدة الصوت الفعلية لكل فصل (ثواني) — null أو ناقصة ⇒ تقدير نصي.
   * الفهرس = ترتيب الفصل. مصدر الحقيقة لما يتوفر (مرحلة 3).
   */
  audioDurations?: (number | null)[];
};

/** بناء التوقيت الكامل من الدرس — الحساب الوحيد في النظام. */
export function buildWhiteboardTimeline(
  lesson: WhiteboardLesson,
  options?: TimelineOptions
): WhiteboardTimeline {
  const audioDurations = options?.audioDurations ?? [];
  const chapters: TimedChapter[] = [];
  let t = 0;

  lesson.chapters.forEach((chapter, chapterIndex) => {
    const audio = audioDurations[chapterIndex];
    const narrationsTotal = chapter.segments.reduce((sum, s) => sum + s.narration.length, 0) || 1;
    const chapterStart = t;
    const segments: TimedSegment[] = [];

    chapter.segments.forEach((segment) => {
      // مع صوت: نصيب المقطع نسبةً لطول نصه من مدة الفصل الحقيقية.
      // من غير صوت: تقدير قراءة مباشر.
      const duration =
        typeof audio === "number" && audio > 0
          ? (segment.narration.length / narrationsTotal) * audio
          : estimateSegmentSeconds(segment.narration);

      let draws = drawStartsInSegment(segment.narration, segment.draws, t, duration, chapterIndex * WHITEBOARD_W);
      /* ✍️ مقطع من غير رسم ⇒ نكتب الكلام نفسه — مفيش لحظة صوت من غير قلم بيكتب. */
      if (draws.length === 0) {
        const caption = captionDrawFor(segment.narration);
        if (caption) {
          const start = t + duration * 0.15;
          draws = [
            {
              draw: clampDrawToBoard(caption, chapterIndex * WHITEBOARD_W),
              start,
              drawnAt: start + Math.min(duration * 0.5, 2.5),
              offsetX: chapterIndex * WHITEBOARD_W,
            },
          ];
        }
      }
      segments.push({
        narration: segment.narration,
        start: t,
        end: t + duration,
        draws,
      });
      t += duration;
    });

    const end = t;
    chapters.push({ title: chapter.title, start: chapterStart, end, segments, source: chapter.source });
    t = end + (chapterIndex < lesson.chapters.length - 1 ? CHAPTER_GAP_SECONDS : 0);
  });

  return {
    topic: lesson.topic,
    lang: lesson.lang,
    total: t,
    chapters,
  };
}

export type WhiteboardStateAt = {
  chapterIndex: number;
  chapterTitle: string;
  /** نص التعليق الحالي — null لو في سكتة بين الفصول. */
  narration: string | null;
  /** العناصر اللي ظهرت لحد t. */
  visible: TimedDraw[];
  /** العنصر اللي بيرسم *دلوقتي* (جوه نافذة أنيميشنه) — للتمييز البصري. */
  drawing: TimedDraw | null;
  progress: number; // 0..1
};

/** الحالة البصرية الكاملة عند الزمن t — الدالة اللي العارض كله مبني عليها. */
export function whiteboardStateAt(timeline: WhiteboardTimeline, t: number): WhiteboardStateAt {
  const clamped = Math.min(Math.max(0, t), timeline.total);
  let chapterIndex = timeline.chapters.length - 1;
  for (let i = 0; i < timeline.chapters.length; i++) {
    if (clamped < timeline.chapters[i].end + 0.0001) {
      chapterIndex = i;
      break;
    }
  }
  const chapter = timeline.chapters[chapterIndex];

  // المقطع الحالي: آخر مقطع بدأ عند أو قبل t (بنحتفظ بنصه في السكتات برضه).
  let segment: TimedSegment | null = null;
  for (const s of chapter.segments) {
    if (clamped >= s.start - 0.0001) segment = s;
    else break;
  }

  const visible: TimedDraw[] = [];
  let drawing: TimedDraw | null = null;
  // البورد تراكمي عبر كل الدرس — عناصر الفصول السابقة تفضل ظاهرة.
  for (const ch of timeline.chapters) {
    if (ch.start > clamped) break;
    for (const s of ch.segments) {
      if (s.start > clamped) break;
      for (const td of s.draws) {
        if (td.start <= clamped) {
          visible.push(td);
          if (!drawing && clamped < td.drawnAt) drawing = td;
        }
      }
    }
  }

  return {
    chapterIndex,
    chapterTitle: chapter.title,
    narration: segment?.narration ?? null,
    visible,
    drawing,
    progress: timeline.total > 0 ? clamped / timeline.total : 0,
  };
}

/** إحداثيات نقطة النهاية/التمديد لأي عنصر — لمناطق الضغط في العارض. */export function drawBounds(draw: DrawElement): { x: number; y: number; w: number; h: number } {
  switch (draw.kind) {
    case "rect":
      return { x: draw.x, y: draw.y, w: draw.w, h: draw.h };
    case "ellipse":
      return { x: draw.cx - draw.rx, y: draw.cy - draw.ry, w: draw.rx * 2, h: draw.ry * 2 };
    case "arrow":
    case "line": {
      const x = Math.min(draw.x1, draw.x2);
      const y = Math.min(draw.y1, draw.y2);
      return { x: x - 6, y: y - 6, w: Math.abs(draw.x2 - draw.x1) + 12, h: Math.abs(draw.y2 - draw.y1) + 12 };
    }
    case "text":
      // تقدير عرض النص العربي — منطقة الضغط تقريبية مقبولة.
      return { x: draw.x - 8, y: draw.y - (draw.size ?? 24), w: Math.max(40, draw.text.length * (draw.size ?? 24) * 0.6) + 16, h: (draw.size ?? 24) + 12 };
    case "diamond":
      return { x: draw.x, y: draw.y, w: draw.w, h: draw.h };
    case "frame":
      return { x: draw.x, y: draw.y, w: draw.w, h: draw.h };
    case "curve": {
      const x = Math.min(draw.x1, draw.x2, draw.cx);
      const y = Math.min(draw.y1, draw.y2, draw.cy);
      const maxX = Math.max(draw.x1, draw.x2, draw.cx);
      const maxY = Math.max(draw.y1, draw.y2, draw.cy);
      return { x: x - 6, y: y - 6, w: maxX - x + 12, h: maxY - y + 12 };
    }
    case "icon":
      return { x: draw.x, y: draw.y, w: draw.w, h: draw.h };
    case "image":
      return { x: draw.x, y: draw.y, w: draw.w, h: draw.h };
  }
}

export { WHITEBOARD_W, WHITEBOARD_H };

/**
 * ✍️ موضع سن القلم أثناء رسم عنصر — دالة خالصة في (العنصر، نسبة الاكتمال).
 * إحداثيات بورد الفصل (0..1000 × 0..600) — العارض بيضيف offsetX.
 * الاتجاه RTL: النص بيتكتب من اليمين لليسار، والأشكال بتبدأ من فوق يمين.
 */
export function penTipFor(draw: DrawElement, reveal: number): { x: number; y: number } {
  const r = Math.min(1, Math.max(0, reveal));
  switch (draw.kind) {
    case "text": {
      // النص متوسط at draw.x — سن القلم بيتحرك من حافة اليمين للحافة الشمال.
      const w = draw.text.length * (draw.size ?? 30) * 0.62 + 16;
      return { x: draw.x + w / 2 - w * r, y: draw.y };
    }
    case "rect":
    case "diamond":
    case "frame":
    case "icon":
    case "image": {
      // محيط المستطيل — من فوق يمين، شمال تحت، يمين تحت، قفل.
      const { x, y, w, h } = draw;
      const per = 2 * (w + h);
      let d = r * per;
      if (d <= w) return { x: x + w - d, y };
      d -= w;
      if (d <= h) return { x, y: y + d };
      d -= h;
      if (d <= w) return { x: x + d, y: y + h };
      d -= w;
      return { x: x + w, y: y + h - d };
    }
    case "ellipse": {
      // من أقصى اليمين — عكس عقارب الساعة (إحساس اليد اليمنى).
      const angle = -Math.PI / 2 + r * Math.PI * 2;
      return { x: draw.cx + draw.rx * Math.cos(angle), y: draw.cy + draw.ry * Math.sin(angle) };
    }
    case "arrow":
    case "line":
      return {
        x: draw.x1 + (draw.x2 - draw.x1) * r,
        y: draw.y1 + (draw.y2 - draw.y1) * r,
      };
    case "curve": {
      // منحنى تربيعي — نقطة عند t.
      const it = 1 - r;
      return {
        x: it * it * draw.x1 + 2 * it * r * draw.cx + r * r * draw.x2,
        y: it * it * draw.y1 + 2 * it * r * draw.cy + r * r * draw.y2,
      };
    }
  }
}
