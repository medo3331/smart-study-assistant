"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";

interface EmergencyFocusModeProps {
  /** رابط صوت الطوارئ — يوضع داخل public/sounds/emergency-siren.mp3 */
  soundSrc?: string;
  /** اسم المهمة/المحطة الحالية اللي لازم الطالب يركّز فيها */
  currentTaskTitle?: string;
  /** رابط فتح المحطة الحالية مباشرة */
  currentTaskHref?: string;
}

export function EmergencyFocusMode({
  soundSrc = "/sounds/emergency-siren.mp3",
  currentTaskTitle,
  currentTaskHref,
}: EmergencyFocusModeProps) {
  const [active, setActive] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(25 * 60);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [active]);

  const triggerEmergency = () => {
    setSecondsLeft(25 * 60);
    setActive(true);
    try {
      const audio = audioRef.current ?? new Audio(soundSrc);
      audioRef.current = audio;
      audio.currentTime = 0;
      audio.volume = 0.85;
      void audio.play().catch(() => {
        // لو المتصفح منع الصوت أو الملف لسه ما اتضافش — نكمّل مود الطوارئ البصري عادي
      });
    } catch {
      // تجاهل أخطاء الصوت بهدوء
    }
  };

  const exitEmergency = () => {
    setActive(false);
    try {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }
    } catch {
      // تجاهل
    }
  };

  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const secs = String(secondsLeft % 60).padStart(2, "0");

  return (
    <>
      {/* زرار الطوارئ البارز */}
      <button
        type="button"
        onClick={triggerEmergency}
        className="inline-flex items-center gap-2 rounded-xl border-2 border-red-500/70 bg-red-600 px-4 py-2 text-xs font-extrabold text-white shadow-[0_0_18px_rgba(220,38,38,0.45)] transition hover:scale-[1.03] hover:bg-red-500"
      >
        <span className="animate-pulse" aria-hidden>
          🚨
        </span>
        <span>زرار الطوارئ — مود التركيز</span>
      </button>

      {/* شاشة وضع الطوارئ والتركيز الكامل */}
      <AnimatePresence>
        {active && (
          <motion.div
            key="emergency-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex flex-col items-center justify-center overflow-hidden bg-[#120303] p-6 text-center text-white"
            role="dialog"
            aria-modal="true"
            aria-label="وضع الطوارئ والتركيز الكامل"
          >
            {/* وميض إنذار أحمر ناعم في الخلفية */}
            <motion.div
              className="pointer-events-none absolute inset-0 bg-red-600/35"
              animate={{ opacity: [0.05, 0.55, 0.08, 0.45, 0.05] }}
              transition={{ repeat: Infinity, duration: 1.6, ease: "easeInOut" }}
            />
            <motion.div
              className="pointer-events-none absolute inset-4 rounded-3xl border-4 border-red-500/80"
              animate={{ opacity: [0.25, 1, 0.25] }}
              transition={{ repeat: Infinity, duration: 1.1 }}
            />

            {/* المحتوى */}
            <div className="relative z-10 flex max-w-lg flex-col items-center gap-6">
              <motion.span
                className="inline-flex items-center gap-2 rounded-full border border-red-400/60 bg-red-500/20 px-4 py-1.5 text-xs font-extrabold tracking-wide text-red-200"
                animate={{ scale: [1, 1.06, 1] }}
                transition={{ repeat: Infinity, duration: 1.2 }}
              >
                🚨 حالة طوارئ — وضع التركيز الكامل مفعّل
              </motion.span>

              <div>
                <p className="font-display text-6xl font-black tracking-widest text-white drop-shadow-[0_0_24px_rgba(239,68,68,0.8)] sm:text-7xl ltr-num">
                  {mins}:{secs}
                </p>
                <p className="mt-2 text-sm font-bold text-red-200/90">
                  ممنوع أي تشتيت دلوقتي — قفلنا كل حاجة جنبك عشان تلحق!
                </p>
              </div>

              {currentTaskTitle && (
                <div className="w-full rounded-2xl border border-red-400/40 bg-black/50 p-4 backdrop-blur-sm">
                  <p className="mono text-[11px] font-bold text-red-300">مهمتك الوحيدة دلوقتي</p>
                  <p className="mt-1 text-base font-extrabold text-white">{currentTaskTitle}</p>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-center gap-3">
                {currentTaskHref && (
                  <a
                    href={currentTaskHref}
                    onClick={exitEmergency}
                    className="rounded-2xl bg-red-600 px-6 py-3 text-sm font-extrabold text-white shadow-[0_0_24px_rgba(220,38,38,0.6)] transition hover:bg-red-500"
                  >
                    ادخل المحطة فوراً ⚡
                  </a>
                )}
                <button
                  type="button"
                  onClick={exitEmergency}
                  className="rounded-2xl border border-white/30 bg-white/10 px-6 py-3 text-sm font-bold text-white transition hover:bg-white/20"
                >
                  إنهاء وضع الطوارئ
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
