"use client";

import { useEffect, useRef, useState } from "react";
import { Download, FileText, Pause, Play, SkipBack, SkipForward } from "lucide-react";

export interface PodcastPlayerSegment {
  speaker: "مذيع" | "د. سارة";
  text: string;
  url: string;
  format: "mp3" | "wav";
  provider: "elevenlabs" | "groq";
}

const SPEED_OPTIONS = [1, 1.25, 1.5, 2] as const;

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function PodcastPlayer({
  segments,
  title,
  cost,
}: {
  segments: PodcastPlayerSegment[];
  title: string;
  cost?: { ai: number; tts: number; total: number };
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const speedRef = useRef(speed);

  useEffect(() => {
    speedRef.current = speed;
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
    }
  }, [speed]);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
      audioRef.current = null;
    };
  }, []);

  const playIndex = (nextIndex: number) => {
    const segment = segments[nextIndex];
    if (!segment) return;
    audioRef.current?.pause();
    setIndex(nextIndex);
    setCurrentTime(0);
    setDuration(0);
    setError(null);
    const audio = new Audio(segment.url);
    audio.playbackRate = speedRef.current;
    audioRef.current = audio;
    audio.onloadedmetadata = () => {
      setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
    };
    audio.ontimeupdate = () => {
      setCurrentTime(audio.currentTime);
    };
    audio.onended = () => {
      if (nextIndex + 1 < segments.length) playIndex(nextIndex + 1);
      else setPlaying(false);
    };
    audio.onerror = () => {
      setPlaying(false);
      setError("تعذر تشغيل مقطع الصوت. جرّب تاني.");
    };
    void audio.play().then(() => setPlaying(true)).catch(() => {
      setPlaying(false);
      setError("المتصفح منع التشغيل التلقائي. دوس تشغيل مرة تانية.");
    });
  };

  const toggle = () => {
    if (playing) {
      audioRef.current?.pause();
      setPlaying(false);
      return;
    }
    if (audioRef.current && index < segments.length) {
      audioRef.current.playbackRate = speedRef.current;
      void audioRef.current.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    } else {
      playIndex(0);
    }
  };

  const seek = (nextSeconds: number) => {
    if (!audioRef.current || !Number.isFinite(nextSeconds)) return;
    audioRef.current.currentTime = nextSeconds;
    setCurrentTime(nextSeconds);
  };

  const cycleSpeed = () => {
    const pos = SPEED_OPTIONS.indexOf(speed as (typeof SPEED_OPTIONS)[number]);
    const next = SPEED_OPTIONS[(pos + 1) % SPEED_OPTIONS.length];
    setSpeed(next);
  };

  const downloadTranscript = () => {
    const body = segments.map((s) => `${s.speaker}: ${s.text}`).join("\n\n");
    const safeName = title.replace(/[^\p{L}\p{N}\s_-]+/gu, "").trim() || "podcast";
    const blob = new Blob([`# ${title}\n\n${body}`], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `magicly-${safeName}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (segments.length === 0) return null;
  const current = segments[index] ?? segments[0];

  return (
    <div className="space-y-3 rounded-xl border border-rule bg-paper-3/40 p-3" aria-label={`بودكاست ${title}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="m-0 text-xs font-bold text-ink">🎧 {title}</p>
          <p className="m-0 mt-1 text-[10px] text-ink-soft">
            مقطع <span className="ltr-num">{index + 1}</span> من <span className="ltr-num">{segments.length}</span> · {current.speaker}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            className="btn btn-quiet px-2 py-1 text-xs"
            onClick={() => playIndex(Math.max(0, index - 1))}
            disabled={index === 0}
            aria-label="المقطع السابق"
          >
            <SkipBack size={14} />
          </button>
          <button type="button" className="btn btn-marker px-3 py-1 text-xs" onClick={toggle}>
            {playing ? <Pause size={14} /> : <Play size={14} />}
            <span className="ms-1">{playing ? "إيقاف" : "تشغيل البودكاست"}</span>
          </button>
          <button
            type="button"
            className="btn btn-quiet px-2 py-1 text-xs"
            onClick={() => playIndex(Math.min(segments.length - 1, index + 1))}
            disabled={index >= segments.length - 1}
            aria-label="المقطع التالي"
          >
            <SkipForward size={14} />
          </button>
          <button
            type="button"
            onClick={cycleSpeed}
            title="تغيير سرعة التشغيل"
            aria-label={`سرعة التشغيل ${speed}x`}
            className="rounded-lg border border-rule bg-paper px-2 py-1 text-[11px] font-black text-ink hover:bg-paper-2 ltr-num"
          >
            {speed}x
          </button>
        </div>
      </div>

      {/* شريط التقديم والتأخير */}
      <div className="flex items-center gap-2" dir="ltr">
        <span className="w-9 text-[10px] text-ink-soft ltr-num">{formatTime(currentTime)}</span>
        <input
          type="range"
          min={0}
          max={duration > 0 ? duration : 1}
          step={0.1}
          value={Math.min(currentTime, duration > 0 ? duration : 1)}
          onChange={(e) => seek(Number(e.target.value))}
          disabled={duration <= 0}
          aria-label="شريط تقدم المقطع"
          className="flex-1 accent-[var(--accent)] disabled:opacity-40"
        />
        <span className="w-9 text-right text-[10px] text-ink-soft ltr-num">{formatTime(duration)}</span>
      </div>

      {error ? <p role="alert" className="m-0 text-xs text-redpen">{error}</p> : null}

      <div className="max-h-56 space-y-1 overflow-y-auto" aria-live="polite">
        {segments.map((segment, segmentIndex) => (
          <button
            type="button"
            key={`${segmentIndex}-${segment.url}`}
            onClick={() => playIndex(segmentIndex)}
            className={`w-full rounded-lg px-2 py-1.5 text-right text-xs leading-relaxed transition ${
              segmentIndex === index ? "bg-[var(--panel-tint)] font-semibold text-ink" : "text-ink-soft hover:bg-paper"
            }`}
          >
            <b>{segment.speaker}:</b> {segment.text}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-2">
        <div className="flex items-center gap-1.5">
          <a
            href={current.url}
            download={`magicly-segment-${index + 1}.${current.format}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border border-rule bg-paper px-2 py-1 text-[10px] font-bold text-ink hover:bg-paper-2"
          >
            <Download size={11} aria-hidden />
            تحميل المقطع
          </a>
          <button
            type="button"
            onClick={downloadTranscript}
            className="inline-flex items-center gap-1 rounded-lg border border-rule bg-paper px-2 py-1 text-[10px] font-bold text-ink hover:bg-paper-2"
          >
            <FileText size={11} aria-hidden />
            النص (.md)
          </button>
        </div>

        {cost ? (
          <p className="m-0 text-[10px] text-ink-soft">
            التكلفة الفعلية: <b className="text-ink ltr-num">{cost.total}</b> كريدت
            <span className="mx-1">·</span>
            AI <span className="ltr-num">{cost.ai}</span> + صوت <span className="ltr-num">{cost.tts}</span>
          </p>
        ) : null}
      </div>
    </div>
  );
}
