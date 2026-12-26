/**
 * تصدير السبورة — PNG (البورد كامل) وPDF (صفحة لكل فصل).
 *
 * الـ SVG بيتبني من بيانات الدرس نفسها (كل العناصر مكشوفة بالكامل)
 * مش من الـ DOM — فالتصدير مستقل عن حالة التشغيل والألوان بتكون hex
 * ثابتة (PRINT_SCHEME) عشان الملف يطلع صح بره الصفحة.
 *
 * العربية جوه SVG المستقل بتترندر بخط النظام — مقبول لملاحظات المراجعة.
 */

import {
  WHITEBOARD_H,
  WHITEBOARD_W,
  type DrawColor,
  type WhiteboardLesson,
} from "./types";
import { buildWhiteboardTimeline, whiteboardStateAt } from "./timeline";
import {
  PRINT_SCHEME,
  labelPosition,
  roughPathsFor,
  textColorFor,
} from "./rough-paths";
import { approximateTextWidth, ruledLinesFor } from "./ruled";

const CANVAS_SCALE = 2; // 2000×1200 — حدة كافية للطباعة

/** لون كتابة الطالب/تصحيح المدرّس في التصدير — نفس اللوحة الدلالية للطباعة. */
function inkColor(color: DrawColor | undefined, fallback = PRINT_SCHEME.ink): string {
  if (!color || color === "ink") return fallback;
  if (color === "accent") return PRINT_SCHEME.accent;
  return PRINT_SCHEME.palette[color] ?? fallback;
}

