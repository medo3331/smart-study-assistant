"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { cn } from "@/lib/cn";
import { useQuranAudio } from "@/hooks/useQuranAudio";
import { useReciters } from "@/hooks/useReciters";
import { useAudio } from "@/components/audio/AudioProvider";
import { SURAH_NAMES } from "@/app/dashboard/components/audio-library";
import { GlassCard } from "@/components/ui/GlassCard";
import { IconBadge } from "@/components/ui/IconBadge";
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
  ChevronUp,
  Loader2,
  AlertCircle,
  BookOpen,
} from "lucide-react";

/**
 * Quran Audio Player — sticky bottom player.
 *
 * - Compact on mobile (bottom-safe, respects safe-area insets)
 * - Full-width on desktop
 * - Always renders when a track is loaded (audioContext !== idle)
 * - Collapses to a mini-bar when not expanded
 * - ONE player — powered by the shared QuranAudioContext
 *
 * States handled: loading, playing, paused, error, unavailable.
 */
export function QuranAudioPlayer() {
  const {
    state: audioState,
    currentSurahId,
    currentReciterId,
    currentStyle,
    currentTime,
    duration,
    progress,
    volume,
    error,
    pause,
    resume,
    nextSurah,
    prevSurah,
    seek,
    setVolume,
    setStyle,
  } = useQuranAudio();

  const { reciters, selectedReciter } = useReciters();
  // حالة مشغّل المكتبة الصوتية (FloatingAudioPlayer) — بنستخدمها بس عشان
  // نتزحزح لفوق لما الاتنين شغّالين بدل ما يتغطّوا على بعض (شوف التعليق
  // في app/layout.tsx). مش بنقرا أي حاجة تانية منه.
  const { activeTrack: libraryTrack } = useAudio();
  const reduceMotion = useReducedMotion();
  const [expanded, setExpanded] = useState(false);
  // في صفحات العبادات على الموبايل فيه شريط تنقّل سفلي ثابت (WorshipMobileNav)
  // — المشغّل بيتزحزح فوقه بدل ما يتغطّوا (بعد الحساب: md يرجّع للأسفل).
  const pathname = usePathname();
  const mobileNavOffset = (pathname ?? "").startsWith("/worship");
  // الإغلاق بـ X = إيقاف + إخفاء. تراك جديد بيرجّع المشغّل لوحده.
  const [dismissed, setDismissed] = useState(false);
  const trackKey = currentReciterId
    ? `${currentReciterId}-${currentSurahId}`
    : null;
  // إعادة إظهار المشغّل عند تغيّر التراك — ضبط أثناء الرندر (نمط React الموصى به بدل setState داخل الـeffect)
  const [prevTrackKey, setPrevTrackKey] = useState(trackKey);
  if (prevTrackKey !== trackKey) {
    setPrevTrackKey(trackKey);
    setDismissed(false);
  }

  const handleClose = () => {
    // الإغلاق بيفصل الصوت فعلاً: إيقاف + إخفاء — مش إخفاء بس.
    pause();
    setDismissed(true);
  };

  // Don't render anything in idle state.
  if (audioState === "idle" || dismissed || !currentSurahId || !currentReciterId) {
    return null;
  }

  const reciter =
    reciters.find((r) => r.id === currentReciterId) || selectedReciter;

  const getSurahName = (id: number): string =>
    SURAH_NAMES[id - 1] || `سورة ${id}`;

  const formatTime = (seconds: number): string => {
    if (!isFinite(seconds) || seconds < 0) return "00:00";
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  };

  const isPlaying = audioState === "playing";
  const isLoading = audioState === "loading";
  const isError = audioState === "error";
  const isUnavailable = audioState === "unavailable";

  // سطر الرواية حسب الأداء الحالي — المجود بياخد وصفه الخاص.
  const rewayaLine =
    currentStyle === "mujawwad"
      ? "حفص عن عاصم — مجوّد"
      : reciter?.rewaya || "";
  // المجود متاح للقارئ الحالي؟ لو لأ، زرار التبديل بيتقفل مع توضيح.
  const mujawwadAvailable = Boolean(reciter?.mujawwadServer);
  const styleDisabled =
    currentStyle === "murattal" && !mujawwadAvailable;

  const handlePlayPause = () => {
    if (isPlaying) {
      pause();
    } else if (audioState === "paused") {
      resume();
    }
  };

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const pct = x / rect.width;
    const newTime = pct * (duration || 0);
    seek(newTime);
  };

  return (
    <AnimatePresence>
      <motion.div
        layout={reduceMotion ? false : undefined}
        initial={{ y: 100, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 100, opacity: 0 }}
        transition={{ type: "spring", stiffness: 300, damping: 30 }}
        className={cn(
          "fixed inset-x-0 z-40 pb-[env(safe-area-inset-bottom,0px)]",
          // لما فيه تراك من المكتبة الصوتية شغّال (مشغّل عائم تاني في
          // الأسفل)، نتزحزح لفوق عشان ميتغطّوش على بعض.
          // وفي صفحات العبادات على الموبايل، فوق شريط التنقّل السفلي.
          libraryTrack
            ? mobileNavOffset
              ? "bottom-[10.25rem] md:bottom-24"
              : "bottom-24"
            : mobileNavOffset
              ? "bottom-[4.5rem] md:bottom-0"
              : "bottom-0",
          expanded ? "p-4" : "p-2"
        )}
      >
        <GlassCard
          className={cn(
            "mx-auto w-full max-w-5xl border-[var(--line)] shadow-[0_-8px_30px_rgba(0,0,0,0.4)]",
            expanded ? "p-4" : "p-2"
          )}
        >
          {/* Error / Unavailable state */}
          {isError && (
            <motion.div
              className="flex items-center gap-3 text-[var(--warning)]"
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
            >
              <AlertCircle size={20} />
              <span className="text-sm">{error || "خطأ في التشغيل"}</span>
            </motion.div>
          )}

          {!isError && !isUnavailable && (
            <>
              {/* Collapsed mini-bar */}
              {!expanded && (
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => setExpanded(true)}
                    className="flex-shrink-0"
                    aria-label="توسيع المشغل"
                  >
                    <ChevronUp size={18} className="text-[var(--text-muted)]" />
                  </button>

                  <div className="flex-shrink-0">
                    <IconBadge
                      icon={BookOpen}
                      color="text-[var(--success-ink)]"
                      bg="bg-[var(--success-ink)]/15"
                      size={40}
                    />
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-[var(--white)] truncate">
                      {reciter?.arabicName || "القرآن الكريم"}
                    </p>
                    <p className="text-xs text-[var(--text-muted)]">
                      سورة {getSurahName(currentSurahId)}
                    </p>
                  </div>

                  <div className="flex flex-shrink-0 items-center gap-2">
                    {isLoading ? (
                      <Loader2 size={20} className="text-[var(--text-muted)] animate-spin" />
                    ) : isPlaying ? (
                      <Pause size={20} onClick={pause} className="cursor-pointer text-[var(--success-ink)]" />
                    ) : (
                      <Play size={20} onClick={handlePlayPause} className="cursor-pointer text-[var(--success-ink)]" />
                    )}
                    {/* إغلاق سريع من الشريط المصغّر — نفس سلوك الـ X الموسّع. */}
                    <button
                      onClick={handleClose}
                      className="text-[var(--text-muted)] hover:text-[var(--white)]"
                      aria-label="إغلاق المشغل"
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>
              )}

              {/* Expanded player */}
              {expanded && (
                <div className="flex flex-col gap-3">
                  {/* Header row */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3 min-w-0">
                      <IconBadge
                        icon={BookOpen}
                        color="text-[var(--success-ink)]"
                        bg="bg-[var(--success-ink)]/15"
                        size={44}
                      />
                      <div className="min-w-0">
                        <p className="font-bold text-[var(--white)]">
                          {getSurahName(currentSurahId)}
                        </p>
                        <p className="text-sm text-[var(--text-muted)] truncate">
                          {reciter?.arabicName || "مقصور"}
                          {rewayaLine && ` • ${rewayaLine}`}
                        </p>
                      </div>
                    </div>

                    <button
                      onClick={() => setExpanded(false)}
                      className="flex-shrink-0 text-[var(--text-muted)] hover:text-[var(--white)]"
                      aria-label="طي المشغل"
                    >
                      <ChevronUp size={20} />
                    </button>
                  </div>

                  {/* مبدّل الأداء السريع: مرتل / مجوّد — التبديل بيبدّل الملف
                      ويبدأ من أول السورة (شوف setStyle في useQuranAudio). */}
                  <div
                    className="flex items-center gap-1 mx-auto w-fit rounded-xl bg-[var(--tag-bg)] border border-[var(--line)] p-1"
                    role="radiogroup"
                    aria-label="أداء التلاوة"
                  >
                    {(
                      [
                        ["murattal", "مرتل"],
                        ["mujawwad", "مجوّد"],
                      ] as Array<["murattal" | "mujawwad", string]>
                    ).map(([style, label]) => {
                      const active = currentStyle === style;
                      const disabled =
                        style === "mujawwad" && styleDisabled;
                      return (
                        <button
                          key={style}
                          role="radio"
                          aria-checked={active}
                          disabled={disabled}
                          title={
                            disabled
                              ? "المجوّد مش متاح للقارئ ده"
                              : undefined
                          }
                          onClick={() => setStyle(style)}
                          className={cn(
                            "rounded-lg px-4 py-1 text-xs font-medium transition-colors",
                            active
                              ? "bg-[var(--success)]/20 text-[var(--success-ink)]"
                              : "text-[var(--text-muted)] hover:text-[var(--white)]",
                            disabled &&
                              "opacity-40 cursor-not-allowed hover:text-[var(--text-muted)]"
                          )}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Progress bar */}
                  <div
                    className="relative h-1.5 cursor-pointer rounded-full bg-[var(--bar-track)] overflow-hidden"
                    onClick={handleSeek}
                  >
                    <div
                      className="absolute inset-0 h-full bg-[var(--tag-bg)] rounded-full"
                      style={{ width: `${progress * 100}%` }}
                    >
                      <motion.div
                        className="h-full bg-gradient-to-r from-[var(--success)] to-[var(--success-ink)] rounded-full"
                        style={{ width: `${progress * 100}%` }}
                        layout={reduceMotion ? false : undefined}
                      />
                    </div>
                  </div>

                  {/* Time + volume row */}
                  <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                    <span className="font-mono">{formatTime(currentTime)}</span>
                    <span className="font-mono">{formatTime(duration)}</span>
                  </div>

                  {/* Controls row */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => {
                          if (volume < 0.01) setVolume(0.5);
                          else setVolume(0);
                        }}
                        className="p-2 text-[var(--text-muted)] hover:text-[var(--white)]"
                        aria-label={volume < 0.01 ? "تشغيل الصوت" : "كتم الصوت"}
                      >
                        {volume < 0.01 ? <VolumeX size={18} /> : <Volume2 size={18} />}
                      </button>

                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={volume}
                        onChange={(e) => setVolume(parseFloat(e.target.value))}
                        className="w-20 accent-[var(--success)]"
                        aria-label="مستوى الصوت"
                      />
                    </div>

                    <div className="flex items-center gap-4">
                      <button
                        onClick={prevSurah}
                        disabled={currentSurahId <= 1}
                        className={cn(
                          "p-2 text-[var(--text-muted)] hover:text-[var(--white)] disabled:opacity-30"
                        )}
                        aria-label="السورة السابقة"
                      >
                        <SkipBack size={20} />
                      </button>

                      {isLoading ? (
                        <Loader2 size={22} className="animate-spin text-[var(--success)]" />
                      ) : (
                        <button
                          onClick={handlePlayPause}
                          className={cn(
                            "flex h-10 w-10 items-center justify-center rounded-full transition-colors",
                            isPlaying
                              ? "bg-[var(--success)]/15 text-[var(--success-ink)]"
                              : "bg-[var(--success)] text-[var(--on-accent)] hover:bg-[var(--success-hover)]"
                          )}
                          aria-label={isPlaying ? "إيقاف" : "تشغيل"}
                        >
                          {isPlaying ? <Pause size={20} /> : <Play size={18} />}
                        </button>
                      )}

                      <button
                        onClick={nextSurah}
                        disabled={currentSurahId >= 114}
                        className={cn(
                          "p-2 text-[var(--text-muted)] hover:text-[var(--white)] disabled:opacity-30"
                        )}
                        aria-label="السورة التالية"
                      >
                        <SkipForward size={20} />
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={handleClose}
                        className="text-xs text-[var(--text-muted)] hover:text-[var(--white)]"
                        aria-label="إغلاق المشغل"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </GlassCard>
      </motion.div>
    </AnimatePresence>
  );
}
