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
  DRAW_COLORS,
  MAX_ANNOTATIONS,
  MAX_ANNOTATION_POINTS,
  type DrawColor,
  type DrawElement,
  type TutorMark,
  type TutorOverlay,
  type WhiteboardAnnotation,
  type WhiteboardLesson,
} from "@/lib/lesson/whiteboard/types";
import type { FeedbackMode } from "@/lib/lesson/whiteboard/feedback";
import { clampDrawToBoard, replaceDraw, translateDraw } from "@/lib/lesson/whiteboard/edit";
import {
  buildWhiteboardTimeline,
  whiteboardStateAt,
  drawBounds,
  penTipFor,
  type TimedDraw,
  type WhiteboardTimeline,
} from "@/lib/lesson/whiteboard/timeline";
import { CSS_SCHEME, labelPosition, roughPathsFor, textColorFor } from "@/lib/lesson/whiteboard/rough-paths";
import { layoutWhiteboardLesson } from "@/lib/lesson/whiteboard/layout";
import { whiteboardPngDataUrl } from "@/lib/lesson/whiteboard/export-whiteboard";
import { ruledLinesFor, writingUnits } from "@/lib/lesson/whiteboard/ruled";
import {
  ensureChapterAudio,
  measureAudioDuration,
} from "./useWhiteboardAudio";

const INK = CSS_SCHEME.ink;

/** لون خط الكتابة اليدوية — من اللوحة الدلالية. */
function annotationColor(c: DrawColor | undefined): string {
  if (c === "ink") return CSS_SCHEME.ink;
  if (c === "accent") return CSS_SCHEME.accent;
  return CSS_SCHEME.palette[c ?? "red"];
}

/** فحص لمس عنصر مرسوم — لالتقاطه في وضع التحريك (إحداثيات بورد الفصل). */
function hitTestDraw(draw: DrawElement, x: number, y: number, pad = 10): boolean {
  switch (draw.kind) {
    case "rect":
    case "diamond":
    case "frame":
    case "icon":
    case "image":
      return x >= draw.x - pad && x <= draw.x + draw.w + pad && y >= draw.y - pad && y <= draw.y + draw.h + pad;
    case "ellipse": {
      const nx = (x - draw.cx) / (draw.rx + pad);
      const ny = (y - draw.cy) / (draw.ry + pad);
      return nx * nx + ny * ny <= 1;
    }
    case "text": {
      const w = draw.text.length * (draw.size ?? 30) * 0.62 + 16;
      return Math.abs(x - draw.x) <= w / 2 + pad && Math.abs(y - draw.y) <= (draw.size ?? 30) * 0.8 + pad;
    }
    default: {
      // arrow / line / curve — مسافة عن القطعة المستقيمة (تقريب كافٍ للالتقاط).
      const dx = draw.x2 - draw.x1;
      const dy = draw.y2 - draw.y1;
      const len2 = dx * dx + dy * dy || 1;
      const tt = Math.max(0, Math.min(1, ((x - draw.x1) * dx + (y - draw.y1) * dy) / len2));
      const dist = Math.hypot(x - (draw.x1 + tt * dx), y - (draw.y1 + tt * dy));
      return dist <= 14;
    }
  }
}

/** وضع تحرير السبورة — مشاهدة / تحريك عناصر / أدوات الرسم (قلم وهايلايتر وممحاة ونص وأشكال). */
type EditMode = "view" | "move" | "pen" | "highlighter" | "erase" | "text" | "rect" | "ellipse" | "arrow";
/** أدوات الرسم — كل اللي مش مشاهدة أو تحريك. */
const DRAW_TOOLS: { mode: EditMode; label: string; title: string }[] = [
  { mode: "pen", label: "🖊️", title: "قلم حر — اكتب وارسم زي النوته" },
  { mode: "highlighter", label: "🖍️", title: "هايلايتر — تظليل شفاف عريض" },
  { mode: "erase", label: "🧽", title: "ممحاة — امسح أي خط تلمسه" },
  { mode: "text", label: "🔤", title: "نص — دوس على السبورة واكتب" },
  { mode: "rect", label: "▭", title: "مستطيل — اسحب لرسمه" },
  { mode: "ellipse", label: "◯", title: "دايرة — اسحب لرسمها" },
  { mode: "arrow", label: "➡️", title: "سهم — اسحب من البداية للنهاية" },
];

function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/* ── 🩺 علامات ورسوم مدرّس ماجيك على كتابة الطالب (P3+P4) ── */

const MARK_VERDICT_COLOR: Record<TutorMark["verdict"], DrawColor> = {
  correct: "green",
  wrong: "red",
  hint: "amber",
};
const MARK_VERDICT_ICON: Record<TutorMark["verdict"], string> = {
  correct: "✓",
  wrong: "✗",
  hint: "؟",
};

function annotationCentroid(pts: [number, number][]): { x: number; y: number } | null {
  if (pts.length === 0) return null;
  let sx = 0;
  let sy = 0;
  for (const [x, y] of pts) {
    sx += x;
    sy += y;
  }
  return { x: sx / pts.length, y: sy / pts.length };
}

/** رسم توضيحي المدرّس ضافه — نفس لغة الرسم الدلالية للبورد. */
function TutorOverlayShape({ o }: { o: TutorOverlay }) {
  const color = annotationColor(o.color ?? "amber");
  if (o.kind === "text") {
    return (
      <text x={o.x} y={o.y} fill={color} fontSize={22} fontWeight={700} textAnchor="start" style={{ direction: "rtl" }}>
        {o.text}
      </text>
    );
  }
  if (o.kind === "arrow") {
    const head = 14;
    const angle = Math.atan2(o.y2 - o.y1, o.x2 - o.x1);
    const h1: [number, number] = [
      o.x2 - head * Math.cos(angle - Math.PI / 7),
      o.y2 - head * Math.sin(angle - Math.PI / 7),
    ];
    const h2: [number, number] = [
      o.x2 - head * Math.cos(angle + Math.PI / 7),
      o.y2 - head * Math.sin(angle + Math.PI / 7),
    ];
    return (
      <g>
        <polyline
          points={`${o.x1},${o.y1} ${o.x2},${o.y2} ${h1[0]},${h1[1]} ${o.x2},${o.y2} ${h2[0]},${h2[1]}`}
          fill="none"
          stroke={color}
          strokeWidth={3}
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={0.9}
        />
        {o.label && (
          <text
            x={(o.x1 + o.x2) / 2}
            y={(o.y1 + o.y2) / 2 - 8}
            fill={color}
            fontSize={16}
            fontWeight={700}
            textAnchor="middle"
            style={{ direction: "rtl" }}
          >
            {o.label}
          </text>
        )}
      </g>
    );
  }
  if (o.kind === "rect") {
    return (
      <g>
        <rect x={o.x} y={o.y} width={o.w} height={o.h} rx={8} fill="none" stroke={color} strokeWidth={3} opacity={0.85} />
        {o.label && (
          <text
            x={o.x + o.w / 2}
            y={o.y - 6}
            fill={color}
            fontSize={16}
            fontWeight={700}
            textAnchor="middle"
            style={{ direction: "rtl" }}
          >
            {o.label}
          </text>
        )}
      </g>
    );
  }
  return (
    <g>
      <ellipse cx={o.cx} cy={o.cy} rx={o.rx} ry={o.ry} fill="none" stroke={color} strokeWidth={3} opacity={0.85} />
      {o.label && (
        <text
          x={o.cx}
          y={o.cy - o.ry - 6}
          fill={color}
          fontSize={16}
          fontWeight={700}
          textAnchor="middle"
          style={{ direction: "rtl" }}
        >
          {o.label}
        </text>
      )}
    </g>
  );
}