/** SVG كامل لكل العناصر اللي ظهرت لحد وقت معين (null = آخر الدرس). */
export function whiteboardSvgString(lesson: WhiteboardLesson, uptoSeconds?: number): string {
  const timeline = buildWhiteboardTimeline(lesson);
  const state = whiteboardStateAt(timeline, uptoSeconds ?? timeline.total);

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WHITEBOARD_W} ${WHITEBOARD_H}" width="${WHITEBOARD_W}" height="${WHITEBOARD_H}">`,
    `<rect width="${WHITEBOARD_W}" height="${WHITEBOARD_H}" fill="${PRINT_SCHEME.background}"/>`,
  ];

  /* 📒 سطور الدفتر — نفس إيقاع العارض في التصدير. */
  for (const l of ruledLinesFor(WHITEBOARD_W)) {
    parts.push(
      `<line x1="${l.x1}" y1="${l.y1}" x2="${l.x2}" y2="${l.y2}" stroke="${PRINT_SCHEME.ink}" stroke-width="1" opacity="0.07"/>`
    );
  }

  state.visible.forEach((td, i) => {
    const draw = td.draw;
    const paths = roughPathsFor(draw, i, PRINT_SCHEME);
    for (const path of paths) {
      parts.push(
        `<path d="${escapeAttr(path.d)}" fill="none" stroke="${escapeAttr(path.stroke)}" stroke-width="${path.strokeWidth ?? 2}" stroke-linecap="round"/>`
      );
    }
    // الـ hachure fill — نفس مسارات الـ fill بخط أرفع.
    for (const path of paths) {
      if (path.fill) {
        parts.push(
          `<path d="${escapeAttr(path.d)}" fill="none" stroke="${escapeAttr(path.fill)}" stroke-width="1"/>`
        );
      }
    }
    const labelPos = labelPosition(draw);
    const text = draw.kind === "text" ? draw.text : draw.label;
    if (text) {
      const pos = draw.kind === "text" ? { x: draw.x, y: draw.y } : labelPos;
      if (pos) {
        const size = draw.kind === "text" ? (draw.size ?? 24) : 22;
        /* ✍️ خلفية بلون البورد وراء النص — مقروء فوق الأشكال المتظللّة. */
        const tw = approximateTextWidth(text, size);
        parts.push(
          `<rect x="${pos.x - tw / 2 - 6}" y="${pos.y - size * 0.85}" width="${tw + 12}" height="${size * 1.7}" rx="8" fill="${PRINT_SCHEME.background}" opacity="0.88"/>`
        );
        parts.push(
          `<text x="${pos.x}" y="${pos.y}" text-anchor="middle" dominant-baseline="central" font-size="${size}" font-weight="600" fill="${textColorFor(PRINT_SCHEME, draw.color)}" direction="rtl">${escapeText(text)}</text>`
        );
      }
    }
  });

  /* ✍️ كتابة الطالب — النوته بتتصدر مع البورد (طبقة فوق الشرح).
     🩺 وبعدها رسوم وعلامات مدرّس ماجيك — التصحيح بيفضل جزء من الورقة. */
  const annotations = lesson.annotations ?? [];
  annotations.forEach((a, i) => {
    if (a.text) {
      parts.push(
        `<text x="${a.pts[0][0]}" y="${a.pts[0][1]}" font-size="24" font-weight="700" fill="${inkColor(a.color)}" text-anchor="start" direction="rtl">${escapeText(a.text)}</text>`
      );
      return;
    }
    const isHighlighter = (a.width ?? 3) > 6;
    const pts = a.pts.map((p) => p.join(",")).join(" ");
    parts.push(
      `<polyline points="${pts}" fill="none" stroke="${inkColor(a.color)}" stroke-width="${a.width ?? 3}" stroke-linecap="round" stroke-linejoin="round"${isHighlighter ? ' opacity="0.4"' : ""} data-annotation="${i}"/>`
    );
  });
  (lesson.tutorOverlays ?? []).forEach((o) => {
    const color = inkColor(o.color, PRINT_SCHEME.accent);
    if (o.kind === "text") {
      parts.push(
        `<text x="${o.x}" y="${o.y}" font-size="22" font-weight="700" fill="${color}" text-anchor="start" direction="rtl">${escapeText(o.text)}</text>`
      );
      return;
    }
    if (o.kind === "arrow") {
      parts.push(
        `<line x1="${o.x1}" y1="${o.y1}" x2="${o.x2}" y2="${o.y2}" stroke="${color}" stroke-width="3" stroke-linecap="round"/>`
      );
      if (o.label) {
        parts.push(
          `<text x="${(o.x1 + o.x2) / 2}" y="${(o.y1 + o.y2) / 2 - 8}" font-size="16" font-weight="700" fill="${color}" text-anchor="middle" direction="rtl">${escapeText(o.label)}</text>`
        );
      }
      return;
    }
    if (o.kind === "rect") {
      parts.push(`<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" rx="8" fill="none" stroke="${color}" stroke-width="3"/>`);
      if (o.label) {
        parts.push(
          `<text x="${o.x + o.w / 2}" y="${o.y - 6}" font-size="16" font-weight="700" fill="${color}" text-anchor="middle" direction="rtl">${escapeText(o.label)}</text>`
        );
      }
      return;
    }
    parts.push(`<ellipse cx="${o.cx}" cy="${o.cy}" rx="${o.rx}" ry="${o.ry}" fill="none" stroke="${color}" stroke-width="3"/>`);
    if (o.label) {
      parts.push(
        `<text x="${o.cx}" y="${o.cy - o.ry - 6}" font-size="16" font-weight="700" fill="${color}" text-anchor="middle" direction="rtl">${escapeText(o.label)}</text>`
      );
    }
  });
  (lesson.tutorMarks ?? []).forEach((m) => {
    const a = annotations[m.index];
    if (!a || a.pts.length === 0) return;
    let sx = 0;
    let sy = 0;
    for (const [x, y] of a.pts) {
      sx += x;
      sy += y;
    }
    const cx = Math.round(sx / a.pts.length);
    const cy = Math.round(sy / a.pts.length);
    const color =
      m.verdict === "correct" ? PRINT_SCHEME.palette.green : m.verdict === "wrong" ? PRINT_SCHEME.palette.red : PRINT_SCHEME.palette.amber;
    const icon = m.verdict === "correct" ? "✓" : m.verdict === "wrong" ? "✗" : "؟";
    parts.push(`<circle cx="${cx}" cy="${cy}" r="16" fill="${color}" opacity="0.85"/>`);
    parts.push(
      `<text x="${cx}" y="${cy}" font-size="18" font-weight="700" fill="#ffffff" text-anchor="middle" dominant-baseline="central">${icon}</text>`
    );
  });

  parts.push("</svg>");
  return parts.join("");
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function escapeText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function svgToCanvas(svgString: string): Promise<HTMLCanvasElement> {
  const blob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("SVG_RENDER_FAILED"));
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = WHITEBOARD_W * CANVAS_SCALE;
    canvas.height = WHITEBOARD_H * CANVAS_SCALE;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("CANVAS_UNAVAILABLE");
    ctx.fillStyle = PRINT_SCHEME.background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function safeFileName(topic: string): string {
  const clean = topic.trim().replace(/[\\/:*?"<>|]+/g, "-").slice(0, 60);
  return clean || "whiteboard";
}

function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** تصدير البورد كامل كصورة PNG. */
export async function exportWhiteboardPng(lesson: WhiteboardLesson): Promise<void> {
  const canvas = await svgToCanvas(whiteboardSvgString(lesson));
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("PNG_ENCODE_FAILED");
  download(blob, `${safeFileName(lesson.topic)}.png`);
}

/**
 * 📓 صورة اللوحة كـ dataURL — جسر السبورة → النوتة.
 * نفس محرك التصدير (بالنوته وتصحيح المدرّس) بس بدل التنزيل، dataURL
 * بيتحقن في صفحة النوتة عبر postMessage. Client-side فقط.
 */
export async function whiteboardPngDataUrl(lesson: WhiteboardLesson): Promise<string> {
  const canvas = await svgToCanvas(whiteboardSvgString(lesson));
  return canvas.toDataURL("image/png");
}

/** تصدير PDF — صفحة لكل فصل بالعناصر اللي اتشرحت فيه. */
export async function exportWhiteboardPdf(lesson: WhiteboardLesson): Promise<void> {
  const { jsPDF } = await import("jspdf");
  const timeline = buildWhiteboardTimeline(lesson);
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

  // الصفحة الأولى: البورد كامل + عنوان الدرس.
  pdf.setFontSize(16);
  pdf.text(lesson.topic, pdf.internal.pageSize.getWidth() / 2, 14, { align: "center" });
  const cover = await svgToCanvas(whiteboardSvgString(lesson));
  pdf.addImage(cover.toDataURL("image/png"), "PNG", 16, 22, 265, 159);

  // صفحة لكل فصل — إحساس «صفحات الشرح».
  for (let i = 0; i < timeline.chapters.length; i++) {
    const chapter = timeline.chapters[i];
    pdf.addPage();
    pdf.setFontSize(13);
    pdf.text(`${i + 1}. ${chapter.title}`, pdf.internal.pageSize.getWidth() / 2, 14, { align: "center" });
    const page = await svgToCanvas(whiteboardSvgString(lesson, chapter.end));
    pdf.addImage(page.toDataURL("image/png"), "PNG", 16, 22, 265, 159);
  }

  pdf.save(`${safeFileName(lesson.topic)}.pdf`);
}
