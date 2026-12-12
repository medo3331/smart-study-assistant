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
  type WhiteboardLesson,
} from "./types";
import { buildWhiteboardTimeline, whiteboardStateAt } from "./timeline";
import {
  PRINT_SCHEME,
  labelPosition,
  roughPathsFor,
} from "./rough-paths";

const CANVAS_SCALE = 2; // 2000×1200 — حدة كافية للطباعة

/** SVG كامل لكل العناصر اللي ظهرت لحد وقت معين (null = آخر الدرس). */
export function whiteboardSvgString(lesson: WhiteboardLesson, uptoSeconds?: number): string {
  const timeline = buildWhiteboardTimeline(lesson);
  const state = whiteboardStateAt(timeline, uptoSeconds ?? timeline.total);

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WHITEBOARD_W} ${WHITEBOARD_H}" width="${WHITEBOARD_W}" height="${WHITEBOARD_H}">`,
    `<rect width="${WHITEBOARD_W}" height="${WHITEBOARD_H}" fill="${PRINT_SCHEME.background}"/>`,
  ];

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
        parts.push(
          `<text x="${pos.x}" y="${pos.y}" text-anchor="middle" dominant-baseline="central" font-size="${size}" font-weight="600" fill="${PRINT_SCHEME.ink}" direction="rtl">${escapeText(text)}</text>`
        );
      }
    }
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
