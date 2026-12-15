/**
 * ترتيب السبورة تلقائيًا (Auto-layout) — ضد تكدّس العناصر في منتصف البورد.
 *
 * المشكلة: موديلات النص كتير بتنسى إحداثيات عناصر الرسم، والـ parser وقتها
 * بيحط fallback في منتصف البورد (500,300) ⇒ كل النصوص فوق بعض في النص.
 *
 * الحل: فحص كل فصل — لو في تداخلات حقيقية بين العناصر ⇒ إعادة توزيع
 * الشبكي (صفوف من اليمين لليسار — RTL) وحياكة الأسهم تاني بين العناصر
 * المتتالية. الدرس المرتب أصلًا بيمر من غير أي تغيير (idempotent) —
 * فالتطبيق آمن على الدروس القديمة المحفوظة وفي العارض والسيرفر معًا.
 */

import {
  WHITEBOARD_W,
  WHITEBOARD_H,
  type ArrowDraw,
  type CurveDraw,
  type DrawElement,
  type LineDraw,
  type WhiteboardChapter,
  type WhiteboardLesson,
} from "./types";

const PAD_X = 34;
const PAD_TOP = 52;
const PAD_BOTTOM = 24;
const MAX_ROW_WIDTH = WHITEBOARD_W - PAD_X * 2;
const AVAIL_HEIGHT = WHITEBOARD_H - PAD_TOP - PAD_BOTTOM;
const GAP_X = 48;
const GAP_Y = 64;
/** مسافات مضغوطة لو الصفوف عدّت البورد. */
const GAP_X_TIGHT = 26;
const GAP_Y_TIGHT = 22;
/** تداخل يعتبر تكدّس — 40% من مساحة العنصر الأصغر. */
const OVERLAP_RATIO = 0.4;

type Box = { x: number; y: number; w: number; h: number };

type ConnectorDraw = ArrowDraw | LineDraw | CurveDraw;

function isConnector(draw: DrawElement): draw is ConnectorDraw {
  return draw.kind === "arrow" || draw.kind === "line" || draw.kind === "curve";
}

function isBlock(draw: DrawElement): boolean {
  return !isConnector(draw);
}

/** مقاس العنصر — تقدير عرض النص العربي بنفس معادلة العارض. */
function itemSize(draw: DrawElement): { w: number; h: number } {
  switch (draw.kind) {
    case "rect":
    case "diamond":
    case "frame":
    case "icon":
    case "image":
      return { w: draw.w, h: draw.h };
    case "ellipse":
      return { w: draw.rx * 2, h: draw.ry * 2 };
    case "text": {
      const size = draw.size ?? 26;
      return { w: Math.min(480, draw.text.length * size * 0.62 + 16), h: size * 1.7 };
    }
    default:
      return { w: 0, h: 0 };
  }
}

function boxOf(draw: DrawElement): Box {
  const size = itemSize(draw);
  switch (draw.kind) {
    case "rect":
    case "diamond":
    case "frame":
    case "icon":
    case "image":
      return { x: draw.x, y: draw.y, w: size.w, h: size.h };
    case "ellipse":
      return { x: draw.cx - draw.rx, y: draw.cy - draw.ry, w: size.w, h: size.h };
    case "text": {
      const fontSize = draw.size ?? 26;
      return { x: draw.x - size.w / 2, y: draw.y - fontSize * 0.85, w: size.w, h: size.h };
    }
    default:
      return { x: 0, y: 0, w: 0, h: 0 };
  }
}

function overlapRatio(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / Math.max(1, Math.min(a.w * a.h, b.w * b.h));
}

/** هل الفصل يستاهل إعادة ترتيب؟ — تكدّس فعلي، أو فصل مزدحم أصلًا (≥5 كتل). */
function isStacked(chapter: WhiteboardChapter): boolean {
  const blocks = chapter.segments.flatMap((s) => s.draws).filter(isBlock);
  // الفصول المزدحمة بترجع دايمًا للشبكة المنظمة — منع التراكب مش استثناء.
  if (blocks.length >= 5) return true;
  const boxes = blocks.map(boxOf);
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (overlapRatio(boxes[i], boxes[j]) > OVERLAP_RATIO) return true;
    }
  }
  return false;
}

type Row = { items: { draw: DrawElement; w: number; h: number }[]; h: number };

