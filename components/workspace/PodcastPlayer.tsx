"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play, SkipBack, SkipForward } from "lucide-react";

export interface PodcastPlayerSegment {
  speaker: "مذيع" | "د. سارة";
  text: string;
  url: string;
  format: "mp3" | "wav";
  provider: "elevenlabs" | "groq";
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
  const [error, setError] = useState<string | null>(null);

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
    setError(null);
    const audio = new Audio(segment.url);
    audioRef.current = audio;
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
      void audioRef.current.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    } else {
      playIndex(0);
    }
  };

  if (segments.length === 0) return null;
  const current = segments[index] ?? segments[0];
  return (
    <div className="space-y-3 rounded-xl border border-rule bg-paper-3/40 p-3" aria-label={`بودكاست ${title}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="m-0 text-xs font-bold text-ink">🎧 {title}</p>
          <p className="m-0 mt-1 text-[10px] text-ink-soft">
            مقطع {index + 1} من {segments.length} · {current.speaker}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" className="btn btn-quiet px-2 py-1 text-xs" onClick={() => playIndex(Math.max(0, index - 1))} disabled={index === 0} aria-label="المقطع السابق">
            <SkipBack size={14} />
          </button>
          <button type="button" className="btn btn-marker px-3 py-1 text-xs" onClick={toggle}>
            {playing ? <Pause size={14} /> : <Play size={14} />}
            <span className="ms-1">{playing ? "إيقاف" : "تشغيل البودكاست"}</span>
          </button>
          <button type="button" className="btn btn-quiet px-2 py-1 text-xs" onClick={() => playIndex(Math.min(segments.length - 1, index + 1))} disabled={index >= segments.length - 1} aria-label="المقطع التالي">
            <SkipForward size={14} />
          </button>
        </div>
      </div>

      {error ? <p role="alert" className="m-0 text-xs text-redpen">{error}</p> : null}

      <div className="max-h-56 space-y-1 overflow-y-auto" aria-live="polite">
        {segments.map((segment, segmentIndex) => (
          <button
            type="button"
            key={`${segmentIndex}-${segment.url}`}
            onClick={() => playIndex(segmentIndex)}
            className={`w-full rounded-lg px-2 py-1.5 text-right text-xs leading-relaxed transition ${segmentIndex === index ? "bg-[var(--panel-tint)] font-semibold text-ink" : "text-ink-soft hover:bg-paper"}`}
          >
            <b>{segment.speaker}:</b> {segment.text}
          </button>
        ))}
      </div>

      {cost ? (
        <p className="m-0 border-t border-rule pt-2 text-[10px] text-ink-soft">
          التكلفة الفعلية: <b className="text-ink ltr-num">{cost.total}</b> كريدت
          <span className="mx-1">·</span>
          AI <span className="ltr-num">{cost.ai}</span> + صوت <span className="ltr-num">{cost.tts}</span>
        </p>
      ) : null}
    </div>
  );
}
