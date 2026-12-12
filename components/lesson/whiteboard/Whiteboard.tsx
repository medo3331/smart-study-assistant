"use client";

/**
 * Whiteboard — السبورة التفاعلية للشرح المرئي.
 *
 * كل الرسم **دالة في الزمن**: whiteboardStateAt(t) بتحسب الحالة من الصفر
 * كل مرة، فالـ Play/Pause/Seek/Restart كلهم مجرد تغيير t — من غير
 * أنيميشن بيتبني فوق بعض ومفيش حالة بصرية ممكن تبوظ.
 *
 * الوضعان:
 *   • نصي (افتراضي) — الساعة تقدير قراءة من طول النص.
 *   • صوتي (dayId موجود + زر 🔊) — صوت لكل فصل عبر
 *     /api/lesson/whiteboard/audio، وt بيتزامن مع audio.currentTime،
 *     والـ timeline بيبني بالمدد الفعلية المقيسة من الملفات.
 *
 * الرسم اليدوي عبر roughjs (generator → toPaths ⇒ بيانات paths عادية
 * تترندر في React مباشرة — من غير DOM imperative).
 * أنيميشن الرسم التدريجي: pathLength normalization + stroke-dashoffset
 * محسوب من t نفسه (مش CSS animation) — فالـ Seek بيرجّع نفس الإطار بالظبط.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { CSS_SCHEME, labelPosition, roughPathsFor } from "@/lib/lesson/whiteboard/rough-paths";
import {
  ensureChapterAudio,
  measureAudioDuration,
} from "./useWhiteboardAudio";

const INK = CSS_SCHEME.ink;

function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export type WhiteboardProps = {
  lesson: WhiteboardLesson;
  /** الضغط على عنصر مرسوم — للسؤال عنه (دمج UnifiedChat في مرحلة لاحقة). */
  onElementClick?: (draw: DrawElement) => void;
  /** لما يتوفر، زر 🔊 بيشغّل الوضع الصوتي (صوت لكل فصل عبر الـ API). */
  dayId?: string;
};

