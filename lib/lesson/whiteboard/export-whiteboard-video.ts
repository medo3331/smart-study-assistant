/**
 * 🎬 تصدير فيديو الشرح — تسجيل البورد وهو بيرسم (MP4 لو المتصفح يدعم،
 * وإلا WebM). فيديو صامت: الرسم والتوقيت هما اللي بيشروا.
 *
 * الطريقة: canvas 2D بيرندر حالة السبورة من t نفسه (نفس محرك العارض —
 * buildWhiteboardTimeline + whiteboardStateAt)، وcanvas.captureStream(30)
 * + MediaRecorder — التسجيل real-time بسرعة تسريع (افتراضي ×2) فمدة
 * الفيديو = مدة الشرح ÷ السرعة. الصور بتحمَّل الأول (same-origin ⇒
 * مفيش canvas taint) والكاميرا بتتبع القلم زي العارض.
 */

import { WHITEBOARD_H, WHITEBOARD_W, type WhiteboardLesson } from "./types";
import { buildWhiteboardTimeline, whiteboardStateAt, drawBounds, type WhiteboardTimeline } from "./timeline";
import { PRINT_SCHEME, labelPosition, roughPathsFor } from "./rough-paths";

/** دقة الفيديو — البورد 1000×600 مُكبَّر ×1.2 ⇒ 1200×720. */
const SCALE = 1.2;

export type VideoExportProgress = {
  phase: "images" | "recording";
  /** 0..1 — نسبة المرحلة الحالية. */
  ratio: number;
};

export type VideoExportResult = {
  blob: Blob;
  /** امتداد الملف — mp4 أو webm حسب دعم المتصفح. */
  ext: "mp4" | "webm";
};

