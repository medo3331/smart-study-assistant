/**
 * 🎬 تصدير فيديو الشرح — تسجيل البورد وهو بيرسم (MP4 لو المتصفح يدعم،
 * وإلا WebM) **مع صوت الشرح** (ElevenLabs/Orpheus المخزَّن لكل فصل).
 *
 * الطريقة: canvas 2D بيرندر حالة السبورة من t نفسه (نفس محرك العارض —
 * buildWhiteboardTimeline + whiteboardStateAt)، وcanvas.captureStream(30)
 * + MediaRecorder — التسجيل real-time.
 *
 * 🔊 الصوت: قبل التسجيل بنجهز صوت كل فصل (كاش مجاني — ولو ناقص بيتولّد)،
 * والـ timeline بيتبنى بالمدد الحقيقية للصوت (زي العارض بالظبط) فالرسم
 * متزامن مع الكلام. المقاطع بتتفك وتتدفّع على AudioContext clock
 * MediaStreamAudioDestinationNode — والتراك بتاعه بيتضاف للستريم المسجَّل.
 *
 * مع صوت: السرعة بتتقفل على ×1 — التسريع كان هيخلي الكلام سريع غير مفهوم.
 * من غير صوت (مفيش فصول صوتها اتحضّرت): فيديو صامت بسرعة ×2 زي الأول.
 */

import { WHITEBOARD_H, WHITEBOARD_W, type WhiteboardLesson } from "./types";
import { buildWhiteboardTimeline, whiteboardStateAt, drawBounds, type WhiteboardTimeline } from "./timeline";
import { PRINT_SCHEME, labelPosition, roughPathsFor, textColorFor } from "./rough-paths";
import { approximateTextWidth, ruledLinesFor } from "./ruled";
import {
  ensureChapterAudio,
  measureAudioDuration,
} from "@/components/lesson/whiteboard/useWhiteboardAudio";

/** دقة الفيديو — البورد 1000×600 مُكبَّر ×1.2 ⇒ 1200×720. */
const SCALE = 1.2;

export type VideoExportProgress = {
  phase: "images" | "audio" | "recording";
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
function pickMimeType(withAudio: boolean): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  const mp4Audio = "video/mp4;codecs=avc1.42E01E,mp4a.40.2";
  const candidates = withAudio
    ? [mp4Audio, "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"]
    : [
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
        if (d.kind !== "image") continue;
        // P5 — صور AI برابط تطبيق دائم؛ صور الملفات بالكتالوج.
        if (d.src) keys.add(`src:${d.src}`);
        else if (lesson.imageFileId) keys.add(`${lesson.imageFileId}:${d.page}`);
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
          // P5 — src images برابط التطبيق نفسه (same-origin ⇒ مفيش canvas taint).
          img.src = key.startsWith("src:")
            ? key.slice(4)
            : `/api/files/${key.replace(":", "/pages/")}/image`;
        })
    )
  );
  return out;
}

/**
 * 🎙️ تجهيز صوت الفصول — كاش مجاني، والناقص بيتولّد (تكلفته بتتحسب في الراوت).
 * بيرجع روابط ومدد لكل فصل — الفصل اللي فشل بيتساب null (بيكمّل صامت).
 */