/** علامة المدرّس على عنصر كتابة — دايرة بأيقونة عند مركز العنصر. */
function TutorMarkBadge({ mark, annotation }: { mark: TutorMark; annotation: WhiteboardAnnotation | undefined }) {
  if (!annotation) return null;
  const c = annotationCentroid(annotation.pts);
  if (!c) return null;
  return (
    <g>
      <circle cx={c.x} cy={c.y} r={16} fill={annotationColor(MARK_VERDICT_COLOR[mark.verdict])} opacity={0.85} />
      <text
        x={c.x}
        y={c.y + 6}
        fill="#ffffff"
        fontSize={18}
        fontWeight={700}
        textAnchor="middle"
        aria-label={mark.note ?? MARK_VERDICT_COLOR[mark.verdict]}
      >
        {MARK_VERDICT_ICON[mark.verdict]}
      </text>
    </g>
  );
}

export type WhiteboardProps = {
  lesson: WhiteboardLesson;
  /** الضغط على عنصر مرسوم — للسؤال عنه (دمج UnifiedChat في مرحلة لاحقة). */
  onElementClick?: (draw: DrawElement) => void;
  /** لما يتوفر، زر 🔊 بيشغّل الوضع الصوتي (صوت لكل فصل عبر الـ API). */
  dayId?: string;
  /** ✏️ تعديلات الطالب (تحريك/كتابة) — بيتنادى بعد كل تعديل للحفظ (PATCH). */
  onUpdateLesson?: (lesson: WhiteboardLesson) => void;
  /** ▶️ كل تغيير > 0 بيبدأ التشغيل من الصفر — التوليد على مراحل بيحرك القلم أول ما أول جزء يجهز. */
  autoPlayNonce?: number;
  /** 📌 الإضافة (append) — بيبدأ التشغيل من `appendTo` (بداية الجزء الجديد)
   *  بدل الصفر، فالسبورة القديمة تفضل ظاهرّة والقلم يكمل عليها. */
  appendNonce?: number;
  appendTo?: number;
};

