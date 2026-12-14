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
  drawBounds,
  type TimedDraw,
  type WhiteboardTimeline,
} from "@/lib/lesson/whiteboard/timeline";
import { CSS_SCHEME, labelPosition, roughPathsFor } from "@/lib/lesson/whiteboard/rough-paths";
import { layoutWhiteboardLesson } from "@/lib/lesson/whiteboard/layout";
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
  /** إزاحة صريحة لبدء صوت الفصل (seek/انتقال) — null = حسب t الحالي. */
  const pendingOffsetRef = useRef<number | null>(null);
  /** نسخ مرجعية للروابط والمدد — التأثيرات بتقرأها من غير ما تعيد التشغيل. */
  const audioUrlsRef = useRef<(string | null)[] | null>(null);
  /** جربنا نبدأ بالصوت تلقائيًا قبل كده؟ (مرة واحدة — بعدها يدوي بـ 🔊) */
  const autoAudioTriedRef = useRef(false);
  const [autoAudioTried, setAutoAudioTried] = useState(false);
  /** nonce — كل seek بيغيّره عشان تأثير بدء الصوت يعيد الضبط. */
  const [seekNonce, setSeekNonce] = useState(0);
  /**
   * 🗣️ صوت المتصفح (Web Speech) — آخر احتياطي لو فشل الـAPI تمامًا.
   * الفصل بيتنطق محليًا والتوقيت نصي (تقدير القراءة) — مزامنة تقريبية
   * بس الصوت دايمًا موجود. ref للتزامن مع ساعة التشغيل.
   */
  const browserSpeechRef = useRef(false);
  const spokenChapterRef = useRef<number>(-1);

  /** 🧠 إجابات الطالب على أسئلة الفصول — { chapterIndex: optionIndex }. */
  const [quizAnswers, setQuizAnswers] = useState<Record<number, number>>({});
  const answerQuiz = useCallback((chapterIndex: number, option: number) => {
    setQuizAnswers((prev) => (prev[chapterIndex] === undefined ? { ...prev, [chapterIndex]: option } : prev));
  }, []);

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

  /** الدرس بعد ترتيبه التلقائي — يصلّح دروس قديمة محفوظة بعناصر متكدسة. */
  const effectiveLesson = useMemo(() => layoutWhiteboardLesson(lesson), [lesson]);

  const timeline: WhiteboardTimeline = useMemo(
    () =>
      buildWhiteboardTimeline(effectiveLesson, {
        audioDurations: audioDurations ?? undefined,
      }),
    [effectiveLesson, audioDurations]
  );

  const state = useMemo(() => whiteboardStateAt(timeline, t), [timeline, t]);

  /* ── 🎥 الكاميرا — بتتبع القلم على «العالم الواسع» (كل فصل بورد 1000×600) ──
     الهدف من غير صوت ولا DOM imperative: هدف الكاميرا بيتحسب من t نفسه،
     والتنعيم (lerp) بيحصل في نفس حلقة rAF بتاعة التشغيل — فالـ Seek
     بيرجّع نفس الكادر بالظبط. المستخدم يقدر يعمل zoom/سحب — والسحب
     بيوقف التتبع مؤقتًا (زر 🎯 بيرجّعه). */
  const [zoom, setZoom] = useState(1);
  const [followPen, setFollowPen] = useState(true);
  const cameraRef = useRef({ x: WHITEBOARD_W / 2, y: WHITEBOARD_H / 2 });
  const [camera, setCamera] = useState({ x: WHITEBOARD_W / 2, y: WHITEBOARD_H / 2 });
  const targetRef = useRef({ x: WHITEBOARD_W / 2, y: WHITEBOARD_H / 2 });
  /** هدف الكاميرا — بيتحسب من t كل رندر (قلم بيرسم ⇒ القلم، غير كده ⇒ مركز الفصل). */
  const cameraTarget = useMemo(() => {
    if (state.drawing) {
      const b = drawBounds(state.drawing.draw);
      return {
        x: state.drawing.offsetX + b.x + b.w / 2,
        y: b.y + b.h / 2,
      };
    }
    // مش بيرسم دلوقتي ⇒ مركز منطقة الفصل النشطة.
    return { x: state.chapterIndex * WHITEBOARD_W + WHITEBOARD_W / 2, y: WHITEBOARD_H / 2 };
  }, [state.drawing, state.chapterIndex]);
  targetRef.current = cameraTarget;
  /** التتبع بيتقري في التشغيل بس — ref عشان حلقة rAF تقراه. */
  const followPenRef = useRef(true);
  followPenRef.current = followPen;

  /* التنعيم بيحصل بره الرندر — snap لما واقفين، lerp جوه التشغيل. */
  useEffect(() => {
    if (playing) return;
    cameraRef.current = { ...cameraTarget };
    setCamera({ ...cameraTarget });
  }, [playing, cameraTarget]);

  /* ── zoom بحدود أمان + تصفير ── */
  const zoomBy = useCallback((factor: number) => {
    setZoom((z) => Math.min(2.5, Math.max(0.5, Math.round(z * factor * 100) / 100)));
  }, []);
  const resetView = useCallback(() => {
    setZoom(1);
    setFollowPen(true);
    cameraRef.current = { ...targetRef.current };
    setCamera({ ...targetRef.current });
  }, []);

  /* ── ✋ السحب اليدوي — بيوقف التتبع لحد ما الطالب يرجّعه ── */
  const panStartRef = useRef<{ px: number; py: number; cam: { x: number; y: number } } | null>(null);
  const onBoardPointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (!e.isPrimary) return;
      panStartRef.current = { px: e.clientX, py: e.clientY, cam: { ...cameraRef.current } };
      (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
    },
    []
  );
  const onBoardPointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      const start = panStartRef.current;
      if (!start) return;
      const svg = e.currentTarget;
      const rect = svg.getBoundingClientRect();
      const scale = rect.width / WHITEBOARD_W || 1;
      const dxWorld = (e.clientX - start.px) / (scale * zoom);
      const dyWorld = (e.clientY - start.py) / (scale * zoom);
      const next = { x: start.cam.x - dxWorld, y: start.cam.y - dyWorld };
      cameraRef.current = next;
      setCamera(next);
      setFollowPen(false); // لمسة يد ⇒ التتبع بيقف
    },
    [zoom]
  );
  const onBoardPointerUp = useCallback(() => {
    panStartRef.current = null;
  }, []);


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

  /* ── تحضير صوت فصل واحد — يحدّث المراجع والحالة معًا ── */
  const prepareChapter = useCallback(
    async (dayIdLocal: string, index: number): Promise<{ url: string | null; duration: number | null }> => {
      const info = await ensureChapterAudio(dayIdLocal, index);
      if (!info.ok) return { url: null, duration: null };
      // شفافية التكلفة: كل فصل بيتولد بيعرض اتحسب كام كريدت (المخزَّن = مجاني).
      if (info.cost > 0) {
        setAudioMessage(`🔊 صوت الفصل ${index + 1} جهز — اتحسب ${info.cost} كريدت (${info.provider}).`);
      }
      const duration = await measureAudioDuration(info.url);
      // مراجع فورًا (التأثيرات بتقرأها) + حالة (إعادة بناء الـ timeline والواجهة).
      audioUrlsRef.current = audioUrlsRef.current ?? new Array(lesson.chapters.length).fill(null);
      audioUrlsRef.current[index] = info.url;
      setAudioUrls([...audioUrlsRef.current]);
      setAudioDurations((prev) => {
        const next = [...(prev ?? new Array(lesson.chapters.length).fill(null))];
        next[index] = duration;
        return next;
      });
      return { url: info.url, duration };
    },
    [lesson.chapters.length]
  );

  /* ── الصوت تلقائي مع التشغيل: أول ▶ يولّد صوت أول فصل ويبدأ فورًا،
     وباقي الفصول بيتحضّر في الخلفية أثناء العرض — المزامنة مع الكلام
     المرسوم أصلاً من cues النص (التعليق هو اللي بيحدد لحظة كل رسمة). ── */
  const enableAudio = useCallback(async () => {
    if (!dayId || audioPreparing) return;
    setAudioPreparing(true);
    setAudioMessage(null);
    setPlaying(false);
    try {
      const first = await prepareChapter(dayId, 0);
      if (!first.url || !first.duration) {
        // فشل الـAPI تمامًا ⇒ صوت المتصفح محليًا — التعليق بيتنطق مع الرسم.
        browserSpeechRef.current = true;
        spokenChapterRef.current = -1;
        setAudioMessage("صوت السيرفر مش متاح — بنكمل بصوت المتصفح. 🔊 تاني هيجرب السيرفر.");
        setPlaying(true); // نصي مع نطق محلي — من غير حظر
        return;
      }
      // الوضع الصوتي بيكمل من الموضع الحالي — مش من الصفر.
      let index = timeline.chapters.findIndex((c) => tRef.current < c.end + 0.0001);
      if (index === -1) index = 0;
      chapterCursorRef.current = index;
      pendingOffsetRef.current = null;
      browserSpeechRef.current = false;
      setAudioMode(true);
      setPlaying(true);
      /* ── تحضير باقي الفصول في الخلفية (متتابع — يسبق التشغيل غالبًا) ── */
      void (async () => {
        for (let i = 1; i < lesson.chapters.length; i++) {
          await prepareChapter(dayId, i).catch(() => null);
        }
      })();
    } finally {
      setAudioPreparing(false);
    }
  }, [dayId, audioPreparing, lesson.chapters.length, timeline.chapters, prepareChapter]);

  /* ── العنصر الصوتي الواحد — ينظف مع التفكيك ── */
  useEffect(() => {
    const audio = new Audio();
    audio.preload = "auto";
    audioRef.current = audio;
    return () => {
      audio.pause();
      audio.removeAttribute("src");
      audioRef.current = null;
      if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    };
  }, []);

  /* ── بدء/استئناف صوت الفصل الحالي (audio mode) ──
     بيتقرأ من المراجع — وصول صوت فصل تاني في الخلفية مش بيقطع الفصل الحالي.
     pendingOffsetRef: إزاحة صريحة (seek/انتقال طبيعي) — بدلها الإزاحة من t. */
  useEffect(() => {
    const audio = audioRef.current;
    if (!playing || !audioMode || !audio) return;
    const index = chapterCursorRef.current;
    const chapter = timeline.chapters[index];
    const url = audioUrlsRef.current?.[index] ?? null;
    if (!chapter) return;
    if (!url) {
      // الفصل ده من غير صوت (لسه بيتحضّر أو فشل) — توقيت نصي، والمكمل صوتي.
      audio.pause();
      return;
    }
    const explicit = pendingOffsetRef.current;
    pendingOffsetRef.current = null;
    const offset =
      typeof explicit === "number"
        ? Math.min(Math.max(0, explicit), Math.max(0.05, chapter.end - chapter.start - 0.05))
        : Math.min(Math.max(0, t - chapter.start), Math.max(0.05, chapter.end - chapter.start - 0.05));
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
  }, [playing, audioMode, timeline, seekNonce]);

  /* ── الساعة: فصل بصوت بيتزامن مع audio.currentTime — فصل من غير صوت
     (لسه بيتحضّر أو فشل) بيكمل توقيت نصي — والانتقال تلقائي بينهم ── */
  useEffect(() => {
    if (!playing) {
      lastFrameRef.current = null;
      audioRef.current?.pause();
      return;
    }
    const audio = audioRef.current;

    /** الانتقال لفصل جديد — صوته لو جاهز، وإلا توقيت نصي لحد ما يوصل. */
    const goToChapter = (index: number) => {
      const nextChapter = timeline.chapters[index];
      if (!nextChapter) {
        setPlaying(false);
        setT(timeline.total);
        return;
      }
      chapterCursorRef.current = index;
      setT(nextChapter.start);
      pendingOffsetRef.current = 0;
      setSeekNonce((n) => n + 1);
    };

    const tick = (now: number) => {
      const index = chapterCursorRef.current;
      const chapter = timeline.chapters[index];
      const url = audioMode ? audioUrlsRef.current?.[index] ?? null : null;
      if (audioMode && audio && chapter && url) {
        setT(chapter.start + audio.currentTime);
        const chapterDuration = audioDurations?.[index];
        const ended =
          audio.ended ||
          (typeof chapterDuration === "number" && audio.currentTime >= chapterDuration - 0.03);
        if (ended) goToChapter(index + 1);
      } else {
        const last = lastFrameRef.current ?? now;
        lastFrameRef.current = now;
        const next = tRef.current + (now - last) / 1000;
        if (next >= timeline.total) {
          setPlaying(false);
          setT(timeline.total);
          return;
        }
        // تجاوز نهاية الفصل الحالي (توقيت نصي) — ينتقل للفصل اللي بعده.
        if (audioMode && chapter && next >= chapter.end) {
          goToChapter(index + 1);
        } else {
          setT(next);
        }
      }
      /* 🎥 تنعيم الكاميرا ورا القلم — lerp خفيف كل فريم (من t نفسه، مش CSS). */
      if (followPenRef.current) {
        const target = targetRef.current;
        const cam = cameraRef.current;
        const eased = {
          x: cam.x + (target.x - cam.x) * 0.07,
          y: cam.y + (target.y - cam.y) * 0.07,
        };
        cameraRef.current = eased;
        setCamera(eased);
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [playing, audioMode, audioDurations, timeline]);

  /* ── 🗣️ نطق المتصفح (وضع الاحتياطي) — كل فصل بيتنطق أول ما التشغيل يدخل عليه،
     والتوقيت نصي تقديري — مزامنة تقريبية بس الصوت دايمًا متاح. ── */
  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    if (!playing || !browserSpeechRef.current) {
      window.speechSynthesis.cancel();
      return;
    }
    const index = chapterCursorRef.current;
    if (spokenChapterRef.current === index) return;
    spokenChapterRef.current = index;
    const chapter = timeline.chapters[index];
    if (!chapter) return;
    const text = chapter.segments.map((s) => s.narration).join(" ");
    if (!text.trim()) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "ar-EG";
    utter.rate = 1.05;
    window.speechSynthesis.speak(utter);
    // seekNonce: الرجوع/التقديم بيعيد نطق الفصل من موضع الفصل الجديد.
  }, [playing, state.chapterIndex, timeline, seekNonce]);

  /* ── Seek — نصي: تغيير t مباشر / صوتي: تغيير الفصل + إزاحة صريحة ── */
  const seek = useCallback(
    (value: number) => {
      const target = Math.min(timeline.total, Math.max(0, value));
      let index = timeline.chapters.findIndex((c) => target < c.end + 0.0001);
      if (index === -1) index = timeline.chapters.length - 1;
      chapterCursorRef.current = index;
      setT(target);
      if (browserSpeechRef.current) {
        spokenChapterRef.current = -1;
        if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
      }
      if (audioMode) {
        pendingOffsetRef.current = Math.max(0, target - timeline.chapters[index].start);
        setSeekNonce((n) => n + 1);
      }
    },
    [timeline, audioMode]
  );

  const restart = useCallback(() => {
    chapterCursorRef.current = 0;
    pendingOffsetRef.current = 0;
    seek(0);
    setPlaying(true);
  }, [seek]);

  /* ── زر التشغيل — أول ▶ بيبدا بالصوت تلقائيًا (لو متاح) ── */
  const handlePlayToggle = useCallback(() => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (t >= timeline.total) {
      restart();
      return;
    }
    if (
      dayId &&
      !audioMode &&
      !autoAudioTriedRef.current &&
      audioUrlsRef.current === null
    ) {
      autoAudioTriedRef.current = true;
      setAutoAudioTried(true);
      void enableAudio();
      return; // enableAudio بيكمل التشغيل بنفسه
    }
    setPlaying(true);
  }, [playing, t, timeline.total, dayId, audioMode, restart, enableAudio]);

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
      {/* البورد — نافذة على «العالم الواسع»: كل فصل منطقة 1000×600 والكاميرا بتتحرك بينها */}
      <div className="relative w-full overflow-hidden rounded-xl border border-[var(--wb-bg-edge)] bg-[var(--wb-bg)]">
        <svg
          viewBox={`0 0 ${WHITEBOARD_W} ${WHITEBOARD_H}`}
          className={`block w-full ${panStartRef.current ? "cursor-grabbing" : "cursor-grab"}`}
          style={{ aspectRatio: `${WHITEBOARD_W} / ${WHITEBOARD_H}`, touchAction: "none" }}
          onPointerDown={onBoardPointerDown}
          onPointerMove={onBoardPointerMove}
          onPointerUp={onBoardPointerUp}
          onPointerCancel={onBoardPointerUp}
        >
          <g
            transform={`translate(${WHITEBOARD_W / 2} ${WHITEBOARD_H / 2}) scale(${zoom}) translate(${-camera.x} ${-camera.y})`}
          >
            {/* 🖼️ الصور طبقة خلفية — بتترندر الأول عشان الرسم اليدوي يفضل فوقها واضح */}
            {[...state.visible]
              .sort((a, b) => (a.draw.kind === "image" ? 0 : 1) - (b.draw.kind === "image" ? 0 : 1))
              .map((td, i) => (
                <WhiteboardElement
                  key={`${td.start}-${i}`}
                  timed={td}
                  t={t}
                  index={i}
                  onClick={onElementClick}
                  imageFileId={effectiveLesson.imageFileId}
                />
              ))}
          </g>
        </svg>

        {/* 🎥 أدوات الكاميرا — تكبير/تصغير/تصفير/تتبع القلم */}
        <div className="absolute bottom-2 left-2 flex items-center gap-1 rounded-lg bg-[color-mix(in_srgb,var(--wb-bg)_75%,transparent)] p-1 backdrop-blur-sm">
          <button
            type="button"
            onClick={() => zoomBy(1.25)}
            className="rounded px-2 py-0.5 text-sm font-bold text-foreground hover:bg-muted"
            aria-label="تكبير"
          >
            ＋
          </button>
          <span className="min-w-[3rem] text-center text-[11px] text-foreground/70">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            onClick={() => zoomBy(0.8)}
            className="rounded px-2 py-0.5 text-sm font-bold text-foreground hover:bg-muted"
            aria-label="تصغير"
          >
            －
          </button>
          <button
            type="button"
            onClick={resetView}
            className="rounded px-2 py-0.5 text-[11px] text-foreground hover:bg-muted"
            aria-label="تصفير العرض"
          >
            ⟲
          </button>
          <button
            type="button"
            onClick={() => {
              setFollowPen((v) => !v);
              if (!followPen) {
                cameraRef.current = { ...targetRef.current };
                setCamera({ ...targetRef.current });
              }
            }}
            className={`rounded px-2 py-0.5 text-[11px] ${followPen ? "font-bold text-[var(--wb-amber,#D97706)]" : "text-foreground/70"} hover:bg-muted`}
            aria-pressed={followPen}
            title="الكاميرا بتتحرك ورا القلم أثناء الشرح"
          >
            {followPen ? "🎯 تتبع القلم" : "✋ تتبع متوقف"}
          </button>
        </div>
      </div>

      {/* التعليق الحالي */}
      <p
        aria-live="polite"
        className="min-h-[2.5rem] rounded-lg bg-muted px-4 py-2 text-sm leading-relaxed text-foreground/90"
      >
        {state.narration ?? "—"}
      </p>

      {/* 🧠 سؤال الفصل — بيظهر لما الفصل يبدأ، تصحيح فوري محلي (صفر تكلفة) */}
      {(() => {
        const quiz = effectiveLesson.chapters[state.chapterIndex]?.quiz;
        if (!quiz) return null;
        const answered = quizAnswers[state.chapterIndex];
        return (
          <div
            dir="rtl"
            className="rounded-xl border border-[var(--wb-bg-edge)] bg-[var(--wb-bg)] p-3"
            aria-label="سؤال الفصل"
          >
            <p className="text-[13px] font-bold text-foreground">
              🧠 سؤال سريع: {quiz.question}
            </p>
            <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {quiz.options.map((option, i) => {
                const isCorrect = i === quiz.answer;
                const chosen = answered === i;
                const revealed = answered !== undefined;
                return (
                  <button
                    key={i}
                    type="button"
                    disabled={revealed}
                    onClick={() => answerQuiz(state.chapterIndex, i)}
                    className={`rounded-lg border px-3 py-1.5 text-right text-[12.5px] transition-colors ${
                      revealed
                        ? isCorrect
                          ? "border-green-600 bg-[color-mix(in_srgb,green_12%,transparent)] font-bold text-foreground"
                          : chosen
                            ? "border-red-500 bg-[color-mix(in_srgb,red_10%,transparent)] text-foreground/70 line-through"
                            : "border-[var(--rule)] text-foreground/60"
                        : "border-[var(--rule)] hover:bg-muted"
                    }`}
                  >
                    {revealed && isCorrect ? "✅ " : revealed && chosen ? "❌ " : ""}
                    {option}
                  </button>
                );
              })}
            </div>
            {answered !== undefined && (
              <p className="mt-2 rounded-lg bg-muted px-2.5 py-1.5 text-[11.5px] text-foreground/80">
                {answered === quiz.answer ? "🎉 إجابة صحيحة! " : "الإجابة الصحيحة معلّمة فوق. "}
                {quiz.explain}
              </p>
            )}
          </div>
        );
      })()}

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
          onClick={handlePlayToggle}
          disabled={audioPreparing}
          className="rounded-lg bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground"
          aria-label={playing ? "إيقاف مؤقت" : "تشغيل"}
        >
          {audioPreparing ? "🎤 بنجهز الصوت…" : playing ? "⏸ إيقاف" : t >= timeline.total ? "↻ إعادة" : "▶ تشغيل"}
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
            title="توليد صوت الشرح وربطه بالرسم"
          >
            🔊 {autoAudioTried ? "الصوت تاني" : "صوت"}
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
  imageFileId,
}: {
  timed: TimedDraw;
  t: number;
  index: number;
  onClick?: (draw: DrawElement) => void;
  imageFileId?: string;
}) {
  const { draw } = timed;
  // نسبة اكتمال الرسم — محسوبة من t مش CSS، فالـ Seek بيستنسخ الإطار بالظبط.
  const reveal = Math.min(1, Math.max(0, (t - timed.start) / Math.max(0.1, timed.drawnAt - timed.start)));
  const paths = roughPathsFor(draw, index, CSS_SCHEME);

  /* 🖼️ صورة من ملف الطالب — <image> جوه الـ SVG + إطار يدوي + كابشن.
     فشل التحميل ⇒ بلايسهولدر بدل صورة مكسورة. */
  const [imageFailed, setImageFailed] = useState(false);
  const imageUrl =
    draw.kind === "image" && imageFileId
      ? `/api/files/${imageFileId}/pages/${draw.page}/image`
      : null;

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
      /* 🎥 كل عنصر بيعيش في منطقة فصله على العالم الواسع — الكاميرا هي اللي بتتنقل */
      transform={`translate(${timed.offsetX} 0)`}
    >
      {/* 🖼️ الصورة بتترندر مباشرة — من غير rough paths (المسارات فاضية للـ image) */}
      {draw.kind === "image" && (
        <>
          {imageUrl && !imageFailed ? (
            <image
              href={imageUrl}
              x={draw.x}
              y={draw.y}
              width={draw.w}
              height={draw.h}
              preserveAspectRatio="xMidYMid meet"
              onError={() => setImageFailed(true)}
              style={{ opacity: reveal }}
            />
          ) : (
            <>
              <rect x={draw.x} y={draw.y} width={draw.w} height={draw.h} fill="none" stroke={INK} strokeWidth={2} strokeDasharray="8 6" />
              <text
                x={draw.x + draw.w / 2}
                y={draw.y + draw.h / 2}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={20}
                fill={INK}
                style={{ direction: "rtl" }}
                opacity={reveal}
              >
                {imageFailed ? "🖼️ الصورة مش متاحة" : `🖼️ صفحة ${draw.page} من الملف`}
              </text>
            </>
          )}
          {/* إطار يدوي حوالين الصورة — بيتكشف مع الأنيميشن */}
          <rect
            x={draw.x}
            y={draw.y}
            width={draw.w}
            height={draw.h}
            fill="none"
            stroke={INK}
            strokeWidth={3}
            pathLength={100}
            strokeDasharray={100}
            strokeDashoffset={100 * (1 - reveal)}
          />
        </>
      )}
      {draw.kind !== "image" &&
        paths.map((path, i) => (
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
