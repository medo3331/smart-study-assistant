"use client";

/**
 * Whiteboard — السبورة التفاعلية للشرح المرئي.
 *
 * كل الرسم **دالة في الزمن**: whiteboardStateAt(t) بتحسب الحالة من الصفر
 * كل مرة، فالـ Play/Pause/Seek/Restart كلهم مجرد تغيير t — من غير
 * أنيميشن بيتبني فوق بعض ومفيش حالة بصرية ممكن تبوظ.
 *
 * الرسم اليدوي عبر roughjs (generator → toPaths ⇒ بيانات paths عادية
 * تترندر في React مباشرة — من غير DOM imperative).
 * أنيميشن الرسم التدريجي: pathLength normalization + stroke-dashoffset
 * محسوب من t نفسه (مش CSS animation) — فالـ Seek بيرجّع نفس الإطار بالظبط.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import rough from "roughjs/bin/rough";
import {
  WHITEBOARD_H,
  WHITEBOARD_W,
  type DrawElement,
  type WhiteboardLesson,
} from "@/lib/lesson/whiteboard/types";
import {
  buildWhiteboardTimeline,
  whiteboardStateAt,
  type TimedDraw,
  type WhiteboardTimeline,
} from "@/lib/lesson/whiteboard/timeline";

/** ألوان الطباشير — باردة وقابلة للقراءة على خلفية فاتحة وغامقة. */
const INK = "var(--wb-ink, #334155)";
const ACCENT = "var(--wb-accent, #6366f1)";

type PathInfo = { d: string; stroke: string; strokeWidth: number | undefined; fill?: string };

/** كاش paths لكل عنصر — الـ seed ثابت لكل عنصر فالرسم مستقر بين الفريمات. */
const pathsCache = new WeakMap<DrawElement, PathInfo[]>();

function roughPathsFor(draw: DrawElement, index: number): PathInfo[] {
  const cached = pathsCache.get(draw);
  if (cached) return cached;
  const gen = rough.generator();
  const seed = (index + 1) * 1013;
  const options = { seed, roughness: 1.4, bowing: 1.2, stroke: INK, strokeWidth: 2.4 } as const;
  const fillOptions = { ...options, fillStyle: "hachure", fill: ACCENT, fillWeight: 0.9, hachureGap: 7 } as const;

  let drawable;
  switch (draw.kind) {
    case "rect":
      drawable = gen.rectangle(draw.x, draw.y, draw.w, draw.h, draw.label ? fillOptions : options);
      break;
    case "ellipse":
      drawable = gen.ellipse(draw.cx, draw.cy, draw.rx * 2, draw.ry * 2, draw.label ? fillOptions : options);
      break;
    case "arrow":
      drawable = gen.linearPath(
        [
          [draw.x1, draw.y1],
          [draw.x2, draw.y2],
        ],
        { ...options, stroke: ACCENT, strokeWidth: 2.6 }
      );
      break;
    case "line":
      drawable = gen.line(draw.x1, draw.y1, draw.x2, draw.y2, options);
      break;
    case "text":
      return [];
  }
  const paths = drawable ? (gen.toPaths(drawable) as PathInfo[]) : [];
  pathsCache.set(draw, paths);
  return paths;
}

function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export type WhiteboardProps = {
  lesson: WhiteboardLesson;
  /** الضغط على عنصر مرسوم — للسؤال عنه (دمج UnifiedChat في مرحلة لاحقة). */
  onElementClick?: (draw: DrawElement) => void;
};