export function Whiteboard({ lesson, onElementClick, dayId }: WhiteboardProps) {
  /* ── الصوت ── */
  const [audioMode, setAudioMode] = useState(false);
  const [audioPreparing, setAudioPreparing] = useState(false);
  const [audioUrls, setAudioUrls] = useState<(string | null)[] | null>(null);
  const [audioDurations, setAudioDurations] = useState<(number | null)[] | null>(null);
  const [audioMessage, setAudioMessage] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const chapterCursorRef = useRef(0);
  /** nonce — كل seek بيغيّره عشان تأثير بدء الصوت يعيد الضبط. */
  const [seekNonce, setSeekNonce] = useState(0);

  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const lastFrameRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  /** آخر موضع محفوظ — لزر «أكمل من حيث وقفت» (localStorage لكل درس). */
  const [resumeAt, setResumeAt] = useState<number | null>(null);
  const tRef = useRef(0);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  const timeline: WhiteboardTimeline = useMemo(
    () =>
      buildWhiteboardTimeline(lesson, {
        audioDurations: audioDurations ?? undefined,
      }),
    [lesson, audioDurations]
  );

  const state = useMemo(() => whiteboardStateAt(timeline, t), [timeline, t]);

  /* ── الاستكمال من آخر نقطة (localStorage لكل درس) ──
     قراءة التخزين المحلي بعد الماونت مزامنة مقصودة مع نظام خارجي —
     نفس نمط LessonWorkspace (تفضيل المشغّل). */
  useEffect(() => {
    if (!dayId) return;
    try {
      const saved = Number(localStorage.getItem(`magicly:lesson:whiteboard:t:${dayId}`));
      // eslint-disable-next-line react-hooks/set-state-in-effect -- مزامنة مع نظام خارجي (localStorage) بعد الماونت
      if (Number.isFinite(saved) && saved > 3) setResumeAt(saved);
    } catch {
      /* التخزين المحلي غير متاح — من غير استكمال */
    }
  }, [dayId]);

  useEffect(() => {
    if (!dayId) return;
    const key = `magicly:lesson:whiteboard:t:${dayId}`;
    const save = () => {
      try {
        const value = tRef.current;
        // موضع مفيد فقط — بداية ونهاية الدرس مالهمش معنى استكمال.
        if (value > 2 && value < timeline.total - 1) localStorage.setItem(key, String(Math.round(value * 10) / 10));
        else localStorage.removeItem(key);
      } catch {
        /* صامت */
      }
    };
    if (!playing) {
      save();
      return;
    }
    const interval = window.setInterval(save, 5_000);
    return () => {
      window.clearInterval(interval);
      save(); // الإيقاف/التفكيك بيحفظ آخر موضع
    };
  }, [playing, dayId, timeline.total]);

  /* ── تحضير الصوت: توليد/جلب كل الفصول + قياس مددها الفعلية ── */
  const enableAudio = useCallback(async () => {
    if (!dayId || audioPreparing) return;
    setAudioPreparing(true);
    setAudioMessage(null);
    setPlaying(false);
    try {
      const urls: (string | null)[] = [];
      let firstAudioError: string | null = null;
      for (let i = 0; i < lesson.chapters.length; i++) {
        const info = await ensureChapterAudio(dayId, i);
        if (info.ok) urls.push(info.url);
        else {
          urls.push(null);
          firstAudioError = firstAudioError ?? info.error;
        }
      }
      const durations = await Promise.all(urls.map((u) => (u ? measureAudioDuration(u) : null)));
      const anyAudio = urls.some(Boolean);
      if (!anyAudio) {
        setAudioMessage(
          `الصوت مش متاح دلوقتي (${firstAudioError ?? "سبب غير معروف"}) — هنكمل بشرح نصي متزامن.`
        );
        setAudioMode(false);
        return;
      }
      const failed = urls.filter((u, i) => !u || !durations[i]).length;
      setAudioMessage(
        failed > 0 ? `${failed} فصل هيتشغل من غير صوت — باقي الفصول بالصوت.` : null
      );
      setAudioUrls(urls);
      setAudioDurations(durations);
      // الوضع الصوتي بيكمل من نفس الموضع الحالي — مش من الصفر.
      let index = timeline.chapters.findIndex((c) => tRef.current < c.end + 0.0001);
      if (index === -1) index = 0;
      chapterCursorRef.current = index;
      setAudioMode(true);
      setSeekNonce((n) => n + 1);
      setPlaying(true);
    } finally {
      setAudioPreparing(false);
    }
  }, [dayId, audioPreparing, lesson.chapters.length, timeline.chapters]);

  /* ── العنصر الصوتي الواحد — ينظف مع التفكيك ── */
  useEffect(() => {
    const audio = new Audio();
    audio.preload = "auto";
    audioRef.current = audio;
    return () => {
      audio.pause();
      audio.removeAttribute("src");
      audioRef.current = null;
    };
  }, []);

  /* ── بدء/استئناف صوت الفصل الحالي (audio mode) ── */
  useEffect(() => {
    const audio = audioRef.current;
    if (!playing || !audioMode || !audioUrls || !audio) return;
    const index = chapterCursorRef.current;
    const chapter = timeline.chapters[index];
    const url = audioUrls[index];
    if (!chapter || !url) {
      setPlaying(false);
      return;
    }
    const offset = Math.min(
      Math.max(0, t - chapter.start),
      Math.max(0.05, chapter.end - chapter.start - 0.05)
    );
    if (audio.getAttribute("data-src") !== url) {
      audio.setAttribute("data-src", url);
      audio.src = url;
    }
    const seekAndPlay = () => {
      try {
        audio.currentTime = offset;
      } catch {
        /* ميتا لسه — المتصفح هيظبطها */
      }
      audio.play().catch(() => {
        setPlaying(false);
        setAudioMessage("المتصفح منع تشغيل الصوت تلقائيًا — دوس ▶ تاني.");
      });
    };
    if (audio.readyState >= (audio.HAVE_METADATA ?? 1)) seekAndPlay();
    else audio.addEventListener("loadedmetadata", seekAndPlay, { once: true });
    return () => audio.removeEventListener("loadedmetadata", seekAndPlay);
    // t مقصود مش في الـ deps — الضبط بيحصل عند بدء الفصل/الـ seek (seekNonce) بس.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, audioMode, audioUrls, timeline, seekNonce]);

  /* ── الساعة: audio mode بيتزامن مع audio.currentTime / نصي بالـ delta ── */
  useEffect(() => {
    if (!playing) {
      lastFrameRef.current = null;
      audioRef.current?.pause();
      return;
    }
    const audio = audioRef.current;
    const audioActive = audioMode && audioUrls && audio;

    const tick = (now: number) => {
      if (audioActive && audio) {
        const index = chapterCursorRef.current;
        const chapter = timeline.chapters[index];
        if (chapter) {
          setT(chapter.start + audio.currentTime);
          const chapterDuration = audioDurations?.[index];
          const ended = audio.ended || (typeof chapterDuration === "number" && audio.currentTime >= chapterDuration - 0.03);
          if (ended) {
            const nextIndex = index + 1;
            const nextChapter = timeline.chapters[nextIndex];
            const nextUrl = audioUrls[nextIndex] ?? null;
            if (nextChapter && nextUrl) {
              chapterCursorRef.current = nextIndex;
              setT(nextChapter.start);
              audio.setAttribute("data-src", nextUrl);
              audio.src = nextUrl;
              audio.play().catch(() => {
                setPlaying(false);
                setAudioMessage("المتصفح منع تشغيل الصوت — دوس ▶ تاني.");
              });
            } else {
              setPlaying(false);
              setT(timeline.total);
              return;
            }
          }
        }
      } else {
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
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [playing, audioMode, audioUrls, audioDurations, timeline]);

  /* ── Seek — نصي: تغيير t مباشر / صوتي: تغيير الفصل + nonce ── */
  const seek = useCallback(
    (value: number) => {
      const target = Math.min(timeline.total, Math.max(0, value));
      if (audioMode && audioUrls) {
        let index = timeline.chapters.findIndex((c) => target < c.end + 0.0001);
        if (index === -1) index = timeline.chapters.length - 1;
        chapterCursorRef.current = index;
        setT(target);
        setSeekNonce((n) => n + 1);
      } else {
        setT(target);
      }
    },
    [timeline, audioMode, audioUrls]
  );

  const restart = useCallback(() => {
    chapterCursorRef.current = 0;
    seek(0);
    setPlaying(true);
  }, [seek]);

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
      <div className="relative w-full overflow-hidden rounded-xl border border-[var(--wb-bg-edge)] bg-[var(--wb-bg)]">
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
        {state.narration ?? "—"}
      </p>

      {/* رسائل الصوت */}
      {(audioPreparing || audioMessage) && (
        <p className="rounded-lg border border-dashed px-3 py-1.5 text-xs text-muted-foreground" aria-live="polite">
          {audioPreparing ? "🎤 بنجهز صوت الشرح…" : audioMessage}
        </p>
      )}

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
        {dayId && !audioMode && (
          <button
            type="button"
            onClick={enableAudio}
            disabled={audioPreparing}
            className="rounded-lg border px-3 py-1.5 text-sm disabled:opacity-50"
            aria-label="تشغيل بالصوت"
          >
            🔊 صوت
          </button>
        )}
        {resumeAt !== null && t < 1 && !playing && (
          <button
            type="button"
            onClick={() => {
              seek(resumeAt);
              setPlaying(true);
            }}
            className="rounded-lg border px-3 py-1.5 text-sm"
            title="آخر موضع اتوقفت عنده"
          >
            ↩️ أكمل من {formatTime(resumeAt)}
          </button>
        )}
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
              {audioUrls?.[i] ? "🔊 " : ""}
              {chapter.source === "lecture" ? "🎙️ " : chapter.source === "files" ? "📎 " : ""}
              {i + 1}. {chapter.title}
            </button>
          ))}
        </div>
      )}
      {timeline.chapters.some((c) => c.source) && (
        <p className="text-[11px] text-muted-foreground">🎙️ من المحاضرة · 📎 من ملفاتك</p>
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
  const paths = roughPathsFor(draw, index, CSS_SCHEME);

  const handleClick = onClick ? () => onClick(draw) : undefined;
  const interactive = Boolean(onClick);

  /* ✍️ الكلام بيتكتب بالقلم — clip rect بييكشف النص تدريجيًا من اليمين
     (اتجاه العربي) بدل ظهوره فجأة. محسوب من t نفسه فالـ Seek بيستنسخه. */
  const fontSize = draw.kind === "text" ? draw.size ?? 30 : 27;
  const revealText = draw.kind === "text" ? draw.text : draw.label ?? "";
  const textWidth = Math.min(WHITEBOARD_W - 20, revealText.length * fontSize * 0.62 + 16);
  const center = draw.kind === "text" ? { x: draw.x, y: draw.y } : labelPosition(draw);
  const clipId = `wb-pen-${index}`;
  const clipX = center ? center.x + textWidth / 2 - textWidth * reveal : 0;

  const dashProps =
    reveal < 1
      ? ({ pathLength: 100, strokeDasharray: 100, strokeDashoffset: 100 * (1 - reveal) } as const)
      : ({ pathLength: undefined } as const);

  return (
    <g
      onClick={handleClick}
      className={interactive ? "wb-el" : undefined}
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
      {draw.kind !== "text" && draw.label && center && (
        <>
          <defs>
            <clipPath id={clipId}>
              <rect x={clipX} y={center.y - fontSize} width={textWidth * reveal + 2} height={fontSize * 2.2} />
            </clipPath>
          </defs>
          <text
            x={center.x}
            y={center.y}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={fontSize}
            fontWeight={700}
            fill={INK}
            clipPath={reveal < 1 ? `url(#${clipId})` : undefined}
            style={{ direction: "rtl" }}
          >
            {draw.label}
          </text>
        </>
      )}
      {draw.kind === "text" && (
        <>
          <defs>
            <clipPath id={clipId}>
              <rect x={clipX} y={draw.y - fontSize} width={textWidth * reveal + 2} height={fontSize * 2.2} />
            </clipPath>
          </defs>
          <text
            x={draw.x}
            y={draw.y}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={fontSize}
            fontWeight={700}
            fill={INK}
            clipPath={reveal < 1 ? `url(#${clipId})` : undefined}
            style={{ direction: "rtl" }}
          >
            {draw.text}
          </text>
        </>
      )}
    </g>
  );
}