export function Whiteboard({ lesson, onElementClick, dayId, onUpdateLesson, autoPlayNonce, appendNonce, appendTo }: WhiteboardProps) {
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
  /** ⚡ سرعة التشغيل — بتضاعف ساعة الإلقاء النصي وسرعة الصوت معًا. */
  const [speed, setSpeed] = useState(1);
  const speedRef = useRef(1);
  useEffect(() => {
    speedRef.current = speed;
    if (audioRef.current) audioRef.current.playbackRate = speed;
  }, [speed]);
  const cycleSpeed = useCallback(() => {
    setSpeed((s) => (s === 1 ? 1.5 : s === 1.5 ? 2 : s === 2 ? 0.5 : 1));
  }, []);
  const lastFrameRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  /** آخر موضع محفوظ — لزر «أكمل من حيث وقفت» (localStorage لكل درس). */
  const [resumeAt, setResumeAt] = useState<number | null>(null);
  const tRef = useRef(0);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  /* ▶️ تشغيل تلقائي عند الإشارة من الأب — التوليد على مراحل بيحرك القلم
     أول ما أول جزء يجهز، والمراحل الجاية بتزوّد الخط الزمني وهو شغال. */
  useEffect(() => {
    if (!autoPlayNonce || autoPlayNonce < 1) return;
    setT(0);
    tRef.current = 0;
    setPlaying(true);
  }, [autoPlayNonce]);

  /* 📌 seek للإضافة — بيبدأ من بداية الجزء الجديد من غير ما يعيد الشرح القديم. */
  useEffect(() => {
    if (!appendNonce || appendNonce < 1) return;
    const target = Math.max(0, appendTo ?? 0);
    setT(target);
    tRef.current = target;
    setPlaying(true);
  }, [appendNonce]);

  /* ── ✏️ التحرير — تحريك العناصر والكتابة بالقلم ──
     نسخة محلية قابلة للتعديل: null = مفيش تعديل لسه (بنعرض المُرتَّب تلقائيًا).
     أول تعديل بيلتقط النسخة المُرتَّبة الحالية كأساس، وبعدها الترتيب التلقائي
     بيقف عشان ما يبوطش تموضع الطالب اليدوي. */
  const [localLesson, setLocalLesson] = useState<WhiteboardLesson | null>(null);
  const lessonPropRef = useRef(lesson);
  useEffect(() => {
    if (lessonPropRef.current === lesson) return;
    lessonPropRef.current = lesson;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- تصفير النسخة المحلية عند وصول درس جديد من السيرفر
    setLocalLesson(null);
  }, [lesson]);

  const effectiveLesson = useMemo(() => localLesson ?? layoutWhiteboardLesson(lesson), [localLesson, lesson]);

  const commitLesson = useCallback(
    (next: WhiteboardLesson) => {
      setLocalLesson(next);
      onUpdateLesson?.(next);
    },
    [onUpdateLesson]
  );

  /** الدرس بعد ترتيبه التلقائي — يصلّح دروس قديمة محفوظة بعناصر متكدسة. */

  const timeline: WhiteboardTimeline = useMemo(
    () =>
      buildWhiteboardTimeline(effectiveLesson, {
        audioDurations: audioDurations ?? undefined,
      }),
    [effectiveLesson, audioDurations]
  );

  const state = useMemo(() => whiteboardStateAt(timeline, t), [timeline, t]);

  /* 🧩 استكمال تلقائي لما الخط الزمني يكبر — التوليد على مراحل بيضيف
     فصول والإلقاء لو كان وصل آخر الجزء السابق بيكمل الجزء الجديد لوحده. */
  const prevTotalRef = useRef(timeline.total);
  useEffect(() => {
    const prev = prevTotalRef.current;
    prevTotalRef.current = timeline.total;
    if (timeline.total > prev + 0.01 && !playing && tRef.current >= prev - 0.5) {
      setPlaying(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- نقرا playing/t من الـ refs عشان التأثير يشتغل على تغير الخط الزمني بس
  }, [timeline.total]);

  /* ── 🎥 الكاميرا — بتتبع القلم على «العالم الواسع» (كل فصل بورد 1000×600) ──
     الهدف من غير صوت ولا DOM imperative: هدف الكاميرا بيتحسب من t نفسه،
     والتنعيم (lerp) بيحصل في نفس حلقة rAF بتاعة التشغيل — فالـ Seek
     بيرجّع نفس الكادر بالظبط. المستخدم يقدر يعمل zoom/سحب — والسحب
     بيوقف التتبع مؤقتًا (زر 🎯 بيرجّعه). */
  const [zoom, setZoom] = useState(1);
  // 📌 التتبع **مقفول افتراضيًا** — البورد يفضل ثابت ومستقر؛ الطالب يفعّله
  // من زرار 🎯 لو حابب. (كان مفعّل ⇒ الكاميرا كانت بتنط على كل رسمة.)
  const [followPen, setFollowPen] = useState(false);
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
  const followPenRef = useRef(false);
  followPenRef.current = followPen;
  const zoomRef = useRef(1);
  zoomRef.current = zoom;

  /* التنعيم بيحصل بره الرندر — snap لما واقفين **والتتبع مفعّل** بس،
     عشان لو التتبع مقفول الكاميرا متتنطش مع كل رسمة. */
  useEffect(() => {
    if (playing || !followPenRef.current) return;
    cameraRef.current = { ...cameraTarget };
    setCamera({ ...cameraTarget });
  }, [playing, cameraTarget]);

  /* ── zoom بحدود أمان + تصفير ── */
  const zoomBy = useCallback((factor: number) => {
    setZoom((z) => Math.min(2.5, Math.max(0.5, Math.round(z * factor * 100) / 100)));
  }, []);
  const resetView = useCallback(() => {
    setZoom(1);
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

  /* ── ✏️ أدوات التحرير — تحريك العناصر / قلم وهايلايتر وممحاة ونص وأشكال ── */
  const [editMode, setEditMode] = useState<EditMode>("view");
  const [penColor, setPenColor] = useState<DrawColor>("accent");
  /** الخط اللي بيترسم دلوقتي — معاينة حية قبل الالتزام في الدرس. */
  const [penStroke, setPenStroke] = useState<WhiteboardAnnotation | null>(null);
  const penRef = useRef<{ pts: [number, number][] } | null>(null);
  /** نقطة بداية الشكل (مستطيل/دايرة/سهم) — السحب بيعمل معاينة حية. */
  const shapeStartRef = useRef<[number, number] | null>(null);
  /** مسودة النص — النقطة اتنزلت على البورد والطالب بيكتب في خانة الشريط. */
  const textAnchorRef = useRef<[number, number] | null>(null);
  const [textDraft, setTextDraft] = useState<string | null>(null);
  /** فهارس التعليقات المحددة للمسح — بتترسم كأنها اتشالت، والالتزام عند رفع الإصبع. */
  const eraseSetRef = useRef<Set<number>>(new Set());
  const [eraseCount, setEraseCount] = useState(0);
  /** سحب عنصر — الفهارس في الدرس + نقطة البداية + معاينة حية. */
  const dragRef = useRef<{
    ci: number;
    si: number;
    di: number;
    offsetX: number;
    orig: DrawElement;
    startW: { x: number; y: number };
    startDraw: DrawElement;
  } | null>(null);
  const [dragPreview, setDragPreview] = useState<DrawElement | null>(null);
  const dragPreviewRef = useRef<DrawElement | null>(null);

  /* ── ↩️ تاريخ التحرير — Undo/Redo على مستوى الدرس كله (أدوات الرسم والسحب) ── */
  const undoStackRef = useRef<WhiteboardLesson[]>([]);
  const redoStackRef = useRef<WhiteboardLesson[]>([]);
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
  const syncHistoryState = useCallback(() => {
    setHistoryState({ canUndo: undoStackRef.current.length > 0, canRedo: redoStackRef.current.length > 0 });
  }, []);
  /** التزام بأداة — بيأرشف الحالة الحالية الأول (للتراجع) وبعدين بيلتزم. */
  const commitWithHistory = useCallback(
    (next: WhiteboardLesson) => {
      undoStackRef.current.push(effectiveLesson);
      if (undoStackRef.current.length > 30) undoStackRef.current.shift();
      redoStackRef.current = [];
      syncHistoryState();
      commitLesson(next);
    },
    [effectiveLesson, commitLesson, syncHistoryState]
  );
  const undoEdit = useCallback(() => {
    const prev = undoStackRef.current.pop();
    if (!prev) return;
    redoStackRef.current.push(effectiveLesson);
    syncHistoryState();
    commitLesson(prev);
  }, [effectiveLesson, commitLesson, syncHistoryState]);
  const redoEdit = useCallback(() => {
    const next = redoStackRef.current.pop();
    if (!next) return;
    undoStackRef.current.push(effectiveLesson);
    syncHistoryState();
    commitLesson(next);
  }, [effectiveLesson, commitLesson, syncHistoryState]);

  /* ── 🩺 مدرّس ماجيك بيقرا ويصحح كتابة الطالب (P3+P4) + 🎯 وضع الامتحان (P6) ──
     examMode: "solving" = الشرح مخفي والطالب بيحل على لوحة فاضية،
     "reviewed" = التقييم ظهر فوق حلّه. الفحص نفسه عبر
     /api/lesson/whiteboard/feedback (كريدت واحد لكل نداء، فشل ⇒ استرجاع). */
  const [tutorBusy, setTutorBusy] = useState(false);
  const [tutorMessage, setTutorMessage] = useState<string | null>(null);
  const [feedbackQuestion, setFeedbackQuestion] = useState("");
  const [examMode, setExamMode] = useState<"off" | "solving" | "reviewed">("off");
  const tutorMarks = effectiveLesson.tutorMarks ?? [];
  const tutorOverlays = effectiveLesson.tutorOverlays ?? [];
  const tutorFeedback = effectiveLesson.tutorFeedback ?? null;
  /** في وضع الامتحان الرسوم بتظهر لما التقييم يرجع — مش قبله. */
  const showTutorLayer = examMode !== "solving";
  /** وضع الامتحان بيخفي الشرح كله — الطالب بيحل على لوحة نظيفة. */
  const examActive = examMode !== "off";

  const requestTutorFeedback = useCallback(
    async (mode: FeedbackMode) => {
      const annotations = effectiveLesson.annotations ?? [];
      if (!dayId) {
        setTutorMessage("الميزة دي محتاجة درس محفوظ — افتح السبورة من الدرس نفسه.");
        return;
      }
      if (annotations.length === 0) {
        setTutorMessage("اكتب حاجة على السبورة الأول ✍️ وبعدين طلب تصحيح.");
        return;
      }
      setTutorBusy(true);
      setTutorMessage(null);
      try {
        // 🧐 P1 — صورة البورد كاملة (برسوماته وكتابة الطالب) عشان الموديل
        // **يشوف** خط الطالب BYVision ويصححه بصريًا — مش نقاط خام بس.
        let boardImage: string | undefined;
        try {
          boardImage = await whiteboardPngDataUrl(effectiveLesson);
        } catch {
          boardImage = undefined; // الصورة فشلت ⇒ path النصي القديم يكمّل
        }
        const res = await fetch("/api/lesson/whiteboard/feedback", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            dayId,
            mode,
            question: feedbackQuestion.trim() || undefined,
            annotations,
            boardImage,
            topic: effectiveLesson.topic,
            chapterTitles: effectiveLesson.chapters.map((c) => c.title).slice(0, 12),
            // 🧠 تدريس تكيفي — نقاط ضعف الجلسات السابقة بترجع للمدرّس.
            previousWeakSpots: effectiveLesson.tutorFeedback?.weakSpots,
          }),
        });
        const data = (await res.json().catch(() => null)) as
          | {
              ok?: boolean;
              commentary?: string;
              marks?: TutorMark[];
              overlays?: TutorOverlay[];
              feedback?: WhiteboardLesson["tutorFeedback"];
              error?: { message?: string };
            }
          | null;
        if (!res.ok || !data?.ok) {
          setTutorMessage(data?.error?.message ?? "التصحيح فشل — جرّب تاني شوية.");
          return;
        }
        commitWithHistory({
          ...effectiveLesson,
          tutorMarks: data.marks ?? [],
          tutorOverlays: data.overlays ?? [],
          tutorFeedback: data.feedback ?? { commentary: data.commentary },
        });
        setTutorMessage(null);
      } catch {
        setTutorMessage("الشبكة وقعت — اتأكد من الاتصال وجرّب تاني.");
      } finally {
        setTutorBusy(false);
      }
    },
    [dayId, effectiveLesson, feedbackQuestion, commitWithHistory]
  );

  const toggleExamMode = useCallback(() => {
    if (examMode === "off") {
      setPlaying(false);
      setEditMode("pen");
      setTutorMessage(null);
      setExamMode("solving");
    } else {
      setExamMode("off");
      setTutorMessage(null);
    }
  }, [examMode]);

  /** إرسال حل الامتحان للتقييم — نفس محرك التصحيح في وضع exam_check. */
  const submitExam = useCallback(() => {
    setExamMode("reviewed");
    void requestTutorFeedback("exam_check");
  }, [requestTutorFeedback]);

  /** مسح علامات ورسوم المدرّس من اللوحة (كتابة الطالب تفضل زي ما هي). */
  const clearTutorFeedback = useCallback(() => {
    commitWithHistory({
      ...effectiveLesson,
      tutorMarks: undefined,
      tutorOverlays: undefined,
      tutorFeedback: undefined,
    } as WhiteboardLesson);
    setTutorMessage(null);
    setExamMode("off");
  }, [effectiveLesson, commitWithHistory]);

  /** التشغيل بيقفل وضع التحرير — البورد بيترجع لوضع المشاهدة. */
  useEffect(() => {
    if (!playing) return;
    setEditMode("view");
    penRef.current = null;
    setPenStroke(null);
    shapeStartRef.current = null;
    textAnchorRef.current = null;
    setTextDraft(null);
    eraseSetRef.current = new Set();
    setEraseCount(0);
    dragRef.current = null;
    dragPreviewRef.current = null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- إغلاق التحرير عند بدء التشغيل
    setDragPreview(null);
  }, [playing]);

  /** خريطة هوية العناصر → فهارسها في الدرس (لتحديث المكان الصحيح عند السحب). */
  const drawIndexMap = useMemo(() => {
    const m = new Map<DrawElement, { ci: number; si: number; di: number }>();
    effectiveLesson.chapters.forEach((ch, ci) =>
      ch.segments.forEach((seg, si) => seg.draws.forEach((d, di) => m.set(d, { ci, si, di })))
    );
    return m;
  }, [effectiveLesson]);

  /** تحويل نقطة ضغط على الـ SVG لإحداثيات العالم (نفس رياضيات الكاميرا). */
  const svgPointToWorld = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const scale = rect.width / WHITEBOARD_W || 1;
      const sy = (e.clientY - rect.top) / (rect.height / WHITEBOARD_H || 1);
      const sx = (e.clientX - rect.left) / scale;
      return {
        x: camera.x + (sx - WHITEBOARD_W / 2) / zoom,
        y: camera.y + (sy - WHITEBOARD_H / 2) / zoom,
      };
    },
    [camera.x, camera.y, zoom]
  );

  /** عرض خط الأداة الحالي — القلم رفيع والهايلايتر عريض. */
  const toolStrokeWidth = editMode === "highlighter" ? 14 : 3;

  const onEditPointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (!e.isPrimary || playing) return;
      (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
      const w = svgPointToWorld(e);
      if (editMode === "pen" || editMode === "highlighter") {
        penRef.current = { pts: [[Math.round(w.x), Math.round(w.y)]] };
        setPenStroke({ pts: [[Math.round(w.x), Math.round(w.y)]], color: penColor, width: toolStrokeWidth });
        return;
      }
      if (editMode === "rect" || editMode === "ellipse" || editMode === "arrow") {
        shapeStartRef.current = [Math.round(w.x), Math.round(w.y)];
        setPenStroke({ pts: [[Math.round(w.x), Math.round(w.y)]], color: penColor });
        return;
      }
      if (editMode === "erase") {
        eraseSetRef.current = new Set();
        setEraseCount(0);
        return;
      }
      if (editMode === "text") {
        textAnchorRef.current = [Math.round(w.x), Math.round(w.y)];
        setTextDraft("");
        return;
      }
      // وضع التحريك — من الأعلى للأسفل (آخر عنصر مرسوم بيُلتقط الأول).
      for (const td of [...state.visible].reverse()) {
        if (!hitTestDraw(td.draw, w.x - td.offsetX, w.y)) continue;
        const idx = drawIndexMap.get(td.draw);
        if (!idx) continue;
        dragRef.current = { ...idx, offsetX: td.offsetX, orig: td.draw, startW: w, startDraw: td.draw };
        dragPreviewRef.current = td.draw;
        setDragPreview(td.draw);
        return;
      }
    },
    [playing, svgPointToWorld, editMode, penColor, toolStrokeWidth, state.visible, drawIndexMap]
  );

  /** أشكال الأداة بنقاط polyline — المستطيل والدايرة والسهم بيتولدوا كمسارات. */
  const shapePoints = useCallback((kind: EditMode, a: [number, number], b: [number, number]): [number, number][] => {
    const [x1, y1] = a;
    const [x2, y2] = b;
    if (kind === "rect") return [[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]];
    if (kind === "ellipse") {
      const cx = (x1 + x2) / 2;
      const cy = (y1 + y2) / 2;
      const rx = Math.max(4, Math.abs(x2 - x1) / 2);
      const ry = Math.max(4, Math.abs(y2 - y1) / 2);
      const pts: [number, number][] = [];
      for (let i = 0; i <= 24; i++) {
        const angle = (i / 24) * Math.PI * 2;
        pts.push([Math.round(cx + rx * Math.cos(angle)), Math.round(cy + ry * Math.sin(angle))]);
      }
      return pts;
    }
    // سهم — الخط + رأسه (رسمة واحدة: نهاية → رأس ١ → نهاية → رأس ٢).
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const head = 16;
    const spread = Math.PI / 7;
    const h1: [number, number] = [Math.round(x2 - head * Math.cos(angle - spread)), Math.round(y2 - head * Math.sin(angle - spread))];
    const h2: [number, number] = [Math.round(x2 - head * Math.cos(angle + spread)), Math.round(y2 - head * Math.sin(angle + spread))];
    return [[x1, y1], [x2, y2], h1, [x2, y2], h2];
  }, []);

  const onEditPointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (editMode === "pen" || editMode === "highlighter") {
        const pen = penRef.current;
        if (!pen) return;
        const w = svgPointToWorld(e);
        const pts = pen.pts;
        const last = pts[pts.length - 1];
        if (pts.length >= MAX_ANNOTATION_POINTS || Math.hypot(w.x - last[0], w.y - last[1]) < 3) return;
        pts.push([Math.round(w.x), Math.round(w.y)]);
        setPenStroke({ pts: [...pts], color: penColor, width: toolStrokeWidth });
        return;
      }
      if (editMode === "rect" || editMode === "ellipse" || editMode === "arrow") {
        const start = shapeStartRef.current;
        if (!start) return;
        const w = svgPointToWorld(e);
        setPenStroke({ pts: shapePoints(editMode, start, [Math.round(w.x), Math.round(w.y)]), color: penColor });
        return;
      }
      if (editMode === "erase") {
        const w = svgPointToWorld(e);
        // بيمسح أي خط أقرب من 20 وحدة عالم من الماوس (نفس مساحة التعليقات).
        const ERASER_RADIUS = 20;
        let changed = false;
        (effectiveLesson.annotations ?? []).forEach((a, i) => {
          if (eraseSetRef.current.has(i)) return;
          if (a.pts.some((p) => Math.hypot(p[0] - w.x, p[1] - w.y) <= ERASER_RADIUS)) {
            eraseSetRef.current.add(i);
            changed = true;
          }
        });
        if (changed) setEraseCount(eraseSetRef.current.size);
        return;
      }
      const drag = dragRef.current;
      if (!drag) return;
      const w = svgPointToWorld(e);
      const next = clampDrawToBoard(
        translateDraw(drag.startDraw, w.x - drag.startW.x, w.y - drag.startW.y),
        drag.offsetX
      );
      dragPreviewRef.current = next;
      setDragPreview(next);
    },
    [editMode, penColor, toolStrokeWidth, svgPointToWorld, shapePoints, effectiveLesson]
  );

  /** رأس السهم بتاع الممحاة — بناء التعليق النهائي بعد كل أداة. */
  const annotationAfterErase = useCallback(
    () => (effectiveLesson.annotations ?? []).filter((_, i) => !eraseSetRef.current.has(i)),
    [effectiveLesson]
  );

  const onEditPointerUp = useCallback(() => {
    if (editMode === "pen" || editMode === "highlighter") {
      const pen = penRef.current;
      penRef.current = null;
      setPenStroke(null);
      if (!pen || pen.pts.length < 2) return;
      const annotations = [
        ...(effectiveLesson.annotations ?? []),
        { pts: pen.pts, color: penColor, width: editMode === "highlighter" ? 14 : undefined } satisfies WhiteboardAnnotation,
      ].slice(-MAX_ANNOTATIONS);
      commitWithHistory({ ...effectiveLesson, annotations });
      return;
    }
    if (editMode === "rect" || editMode === "ellipse" || editMode === "arrow") {
      const start = shapeStartRef.current;
      shapeStartRef.current = null;
      const stroke = penStroke;
      setPenStroke(null);
      if (!start || !stroke || stroke.pts.length < 2) return;
      const annotations = [
        ...(effectiveLesson.annotations ?? []),
        { pts: stroke.pts, color: penColor } satisfies WhiteboardAnnotation,
      ].slice(-MAX_ANNOTATIONS);
      commitWithHistory({ ...effectiveLesson, annotations });
      return;
    }
    if (editMode === "erase") {
      const kept = annotationAfterErase();
      const removed = eraseSetRef.current.size;
      eraseSetRef.current = new Set();
      setEraseCount(0);
      if (removed === 0) return;
      commitWithHistory({
        ...effectiveLesson,
        annotations: kept,
      });
      return;
    }
    const drag = dragRef.current;
    dragRef.current = null;
    const preview = dragPreviewRef.current;
    dragPreviewRef.current = null;
    setDragPreview(null);
    if (!drag || !preview || preview === drag.orig) return;
    commitWithHistory(replaceDraw(effectiveLesson, drag.ci, drag.si, drag.di, preview));
  }, [editMode, penColor, effectiveLesson, penStroke, commitWithHistory, annotationAfterErase]);

  /** ✍️ تأكيد النص — من خانة الشريط بعد ما الطالب داس على البورد. */
  const commitTextAnnotation = useCallback(() => {
    const anchor = textAnchorRef.current;
    const value = (textDraft ?? "").trim().slice(0, 120);
    textAnchorRef.current = null;
    setTextDraft(null);
    if (!anchor || !value) return;
    // المحلل بيطالب بنقطتين على الأقل — النقطة التانية إزاحة شكلية.
    const annotations = [
      ...(effectiveLesson.annotations ?? []),
      {
        pts: [anchor, [anchor[0] + 1, anchor[1] + 1]] as [number, number][],
        color: penColor,
        text: value,
      } satisfies WhiteboardAnnotation,
    ].slice(-MAX_ANNOTATIONS);
    commitWithHistory({ ...effectiveLesson, annotations });
  }, [textDraft, penColor, effectiveLesson, commitWithHistory]);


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
    async (dayIdLocal: string, index: number): Promise<{ url: string | null; duration: number | null; error?: string }> => {
      const info = await ensureChapterAudio(dayIdLocal, index);
      if (!info.ok) {
        // فشل فصل واحد ما يكملش بصمت — نعرض السبب بدل ما الطالب يفتكر الصوت عطل فجأة.
        setAudioMessage(`⚠️ صوت الفصل ${index + 1} مش متاح: ${info.error}`);
        return { url: null, duration: null, error: info.error };
      }
      // شفافية التكلفة: كل فصل بيتولد بيعرض اتحسب كام كريدت (المخزَّن = مجاني).
      if (info.cost > 0) {
        setAudioMessage(`🔊 صوت الفصل ${index + 1} جهز — اتحسب ${info.cost} كريدت (${info.provider}).`);
      }
      // null هنا معناه «ما اتقاستش المدة» مش «الصوت فشل» — الملف نفسه موجود وبيشتغل.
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
      if (!first.url) {
        // فشل توليد الملف نفسه ⇒ صوت المتصفح محليًا — التعليق بيتنطق مع الرسم.
        // قياس المدة (duration: null) مش سبب للنزول لمتصفح: الملف موجود وبيشتغل.
        browserSpeechRef.current = true;
        spokenChapterRef.current = -1;
        setAudioMode(false);
        setAudioMessage(
          `صوت السيرفر مش متاح (${first.error ?? "تعذر التوليد"}) — بنكمل بصوت المتصفح. 🔊 تاني هيجرب السيرفر.`
        );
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
      audio.play().catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "NotAllowedError") {
          setPlaying(false);
          setAudioMessage("المتصفح منع تشغيل الصوت تلقائيًا — دوس ▶ تاني.");
          return;
        }
        // ملف الصوت نفسه فشل في التحميل/الفك ⇒ نكمل بصوت المتصفح للفصل الحالي
        // بدل ما الصوت يقف فجأة والسبورة تكمّل في صمت.
        browserSpeechRef.current = true;
        spokenChapterRef.current = -1;
        setAudioMode(false);
        setAudioMessage("ملف صوت السيرفر مش قابل للتشغيل — بنكمل بصوت المتصفح.");
        setSeekNonce((n) => n + 1);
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
        const next = tRef.current + ((now - last) / 1000) * speedRef.current;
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
      /* 🎥 تنعيم الكاميرا — **تتبع ذكي**: يتحرك بس لما القلم يطلع من
         المنطقة الوسطى للشاشة، مش بيتمركز على كل رسمة فالبورد ثابت. */
      if (followPenRef.current) {
        const target = targetRef.current;
        const cam = cameraRef.current;
        const z = zoomRef.current || 1;
        const thresholdX = (WHITEBOARD_W / z) * 0.3;
        const thresholdY = (WHITEBOARD_H / z) * 0.3;
        const outside =
          Math.abs(target.x - cam.x) > thresholdX || Math.abs(target.y - cam.y) > thresholdY;
        if (outside) {
          const eased = {
            x: cam.x + (target.x - cam.x) * 0.07,
            y: cam.y + (target.y - cam.y) * 0.07,
          };
          cameraRef.current = eased;
          setCamera(eased);
        }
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
          className={`block w-full ${
            editMode === "pen" || editMode === "highlighter" || editMode === "text" || editMode === "rect" || editMode === "ellipse" || editMode === "arrow"
              ? "cursor-crosshair"
              : editMode === "move"
                ? "cursor-move"
                : panStartRef.current
                  ? "cursor-grabbing"
                  : "cursor-grab"
          }`}
          style={{ aspectRatio: `${WHITEBOARD_W} / ${WHITEBOARD_H}`, touchAction: "none" }}
          onPointerDown={editMode === "view" ? onBoardPointerDown : onEditPointerDown}
          onPointerMove={editMode === "view" ? onBoardPointerMove : onEditPointerMove}
          onPointerUp={editMode === "view" ? onBoardPointerUp : onEditPointerUp}
          onPointerCancel={editMode === "view" ? onBoardPointerUp : onEditPointerUp}
        >
          <g
            transform={`translate(${WHITEBOARD_W / 2} ${WHITEBOARD_H / 2}) scale(${zoom}) translate(${-camera.x} ${-camera.y})`}
          >
            {/* 📒 سطور الدفتر — خطوط أفقية خفيفة بتتحرك مع الكاميرا،
                والكلام بيبان مكتوب على سطور زي النوتة. */}
            {!examActive &&
              ruledLinesFor(effectiveLesson.chapters.length * WHITEBOARD_W).map((l, i) => (
                <line
                  key={`rl-${i}`}
                  x1={l.x1}
                  y1={l.y1}
                  x2={l.x2}
                  y2={l.y2}
                  stroke={INK}
                  strokeWidth={1}
                  opacity={0.07}
                />
              ))}
            {/* 🖼️ الصور طبقة خلفية — بتترندر الأول عشان الرسم اليدوي يفضل فوقها واضح.
                🎯 وضع الامتحان: الشرح كله مخفي — الطالب بيحل على لوحة نظيفة. */}
            {!examActive &&
              [...state.visible]
                .sort((a, b) => (a.draw.kind === "image" ? 0 : 1) - (b.draw.kind === "image" ? 0 : 1))
                .map((td, i) => (
                  <WhiteboardElement
                    key={`${td.start}-${i}`}
                    timed={dragPreview && dragRef.current?.orig === td.draw ? { ...td, draw: dragPreview } : td}
                    t={t}
                    index={i}
                    onClick={editMode === "view" ? onElementClick : undefined}
                    imageFileId={effectiveLesson.imageFileId}
                  />
                ))}
            {/* ✍️ كتابة الطالب — فوق كل شيء، بإحداثيات العالم (بتتحرك مع الكاميرا).
                الممحاة: الفهارس في eraseSet بقت معلّمة للمسح فبتختفي معاينة حيًا. */}
            {(effectiveLesson.annotations ?? []).map((a, i) => {
              if (eraseSetRef.current.has(i)) return null;
              if (a.text) {
                return (
                  <text
                    key={`ann-${i}`}
                    x={a.pts[0][0]}
                    y={a.pts[0][1]}
                    fill={annotationColor(a.color)}
                    fontSize={24}
                    fontWeight={700}
                    textAnchor="start"
                    style={{ direction: "rtl" }}
                  >
                    {a.text}
                  </text>
                );
              }
              const isHighlighter = (a.width ?? 3) > 6;
              return (
                <polyline
                  key={`ann-${i}`}
                  points={a.pts.map((p) => p.join(",")).join(" ")}
                  fill="none"
                  stroke={annotationColor(a.color)}
                  strokeWidth={a.width ?? 3}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity={isHighlighter ? 0.35 : 0.92}
                />
              );
            })}
            {penStroke && !penStroke.text && (
              <polyline
                points={penStroke.pts.map((p) => p.join(",")).join(" ")}
                fill="none"
                stroke={annotationColor(penStroke.color)}
                strokeWidth={penStroke.width ?? 3}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={(penStroke.width ?? 3) > 6 ? 0.35 : 0.92}
              />
            )}
            {/* ✍️ القلم المرئي — بيتحرك على سن الرسم كان حد بيكتب بإيده.
                موضعه دالة في t نفسه فالـ Seek بيستنسخه بالظبط. */}
            {!examActive &&
              (() => {
                const drawing = state.drawing;
                if (!drawing) return null;
                const reveal = Math.min(1, Math.max(0, (t - drawing.start) / Math.max(0.1, drawing.drawnAt - drawing.start)));
                if (reveal >= 1) return null;
                const tip = penTipFor(drawing.draw, reveal);
                return <PenCursor x={drawing.offsetX + tip.x} y={tip.y} t={t} />;
              })()}
            {/* 🩺 طبقة مدرّس ماجيك — رسوم توضيحية ثم علامات على كتابة الطالب.
                في وضع الامتحان بتظهر بس بعد تسليم الحل. */}
            {showTutorLayer &&
              tutorOverlays.map((o, i) => <TutorOverlayShape key={`tutor-ov-${i}`} o={o} />)}
            {showTutorLayer &&
              tutorMarks.map((m, i) => (
                <TutorMarkBadge key={`tutor-mk-${i}`} mark={m} annotation={(effectiveLesson.annotations ?? [])[m.index]} />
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
          <button
            type="button"
            onClick={cycleSpeed}
            className="rounded px-2 py-0.5 text-[11px] font-bold text-foreground/80 hover:bg-muted"
            title="سرعة التشغيل — بتأثر على الإلقاء والصوت معًا"
            aria-label={`سرعة التشغيل: ${speed}x`}
          >
            ⚡ {speed}x
          </button>
        </div>
      </div>

      {/* ✏️ أدوات التحرير — تحريك العناصر والكتابة بالقلم (والتعديل بيتحفظ تلقائي) */}
      <div className="flex flex-wrap items-center gap-1 rounded-lg border border-muted bg-muted/40 px-2 py-1 text-xs">
        <span className="text-foreground/60">تحرير:</span>
        {(
          [
            { mode: "view" as EditMode, label: "👁️ مشاهدة", title: "تشغيل وتصفح عادي" },
            { mode: "move" as EditMode, label: "✏️ تحريك", title: "اسحب أي عنصر لتغيير مكانه" },
          ] as const
        ).map(({ mode, label, title }) => (
          <button
            key={mode}
            type="button"
            disabled={playing}
            title={title}
            onClick={() => setEditMode(mode)}
            aria-pressed={editMode === mode}
            className={`rounded px-2 py-0.5 transition-colors disabled:opacity-40 ${
              editMode === mode ? "bg-primary font-bold text-primary-foreground" : "text-foreground/80 hover:bg-muted"
            }`}
          >
            {label}
          </button>
        ))}
        {/* 🖌️ أدوات الرسم — قلم/هايلايتر/ممحاة/نص/أشكال */}
        {DRAW_TOOLS.map(({ mode, label, title }) => (
          <button
            key={mode}
            type="button"
            disabled={playing}
            title={title}
            onClick={() => setEditMode(mode)}
            aria-pressed={editMode === mode}
            className={`rounded px-2 py-0.5 transition-colors disabled:opacity-40 ${
              editMode === mode ? "bg-primary font-bold text-primary-foreground" : "text-foreground/80 hover:bg-muted"
            }`}
          >
            {label}
          </button>
        ))}
        {(editMode === "pen" || editMode === "highlighter" || editMode === "text" || editMode === "rect" || editMode === "ellipse" || editMode === "arrow") && (
          <>
            <span className="mx-1 h-4 w-px bg-foreground/20" aria-hidden />
            {DRAW_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setPenColor(c)}
                aria-label={`لون القلم: ${c}`}
                aria-pressed={penColor === c}
                className={`h-5 w-5 rounded-full border-2 ${penColor === c ? "border-primary" : "border-transparent"}`}
                style={{ background: annotationColor(c) }}
              />
            ))}
          </>
        )}
        {/* ✍️ مسودة النص — بعد ما الطالب داس على البورد بأداة النص */}
        {editMode === "text" && textDraft !== null && (
          <input
            type="text"
            autoFocus
            value={textDraft}
            onChange={(e) => setTextDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitTextAnnotation();
              if (e.key === "Escape") {
                textAnchorRef.current = null;
                setTextDraft(null);
              }
            }}
            maxLength={120}
            placeholder="اكتب النص ودوس Enter…"
            aria-label="نص جديد على السبورة"
            className="w-40 rounded border px-2 py-0.5 text-xs"
          />
        )}
        <span className="mx-1 h-4 w-px bg-foreground/20" aria-hidden />
        <button
          type="button"
          disabled={playing || !historyState.canUndo}
          onClick={undoEdit}
          className="rounded px-2 py-0.5 text-foreground/80 hover:bg-muted disabled:opacity-40"
          title="تراجع عن آخر تعديل"
        >
          ↩️ تراجع
        </button>
        <button
          type="button"
          disabled={playing || !historyState.canRedo}
          onClick={redoEdit}
          className="rounded px-2 py-0.5 text-foreground/80 hover:bg-muted disabled:opacity-40"
          title="إعادة التعديل المتراجع عنه"
        >
          ↪️ إعادة
        </button>
        <button
          type="button"
          disabled={playing || !(effectiveLesson.annotations?.length ?? 0)}
          onClick={() => commitWithHistory({ ...effectiveLesson, annotations: [] })}
          className="rounded px-2 py-0.5 text-foreground/80 hover:bg-muted disabled:opacity-40"
          title="مسح كل الكتابة"
        >
          🧹 مسح الكل
        </button>
        {editMode === "erase" && eraseCount > 0 && (
          <span className="text-[11px] text-foreground/70">🧽 معلّم للمسح: {eraseCount}</span>
        )}
        {/* 🩺 مدرّس ماجيك — فهم الكتابة والتصحيح ووضع الامتحان */}
        <span className="mx-1 h-4 w-px bg-foreground/20" aria-hidden />
        {!examActive && (
          <>
            <button
              type="button"
              disabled={playing || tutorBusy || !(effectiveLesson.annotations?.length ?? 0)}
              onClick={() => void requestTutorFeedback("understand")}
              className="rounded px-2 py-0.5 text-foreground/80 hover:bg-muted disabled:opacity-40"
              title="مدرّس ماجيك يقرا اللي كتبته ويشرحه"
            >
              🧠 افهم كتابتي
            </button>
            <button
              type="button"
              disabled={playing || tutorBusy || !(effectiveLesson.annotations?.length ?? 0)}
              onClick={() => void requestTutorFeedback("check")}
              className="rounded px-2 py-0.5 text-foreground/80 hover:bg-muted disabled:opacity-40"
              title="تصحيح حلّك عنصر عنصر على نفس اللوحة"
            >
              ✅ صحّح حلي
            </button>
            <button
              type="button"
              disabled={playing || tutorBusy}
              onClick={toggleExamMode}
              className="rounded px-2 py-0.5 text-foreground/80 hover:bg-muted disabled:opacity-40"
              title="الشرح يختفي — تحل على السبورة من غير مساعدة وبعدين يتقيّم حلّك"
            >
              🎯 وضع الامتحان
            </button>
          </>
        )}
        {examMode === "solving" && (
          <>
            <button
              type="button"
              disabled={tutorBusy || !(effectiveLesson.annotations?.length ?? 0)}
              onClick={submitExam}
              className="rounded bg-primary px-2 py-0.5 font-bold text-primary-foreground disabled:opacity-40"
              title="خلّص حلّك؟ ابعتها لمدرّس ماجيك يتقيّمها"
            >
              📋 سلّم الحل
            </button>
            <button
              type="button"
              onClick={toggleExamMode}
              className="rounded px-2 py-0.5 text-foreground/80 hover:bg-muted"
              title="إلغاء وضع الامتحان ورجوع للشرح"
            >
              ✖️ إلغاء
            </button>
            <input
              type="text"
              value={feedbackQuestion}
              onChange={(e) => setFeedbackQuestion(e.target.value)}
              maxLength={400}
              placeholder="المطلوب في المسألة (اختياري)…"
              aria-label="المطلوب في المسألة"
              className="w-48 rounded border px-2 py-0.5 text-xs"
            />
          </>
        )}
        {examMode === "reviewed" && (
          <>
            <button
              type="button"
              disabled={tutorBusy}
              onClick={submitExam}
              className="rounded px-2 py-0.5 text-foreground/80 hover:bg-muted disabled:opacity-40"
              title="تقييم جديد بعد ما عدّلت حلك"
            >
              🔄 أعد التقييم
            </button>
            <button
              type="button"
              onClick={toggleExamMode}
              className="rounded px-2 py-0.5 text-foreground/80 hover:bg-muted"
              title="رجوع للشرح"
            >
              🔙 رجوع للشرح
            </button>
          </>
        )}
        {(tutorMarks.length > 0 || tutorOverlays.length > 0 || tutorFeedback) && (
          <button
            type="button"
            disabled={tutorBusy}
            onClick={clearTutorFeedback}
            className="rounded px-2 py-0.5 text-foreground/70 hover:bg-muted disabled:opacity-40"
            title="مسح علامات ورسوم المدرّس — كتابتك تفضل"
          >
            🩹 امسح التصحيح
          </button>
        )}
      </div>

      {/* 🧠 شريط طلب التصحيح — سؤال اختياري + حالة الطلب */}
      {!examActive && (tutorBusy || tutorMessage || editMode === "pen" || editMode === "text") && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-muted bg-muted/40 px-2 py-1 text-xs">
          <label className="text-foreground/70" htmlFor="tutor-question">
            سؤالك للمدرّس (اختياري):
          </label>
          <input
            id="tutor-question"
            type="text"
            value={feedbackQuestion}
            onChange={(e) => setFeedbackQuestion(e.target.value)}
            maxLength={400}
            placeholder="مثال: ده حل مسألة التفريغ — صح ولا فيه غلطة؟"
            className="w-64 rounded border px-2 py-0.5 text-xs"
          />
          {tutorBusy && <span className="font-bold text-primary">⏳ مدرّس ماجيك بيقرا كتابتك…</span>}
          {tutorMessage && <span className="font-bold text-[var(--wb-amber,#D97706)]">{tutorMessage}</span>}
        </div>
      )}

      {/* 📋 تقرير التصحيح/الامتحان — بيتحفظ مع اللوحة وبيفضل بعد إعادة الفتح */}
      {showTutorLayer && tutorFeedback?.commentary && (
        <div
          dir="rtl"
          className="rounded-xl border border-[var(--wb-bg-edge)] bg-[var(--wb-bg)] p-3 text-[13px]"
          aria-label="تقرير مدرّس ماجيك"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="font-bold text-foreground">🩺 مدرّس ماجيك</p>
            {typeof tutorFeedback.score === "number" && (
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                  tutorFeedback.score >= 75
                    ? "bg-green-100 text-green-800"
                    : tutorFeedback.score >= 50
                      ? "bg-amber-100 text-amber-800"
                      : "bg-red-100 text-red-800"
                }`}
              >
                الدرجة: {tutorFeedback.score}/100
              </span>
            )}
          </div>
          <p className="mt-1 leading-relaxed text-foreground/90">{tutorFeedback.commentary}</p>
          {((tutorFeedback.strengths?.length ?? 0) > 0 || (tutorFeedback.weakSpots?.length ?? 0) > 0) && (
            <div className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
              {(tutorFeedback.strengths?.length ?? 0) > 0 && (
                <ul className="list-inside list-disc text-green-700">
                  {tutorFeedback.strengths!.map((s, i) => (
                    <li key={`str-${i}`}>✅ {s}</li>
                  ))}
                </ul>
              )}
              {(tutorFeedback.weakSpots?.length ?? 0) > 0 && (
                <ul className="list-inside list-disc text-amber-700">
                  {tutorFeedback.weakSpots!.map((w, i) => (
                    <li key={`weak-${i}`}>💡 {w}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {tutorMarks.length > 0 && (
            <ul className="mt-2 space-y-0.5 text-xs text-foreground/80">
              {tutorMarks
                .filter((m) => m.note)
                .slice(0, 10)
                .map((m, i) => (
                  <li key={`note-${i}`}>
                    {m.verdict === "correct" ? "✓" : m.verdict === "wrong" ? "✗" : "؟"} العنصر {m.index + 1}: {m.note}
                  </li>
                ))}
            </ul>
          )}
        </div>
      )}

      {/* التعليق الحالي — مخفي في وضع الامتحان عشان ميبقاش إجابة قدام الطالب */}
      {!examActive && (
        <p
          aria-live="polite"
          className="min-h-[2.5rem] rounded-lg bg-muted px-4 py-2 text-sm leading-relaxed text-foreground/90"
        >
          {state.narration ?? "—"}
        </p>
      )}

      {/* 🧠 سؤال الفصل — بيظهر لما الفصل يبدأ، تصحيح فوري محلي (صفر تكلفة) */}
      {!examActive &&
        (() => {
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

/**
 * ✍️ نص بيكتب وحدة وحدة على سطر الدفتر — بهالة بلون البورد حول الحروف
 * (paint-order stroke) عشان مقروء فوق الأشكال من غير ما يغطيها.
 */
function WritingText({
  text,
  x,
  y,
  fontSize,
  reveal,
  fill = INK,
}: {
  text: string;
  x: number;
  y: number;
  fontSize: number;
  reveal: number;
  /** لون النص — من الألوان الدلالية (red/blue/green/amber) للوضوح. */
  fill?: string;
}) {
  const units = writingUnits(text);
  const n = Math.max(1, units.length);
  return (
      <text
        x={x}
        y={y}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={fontSize}
        fontWeight={700}
        fill={fill}
        /* 🖊️ هالة بلون البورد حول الحروف نفسها (paint-order) — مقروء فوق
           الأشكال من غير مستطيل بيغطي الرسم underneath. */
        stroke={CSS_SCHEME.background}
        strokeWidth={Math.max(3, fontSize * 0.16)}
        strokeLinejoin="round"
        style={{ direction: "rtl", paintOrder: "stroke" }}
      >
        {units.map((u, i) => (
          <tspan key={i} opacity={Math.min(1, Math.max(0, reveal * n - i))}>
            {u.text}
            {u.space ? " " : ""}
          </tspan>
        ))}
      </text>
  );
}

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
    draw.kind === "image"
      ? draw.src ??
        (imageFileId ? `/api/files/${imageFileId}/pages/${draw.page}/image` : null)
      : null;

  const handleClick = onClick ? () => onClick(draw) : undefined;
  const interactive = Boolean(onClick);

  /* ✍️ الكلام بيكتب وحدة وحدة (كلمة/حرف) على سطر الدفتر — WritingText.
     🎨 النص بياخد اللون الدلالي للرسم (red/blue/green/amber) للوضوح. */
  const fontSize = draw.kind === "text" ? draw.size ?? 30 : 27;
  const textFill = textColorFor(CSS_SCHEME, draw.color);
  const center = draw.kind === "text" ? { x: draw.x, y: draw.y } : labelPosition(draw);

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
        <WritingText text={draw.label} x={center.x} y={center.y} fontSize={fontSize} reveal={reveal} fill={textFill} />
      )}
      {draw.kind === "text" && (
        <WritingText text={draw.text} x={draw.x} y={draw.y} fontSize={fontSize} reveal={reveal} fill={textFill} />
      )}
    </g>
  );
}

/* ───────────────────── ✍️ القلم المرئي ───────────────────── */

/**
 * قلم بيتحرك على سن الرسم — كان حد بيمسكه وبيكتب.
 * مفيش CSS animation: الموضع والاهتزاز دالة في t نفسها، فالـ Seek
 * بيرجّع نفس الكادر بالظبط (نفس فلسفة باقي السبورة).
 */
function PenCursor({ x, y, t }: { x: number; y: number; t: number }) {
  /* اهتزاز خفيف أثناء الكتابة — دوري في t فمفيش حالة بصرية بتبوظ. */
  const bob = Math.sin(t * 7) * 1.2;
  const tilt = Math.sin(t * 3.5) * 2;
  return (
    <g
      transform={`translate(${x} ${y + bob}) rotate(${-38 + tilt})`}
      pointerEvents="none"
      aria-hidden="true"
    >
      {/* ظل صغير تحت السن — بيثبت القلم على البورد بصريًا */}
      <ellipse cx={0} cy={2} rx={5} ry={2} fill="rgba(0,0,0,0.18)" />
      {/* جسم القلم */}
      <rect x={-3.5} y={-34} width={7} height={26} rx={2.5} fill={CSS_SCHEME.accent} stroke="rgba(0,0,0,0.25)" strokeWidth={0.8} />
      {/* معدن القلم */}
      <path d="M -3.5 -8 L 3.5 -8 L 2 -2 L -2 -2 Z" fill="var(--wb-ink-soft, #9C93B8)" stroke="rgba(0,0,0,0.2)" strokeWidth={0.6} />
      {/* السن — رأس الكتابة */}
      <path d="M -2 -2 L 2 -2 L 0 3 Z" fill={CSS_SCHEME.ink} />
      {/* نقطة الحبر — بتلمع على سن الرسم */}
      <circle cx={0} cy={3.5} r={1.6} fill={CSS_SCHEME.accent} opacity={0.9} />
    </g>
  );
}