async function prepareChapterAudios(
  lesson: WhiteboardLesson,
  dayId: string | undefined,
  onProgress: (ratio: number, generating: boolean) => void
): Promise<{ urls: (string | null)[]; durations: (number | null)[]; any: boolean }> {
  const count = lesson.chapters.length;
  const urls: (string | null)[] = new Array(count).fill(null);
  const durations: (number | null)[] = new Array(count).fill(null);
  if (!dayId || count === 0) return { urls, durations, any: false };

  let done = 0;
  for (let i = 0; i < count; i++) {
    try {
      const info = await ensureChapterAudio(dayId, i);
      if (info.ok) {
        // من غير مدة مقيسة مفيش مزامنة — بنساب الفصل ده صامت.
        const dur = await measureAudioDuration(info.url);
        if (dur) {
          urls[i] = info.url;
          durations[i] = dur;
        }
      }
    } catch {
      /* فصل من غير صوت — بيكمل */
    }
    onProgress(++done / count, !urls[i]);
  }
  return { urls, durations, any: urls.some((u) => u !== null) };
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

  /* 📒 سطور الدفتر — نفس إيقاع العارض. */
  ctx.strokeStyle = PRINT_SCHEME.ink;
  ctx.globalAlpha = 0.07;
  ctx.lineWidth = 1;
  for (const l of ruledLinesFor(lesson.chapters.length * WHITEBOARD_W)) {
    ctx.beginPath();
    ctx.moveTo(l.x1, l.y1);
    ctx.lineTo(l.x2, l.y2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  const sorted = [...state.visible].sort(
    (a, b) => (a.draw.kind === "image" ? 0 : 1) - (b.draw.kind === "image" ? 0 : 1)
  );
  sorted.forEach((td, i) => {
    const draw = td.draw;
    ctx.save();
    ctx.translate(td.offsetX, 0);
    if (draw.kind === "image") {
      const img = draw.src
        ? images.get(`src:${draw.src}`)
        : imageFileId
          ? images.get(`${imageFileId}:${draw.page}`)
          : undefined;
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
      /* ✍️ خلفية بلون البورد وراء النص — مقروء فوق الأشكال. */
      const tw = approximateTextWidth(text, size);
      ctx.fillStyle = PRINT_SCHEME.background;
      ctx.globalAlpha = 0.88;
      ctx.fillRect(pos.x - tw / 2 - 6, pos.y - size * 0.85, tw + 12, size * 1.7);
      ctx.globalAlpha = 1;
      ctx.fillStyle = textColorFor(PRINT_SCHEME, draw.color);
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

  drawWatermark(ctx);
}

/**
 * 🔖 واترمارك Magicly — بيتسجل في كل فريم من الفيديو المصدَّر (تسويق مجاني كل ما الطالب يشارك).
 * بيت رسم في مساحة الشاشة (مش العالم) عشان مكانه ثابت على الشاشة مهما تحركت الكاميرا.
 * شفاف وخفيف — بيميّز المصدر من غير ما يغطي أي محتوى تعليمي.
 */
function drawWatermark(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0); // رجوع لمساحة الشاشة — الكاميرا ما تأثرش عليه.

  const text = "✨ اتعمل مجانًا على Magicly";
  const fontSize = 16;
  ctx.font = `600 ${fontSize}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.direction = "rtl";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";

  const padX = 14;
  const pillH = fontSize + 14;
  const pillW = ctx.measureText(text).width + padX * 2;
  const pillX = 14;
  const pillY = WHITEBOARD_H * SCALE - pillH - 14;

  // حبة (pill) شفافة غامقة — بتبان على أي خلفية.
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = "rgba(15, 18, 30, 0.62)";
  const r = pillH / 2;
  ctx.beginPath();
  ctx.moveTo(pillX + r, pillY);
  ctx.lineTo(pillX + pillW - r, pillY);
  ctx.arc(pillX + pillW - r, pillY + r, r, -Math.PI / 2, Math.PI / 2);
  ctx.lineTo(pillX + r, pillY + pillH);
  ctx.arc(pillX + r, pillY + r, r, Math.PI / 2, -Math.PI / 2);
  ctx.closePath();
  ctx.fill();

  ctx.globalAlpha = 1;
  ctx.fillStyle = "#ffffff";
  ctx.fillText(text, pillX + padX, pillY + pillH / 2 + 1);
  ctx.restore();
}

/** فك ترميز ملف صوتي لـ AudioBuffer — null على أي فشل (CORS/فورمات). */
async function decodeChapterAudio(
  audioCtx: AudioContext,
  url: string
): Promise<AudioBuffer | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const bytes = await res.arrayBuffer();
    return await audioCtx.decodeAudioData(bytes);
  } catch {
    return null;
  }
}

/**
 * تصدير فيديو الشرح — بيرجع Blob جاهز للتحميل.
 * @param speed تسريع الزمن (2 = نص المدة) — 1..4. مع صوت بتتقفل على 1.
 * @param dayId معرّف الدرس — لازم عشان نصطح صوت الفصول (كاش/توليد).
 */
export async function exportWhiteboardVideo(
  lesson: WhiteboardLesson,
  opts?: { speed?: number; dayId?: string; onProgress?: (p: VideoExportProgress) => void }
): Promise<VideoExportResult> {
  if (typeof document === "undefined") throw new Error("NO_DOM");

  opts?.onProgress?.({ phase: "images", ratio: 0 });
  const images = await preloadImages(lesson, (ratio) =>
    opts?.onProgress?.({ phase: "images", ratio })
  );

  /* ── 🎙️ الصوت الأول — الروابط والمدد بيحددوا التوقيت والسرعة ── */
  opts?.onProgress?.({ phase: "audio", ratio: 0 });
  const audios = await prepareChapterAudios(lesson, opts?.dayId, (ratio) =>
    opts?.onProgress?.({ phase: "audio", ratio })
  );
  const withAudio = audios.any;

  // مع صوت: ×1 (الكلام يفضل مفهوم). من غير صوت: ×2 زي الأول.
  const speed = withAudio ? 1 : Math.min(4, Math.max(1, opts?.speed ?? 2));

  const timeline = buildWhiteboardTimeline(lesson, { audioDurations: audios.durations });
  if (timeline.total <= 0) throw new Error("EMPTY_LESSON");

  const mimeType = pickMimeType(withAudio);
  if (!mimeType) throw new Error("RECORDER_UNSUPPORTED");

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(WHITEBOARD_W * SCALE);
  canvas.height = Math.round(WHITEBOARD_H * SCALE);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("CANVAS_UNAVAILABLE");

  /* ── 🔊 تجهيز الصوت المسجَّل — فك الترميز والجدولة على ساعة AudioContext ── */
  let audioCtx: AudioContext | null = null;
  let dest: MediaStreamAudioDestinationNode | null = null;
  const buffers: (AudioBuffer | null)[] = new Array(lesson.chapters.length).fill(null);
  if (withAudio) {
    try {
      audioCtx = new AudioContext();
      dest = audioCtx.createMediaStreamDestination();
      let decoded = 0;
      const decodable = audios.urls.filter((u) => u !== null).length;
      for (let i = 0; i < audios.urls.length; i++) {
        const url = audios.urls[i];
        buffers[i] = url ? await decodeChapterAudio(audioCtx, url) : null;
        if (url) opts?.onProgress?.({ phase: "audio", ratio: ++decoded / Math.max(1, decodable) });
      }
    } catch {
      /* فشل الصوت ما يوقفش الفيديو — بيكمل صامت */
    }
  }
  const decodedAny = buffers.some((b) => b !== null);

  const stream = canvas.captureStream(30);
  if (audioCtx && dest && decodedAny) {
    // جدولة كل فصل على ساعة الصوت — لحظة بدايته في الـ timeline (÷السرعة = ثواني حقيقية).
    const now = audioCtx.currentTime;
    buffers.forEach((buf, i) => {
      if (!buf || !dest) return;
      const ch = timeline.chapters[i];
      if (!ch) return;
      const src = audioCtx!.createBufferSource();
      src.buffer = buf;
      src.connect(dest);
      src.start(now + ch.start / speed);
    });
    for (const track of dest.stream.getAudioTracks()) stream.addTrack(track);
  }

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
  try {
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
  } finally {
    recorder.stop();
    stream.getTracks().forEach((track) => track.stop());
    await stopped.catch(() => undefined);
    // قفل سياق الصوت — تحرير الموارد.
    try {
      void audioCtx?.close();
    } catch {
      /* ignored */
    }
  }

  const blob = new Blob(chunks, { type: mimeType.split(";")[0] });
  return { blob, ext: mimeType.includes("mp4") ? "mp4" : "webm" };
}

/** تصدير + تحميل مباشر — نفس نمط PNG/PDF. */
export async function downloadWhiteboardVideo(
  lesson: WhiteboardLesson,
  opts?: { speed?: number; dayId?: string; onProgress?: (p: VideoExportProgress) => void }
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

/** نتيجة المشاركة — "shared" لما نظام المشاركة يفتح، "downloaded" للتحميل الاحتياطي. */
export type WhiteboardShareResult = "shared" | "downloaded";

/**
 * 📤 مشاركة فيديو السبورة — Web Share API (ملفات) على الموبايل، وتحميل احتياطي على الديسكتوب.
 * الفيديو نفسه بيتشارك كملف — المنتج بيدور على واتساب/تليجرام، وده أنضف قناة نمو مجانية.
 */
export async function shareWhiteboardVideo(
  lesson: WhiteboardLesson,
  opts?: { speed?: number; dayId?: string; onProgress?: (p: VideoExportProgress) => void }
): Promise<WhiteboardShareResult> {
  const { blob, ext } = await exportWhiteboardVideo(lesson, opts);
  const fileName = `${safeFileName(lesson.topic) || "magicly-whiteboard"}-video.${ext}`;
  const file = new File([blob], fileName, { type: blob.type || "video/webm" });
  const shareText = `🎬 شرح "${lesson.topic}" بالرسم والصوت — اتعمل مجانًا على Magicly ✨`;

  const nav = navigator as Navigator & {
    canShare?: (data: ShareData) => boolean;
    share?: (data: ShareData) => Promise<void>;
  };
  const withFiles: ShareData & { files: File[] } = { files: [file], title: lesson.topic, text: shareText };
  if (typeof nav.share === "function" && nav.canShare?.(withFiles)) {
    await nav.share(withFiles);
    return "shared";
  }

  // المتصفح مش بيدعم مشاركة ملفات (ديسكتوب غالبًا) — نحمّل الفيديو ونحاول نتشارك النص لواحد.
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);

  const textOnly: ShareData = { title: lesson.topic, text: shareText };
  if (typeof nav.share === "function" && nav.canShare?.(textOnly)) {
    try {
      await nav.share(textOnly);
    } catch {
      /* المستخدم قفل ورقة المشاركة — التحميل اتم على أي حال */
    }
  }
  return "downloaded";
}