function safeFileName(topic: string): string {
  const clean = topic.trim().replace(/[\\/:*?"<>|]+/g, "-").slice(0, 60);
  return clean || "whiteboard";
}

/** كوداك التسجيل — MP4 الأول (يدعمه Safari وكروم الحديث)، وإلا WebM. */
function pickMimeType(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  const candidates = [
    "video/mp4;codecs=avc1.42E01E",
    "video/mp4",
    "video/webm;codecs=vp9",
    "video/webm",
  ];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? null;
}

/** تحميل صور صفحات الملف مقدمًا — فشل تحميل واحدة ما يوقفش الفيديو. */
async function preloadImages(
  lesson: WhiteboardLesson,
  onProgress: (ratio: number) => void
): Promise<Map<string, HTMLImageElement>> {
  const keys = new Set<string>();
  for (const ch of lesson.chapters) {
    for (const seg of ch.segments) {
      for (const d of seg.draws) {
        if (d.kind === "image" && lesson.imageFileId) keys.add(`${lesson.imageFileId}:${d.page}`);
      }
    }
  }
  const out = new Map<string, HTMLImageElement>();
  const list = [...keys];
  let done = 0;
  await Promise.all(
    list.map(
      (key) =>
        new Promise<void>((resolve) => {
          const [fileId, page] = key.split(":");
          const img = new Image();
          img.onload = () => {
            out.set(key, img);
            onProgress(++done / Math.max(1, list.length));
            resolve();
          };
          img.onerror = () => {
            onProgress(++done / Math.max(1, list.length));
            resolve();
          };
          img.src = `/api/files/${fileId}/pages/${page}/image`;
        })
    )
  );
  return out;
}

/** فريم واحد — الحالة الكاملة للسبورة عند t (نفس منطق العارض). */
function drawFrame(
  ctx: CanvasRenderingContext2D,
  timeline: WhiteboardTimeline,
  lesson: WhiteboardLesson,
  t: number,
  images: Map<string, HTMLImageElement>,
  imageFileId: string | undefined
): void {
  const state = whiteboardStateAt(timeline, t);

  /* الكاميرا — ورا القلم لما بيرسم، ومركز الفصل غير كده. */
  const cam = state.drawing
    ? (() => {
        const b = drawBounds(state.drawing!.draw);
        return { x: state.drawing!.offsetX + b.x + b.w / 2, y: b.y + b.h / 2 };
      })()
    : { x: state.chapterIndex * WHITEBOARD_W + WHITEBOARD_W / 2, y: WHITEBOARD_H / 2 };

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = PRINT_SCHEME.background;
  ctx.fillRect(0, 0, WHITEBOARD_W * SCALE, WHITEBOARD_H * SCALE);
  ctx.setTransform(SCALE, 0, 0, SCALE, (WHITEBOARD_W / 2 - cam.x) * SCALE, (WHITEBOARD_H / 2 - cam.y) * SCALE);

  const sorted = [...state.visible].sort(
    (a, b) => (a.draw.kind === "image" ? 0 : 1) - (b.draw.kind === "image" ? 0 : 1)
  );
  sorted.forEach((td, i) => {
    const draw = td.draw;
    ctx.save();
    ctx.translate(td.offsetX, 0);
    if (draw.kind === "image") {
      const img = imageFileId ? images.get(`${imageFileId}:${draw.page}`) : undefined;
      if (img) ctx.drawImage(img, draw.x, draw.y, draw.w, draw.h);
      else {
        ctx.strokeStyle = PRINT_SCHEME.ink;
        ctx.setLineDash([8, 6]);
        ctx.strokeRect(draw.x, draw.y, draw.w, draw.h);
        ctx.setLineDash([]);
      }
    } else {
      const paths = roughPathsFor(draw, i, PRINT_SCHEME);
      for (const path of paths) {
        ctx.strokeStyle = path.stroke;
        ctx.lineWidth = path.strokeWidth ?? 2;
        ctx.lineCap = "round";
        ctx.stroke(new Path2D(path.d));
      }
      for (const path of paths) {
        if (path.fill) {
          ctx.strokeStyle = path.fill;
          ctx.lineWidth = 1;
          ctx.stroke(new Path2D(path.d));
        }
      }
    }
    const text = draw.kind === "text" ? draw.text : draw.label;
    const pos = draw.kind === "text" ? { x: draw.x, y: draw.y } : labelPosition(draw);
    if (text && pos) {
      const size = draw.kind === "text" ? draw.size ?? 30 : 22;
      ctx.fillStyle = PRINT_SCHEME.ink;
      ctx.font = `600 ${size}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.direction = "rtl";
      ctx.fillText(text, pos.x, pos.y);
    }
    ctx.restore();
  });

  /* ✍️ كتابة الطالب — بإحداثيات العالم. */
  for (const a of lesson.annotations ?? []) {
    if (a.pts.length < 2) continue;
    ctx.strokeStyle = PRINT_SCHEME.accent;
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(a.pts[0][0], a.pts[0][1]);
    for (const p of a.pts.slice(1)) ctx.lineTo(p[0], p[1]);
    ctx.stroke();
  }
}

/**
 * تصدير فيديو الشرح — بيرجع Blob جاهز للتحميل.
 * @param speed تسريع الزمن (2 = نص المدة) — 1..4.
 */
export async function exportWhiteboardVideo(
  lesson: WhiteboardLesson,
  opts?: { speed?: number; onProgress?: (p: VideoExportProgress) => void }
): Promise<VideoExportResult> {
  if (typeof document === "undefined") throw new Error("NO_DOM");
  const mimeType = pickMimeType();
  if (!mimeType) throw new Error("RECORDER_UNSUPPORTED");

  const speed = Math.min(4, Math.max(1, opts?.speed ?? 2));
  const timeline = buildWhiteboardTimeline(lesson);
  if (timeline.total <= 0) throw new Error("EMPTY_LESSON");

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(WHITEBOARD_W * SCALE);
  canvas.height = Math.round(WHITEBOARD_H * SCALE);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("CANVAS_UNAVAILABLE");

  opts?.onProgress?.({ phase: "images", ratio: 0 });
  const images = await preloadImages(lesson, (ratio) =>
    opts?.onProgress?.({ phase: "images", ratio })
  );

  const stream = canvas.captureStream(30);
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 4_000_000 });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };
  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = () => reject(new Error("RECORDER_FAILED"));
  });

  recorder.start(250);
  const start = performance.now();
  await new Promise<void>((resolve) => {
    const tick = () => {
      const elapsed = ((performance.now() - start) / 1000) * speed;
      const t = Math.min(elapsed, timeline.total);
      drawFrame(ctx, timeline, lesson, t, images, lesson.imageFileId);
      opts?.onProgress?.({ phase: "recording", ratio: t / timeline.total });
      if (elapsed >= timeline.total) {
        resolve();
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  recorder.stop();
  stream.getTracks().forEach((track) => track.stop());
  await stopped;

  const blob = new Blob(chunks, { type: mimeType.split(";")[0] });
  return { blob, ext: mimeType.includes("mp4") ? "mp4" : "webm" };
}

/** تصدير + تحميل مباشر — نفس نمط PNG/PDF. */
export async function downloadWhiteboardVideo(
  lesson: WhiteboardLesson,
  opts?: { speed?: number; onProgress?: (p: VideoExportProgress) => void }
): Promise<"mp4" | "webm"> {
  const { blob, ext } = await exportWhiteboardVideo(lesson, opts);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${safeFileName(lesson.topic)}-video.${ext}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return ext;
}