export function Whiteboard({ lesson, onElementClick }: WhiteboardProps) {
  const timeline: WhiteboardTimeline = useMemo(() => buildWhiteboardTimeline(lesson), [lesson]);

  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number | null>(null);

  // حلقة التشغيل — rAF بيحدّث t والرسم كله بيتحسب منه.
  useEffect(() => {
    if (!playing) {
      lastFrameRef.current = null;
      return;
    }
    const tick = (now: number) => {
      const last = lastFrameRef.current ?? now;
      lastFrameRef.current = now;
      setT((prev) => {
        const next = prev + (now - last) / 1000;
        if (next >= timeline.total) {
          setPlaying(false);
          return timeline.total;
        }
        return next;
      });
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [playing, timeline.total]);

  const state = useMemo(() => whiteboardStateAt(timeline, t), [timeline, t]);

  const seek = useCallback(
    (value: number) => {
      setT(Math.min(timeline.total, Math.max(0, value)));
    },
    [timeline.total]
  );

  const restart = useCallback(() => {
    seek(0);
    setPlaying(true);
  }, [seek]);

  // عنصر بيتكلم عنه الكلام *دلوقتي* — بس بلا تقدم الرسم (عشان لا تكرر).
  const narration = state.narration;

  const handleKey = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key === " ") {
        event.preventDefault();
        setPlaying((p) => !p);
      } else if (event.key === "ArrowRight") seek(t - 5); // RTL: يمين = رجوع
      else if (event.key === "ArrowLeft") seek(t + 5);
    },
    [seek, t]
  );

  return (
    <div
      dir="rtl"
      className="flex w-full flex-col gap-3"
      role="region"
      aria-label={`الشرح المرئي: ${lesson.topic}`}
      tabIndex={0}
      onKeyDown={handleKey}
    >
      {/* البورد */}
      <div className="relative w-full overflow-hidden rounded-xl border bg-[var(--wb-bg,#fafaf7)] dark:bg-[var(--wb-bg-dark,#1e293b)]">
        <svg
          viewBox={`0 0 ${WHITEBOARD_W} ${WHITEBOARD_H}`}
          className="block w-full"
          style={{ aspectRatio: `${WHITEBOARD_W} / ${WHITEBOARD_H}` }}
        >
          {state.visible.map((td, i) => (
            <WhiteboardElement
              key={`${td.start}-${i}`}
              timed={td}
              t={t}
              index={i}
              onClick={onElementClick}
            />
          ))}
        </svg>
      </div>

      {/* التعليق الحالي */}
      <p
        aria-live="polite"
        className="min-h-[2.5rem] rounded-lg bg-muted px-4 py-2 text-sm leading-relaxed text-foreground/90"
      >
        {narration ?? "—"}
      </p>

      {/* التحكم */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => (t >= timeline.total ? restart() : setPlaying((p) => !p))}
          className="rounded-lg bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground"
          aria-label={playing ? "إيقاف مؤقت" : "تشغيل"}
        >
          {playing ? "⏸ إيقاف" : t >= timeline.total ? "↻ إعادة" : "▶ تشغيل"}
        </button>
        <button
          type="button"
          onClick={restart}
          className="rounded-lg border px-3 py-1.5 text-sm"
          aria-label="إعادة من البداية"
        >
          ↻
        </button>
        <input
          type="range"
          min={0}
          max={Math.max(1, Math.round(timeline.total * 10)) / 10}
          step={0.1}
          value={Math.round(t * 10) / 10}
          onChange={(e) => seek(Number(e.target.value))}
          className="min-w-[8rem] flex-1"
          aria-label="شريط التقدم"
        />
        <span className="text-xs tabular-nums text-muted-foreground" dir="ltr">
          {formatTime(t)} / {formatTime(timeline.total)}
        </span>
      </div>

      {/* الفصول — قفز مباشر */}
      {timeline.chapters.length > 1 && (
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="فصول الشرح">
          {timeline.chapters.map((chapter, i) => (
            <button
              key={i}
              type="button"
              role="tab"
              aria-selected={i === state.chapterIndex}
              onClick={() => seek(chapter.start + 0.01)}
              className={`rounded-full px-3 py-1 text-xs transition-colors ${
                i === state.chapterIndex
                  ? "bg-primary text-primary-foreground"
                  : "border text-muted-foreground hover:bg-muted"
              }`}
            >
              {i + 1}. {chapter.title}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ───────────────────── عنصر واحد ───────────────────── */

function WhiteboardElement({
  timed,
  t,
  index,
  onClick,
}: {
  timed: TimedDraw;
  t: number;
  index: number;
  onClick?: (draw: DrawElement) => void;
}) {
  const { draw } = timed;
  // نسبة اكتمال الرسم — محسوبة من t مش CSS، فالـ Seek بيستنسخ الإطار بالظبط.
  const reveal = Math.min(1, Math.max(0, (t - timed.start) / Math.max(0.1, timed.drawnAt - timed.start)));
  const paths = roughPathsFor(draw, index);

  const handleClick = onClick ? () => onClick(draw) : undefined;
  const interactive = Boolean(onClick);

  const dashProps =
    reveal < 1
      ? ({ pathLength: 100, strokeDasharray: 100, strokeDashoffset: 100 * (1 - reveal) } as const)
      : ({ pathLength: undefined } as const);

  return (
    <g
      onClick={handleClick}
      style={{ cursor: interactive ? "pointer" : undefined, opacity: reveal < 1 ? Math.min(1, 0.35 + reveal) : 1 }}
    >
      {paths.map((path, i) => (
        <path
          key={i}
          d={path.d}
          fill="none"
          stroke={path.stroke}
          strokeWidth={path.strokeWidth ?? 2}
          strokeLinecap="round"
          {...dashProps}
        />
      ))}
      {/* fill hachure بيتكشف بعد اكتمال الحد */}
      {paths
        .filter((p) => p.fill)
        .map((path, i) => (
          <path key={`f${i}`} d={path.d} fill="none" stroke={path.fill} strokeWidth={1} opacity={reveal < 1 ? 0 : 1} />
        ))}
      {draw.kind !== "text" && draw.label && (
        <text
          x={labelX(draw)}
          y={labelY(draw)}
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={22}
          fontWeight={600}
          fill={INK}
          opacity={reveal}
          style={{ direction: "rtl" }}
        >
          {draw.label}
        </text>
      )}
      {draw.kind === "text" && (
        <text
          x={draw.x}
          y={draw.y}
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={draw.size ?? 24}
          fontWeight={600}
          fill={INK}
          opacity={reveal}
          style={{ direction: "rtl" }}
        >
          {draw.text}
        </text>
      )}
    </g>
  );
}

function labelX(draw: DrawElement): number {
  switch (draw.kind) {
    case "rect":
      return draw.x + draw.w / 2;
    case "ellipse":
      return draw.cx;
    default:
      return 0;
  }
}

function labelY(draw: DrawElement): number {
  switch (draw.kind) {
    case "rect":
      return draw.y + draw.h / 2;
    case "ellipse":
      return draw.cy;
    default:
      return 0;
  }
}