/** إعادة التوزيع الشبكي RTL — صفوف من أقصى اليمين لليسار، من فوق لتحت. */
function relayoutChapter(chapter: WhiteboardChapter): WhiteboardChapter {
  // استنساخ عميق — العناصر بتتعدل في مكانها ومش مسموح نلمس الدرس الأصلي.
  const out = JSON.parse(JSON.stringify(chapter)) as WhiteboardChapter;

  /* ── العناصر الكتلية بترتيبها الأصلي (فصول → مقاطع) ── */
  const blocks: DrawElement[] = [];
  for (const segment of out.segments) {
    for (const draw of segment.draws) {
      if (isBlock(draw)) blocks.push(draw);
    }
  }

  const sized = blocks.map((draw) => {
    const size = itemSize(draw);
    return { draw, w: Math.min(size.w, 560), h: size.h };
  });

  /* ── تقسيم الصفوف ── */
  const pack = (gapX: number): Row[] => {
    const rows: Row[] = [];
    let current: Row | null = null;
    let width = 0;
    for (const item of sized) {
      if (!current || (width > 0 && width + gapX + item.w > MAX_ROW_WIDTH)) {
        current = { items: [], h: 0 };
        rows.push(current);
        width = 0;
      }
      current.items.push(item);
      width += (width > 0 ? gapX : 0) + item.w;
      current.h = Math.max(current.h, item.h);
    }
    return rows;
  };

  let gapX = GAP_X;
  let gapY = GAP_Y;
  let rows = pack(gapX);
  const rowsHeight = (rs: Row[], gap: number) =>
    rs.reduce((sum, r) => sum + r.h, 0) + Math.max(0, rs.length - 1) * gap;

  if (rowsHeight(rows, gapY) > AVAIL_HEIGHT) {
    gapX = GAP_X_TIGHT;
    gapY = GAP_Y_TIGHT;
    rows = pack(gapX);
  }
  if (rowsHeight(rows, gapY) > AVAIL_HEIGHT && rows.length > 1) {
    // آخر محاولة: قرّب الصفوف لأقل مسافة تسمح ليهم يدخلوا البورد.
    const content = rows.reduce((sum, r) => sum + r.h, 0);
    gapY = Math.max(10, (AVAIL_HEIGHT - content) / (rows.length - 1));
  }

  /* ── الإسناد ── */
  const boxes: Box[] = [];
  const centers: { x: number; y: number }[] = [];
  let y = PAD_TOP;
  for (const row of rows) {
    let xRight = WHITEBOARD_W - PAD_X;
    for (const item of row.items) {
      const box: Box = { x: xRight - item.w, y: y + (row.h - item.h) / 2, w: item.w, h: item.h };
      const draw = item.draw;
      switch (draw.kind) {
        case "text":
          // النص مرسوم بمركز (textAnchor=middle + dominantBaseline=central).
          draw.x = Math.round(box.x + box.w / 2);
          draw.y = Math.round(box.y + box.h / 2);
          break;
        case "ellipse":
          draw.cx = Math.round(box.x + draw.rx);
          draw.cy = Math.round(box.y + box.h / 2);
          break;
        case "rect":
        case "diamond":
        case "frame":
        case "icon":
        case "image":
          // الزاوية العليا اليسرى داخل الخانة.
          draw.x = Math.round(box.x);
          draw.y = Math.round(box.y);
          break;
      }
      boxes.push(box);
      centers.push({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
      xRight -= item.w + gapX;
    }
    y += row.h + gapY;
  }

  /* ── حياكة الوصلات من جديد: الوصلة j تربط العنصر j بالعنصر j+1 ── */
  let connectorIndex = 0;
  for (const segment of out.segments) {
    for (const draw of segment.draws) {
      if (!isConnector(draw)) continue;
      if (boxes.length < 2) continue; // مفيش عنصرين نوصّل بينهم — نسيبها على إحداثياتها
      const i = Math.min(connectorIndex, boxes.length - 2);
      const a = boxes[i];
      const ca = centers[i];
      const b = boxes[i + 1];
      const cb = centers[i + 1];
      connectorIndex++;

      let x1: number, y1: number, x2: number, y2: number;
      if (b.x + b.w < a.x) {
        // التالي على شماله — تدفق RTL: من حد a الشمال لحد b اليمين.
        x1 = a.x; y1 = ca.y; x2 = b.x + b.w; y2 = cb.y;
      } else if (a.x + a.w < b.x) {
        x1 = a.x + a.w; y1 = ca.y; x2 = b.x; y2 = cb.y;
      } else if (b.y > a.y) {
        x1 = ca.x; y1 = a.y + a.h; x2 = cb.x; y2 = b.y;
      } else {
        x1 = ca.x; y1 = a.y; x2 = cb.x; y2 = b.y + b.h;
      }
      draw.x1 = x1;
      draw.y1 = y1;
      draw.x2 = x2;
      draw.y2 = y2;
      if (draw.kind === "curve") {
        draw.cx = Math.round((x1 + x2) / 2 + (y2 - y1) * 0.25);
        draw.cy = Math.round((y1 + y2) / 2 - (x2 - x1) * 0.25);
      }
    }
  }

  return out;
}

/**
 * ترتيب الدرس — النقطة الوحيدة للتطبيق (سيرفر قبل الحفظ + عارض قبل البناء).
 * بيرجّع نفس الكائن لو مفيش تكدّس في أي فصل (idempotent).
 */
export function layoutWhiteboardLesson(lesson: WhiteboardLesson): WhiteboardLesson {
  if (!lesson.chapters.some(isStacked)) return lesson;
  return {
    ...lesson,
    chapters: lesson.chapters.map((chapter) => (isStacked(chapter) ? relayoutChapter(chapter) : chapter)),
  };
}
