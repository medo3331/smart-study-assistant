"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";

/* ==========================================================================
   FloatingWindow — النافذة العائمة المشتركة لكل أدوات الـ Studio (مطلب «إعادة
   هيكلة مساحة العمل»): تعميم نمط NotebookPanel العائمة على مكوّن واحد.

   • سحب من الهيدر لأي مكان (pointer events + clamping داخل الشاشة).
   • resize من الحافة السفلية/اليسرى والزاوية (مقبض واضح) + زر تكبير.
   • تصغير لـ pill عائم بيرجّعها.
   • إغلاق (✕) بيتحفظ لكل درس، وزر الاستعادة العائم بيرجّعها.
   • إحضار للأمام (focus stack) عند الضغط — أعلى z-index بين النوافذ.
   • حفظ الموضع والحجم والحالة في localStorage لكل نافذة لكل درس:
     `lesson-float:<dayId>:<id>` (ملاحظة: مواضع النوتة القديمة بتتقرا من
     `lesson-notes-float:<dayId>` كـ fallback مرة واحدة).
   • الموبايل (< lg): mobile="sheet" ⇒ bottom sheet زي ما هي ·
     mobile="desktop-only" ⇒ النافذة بتفضل mounted-but-hidden تحت الـ xl
     (لمن يحتاج الـ children يعيشوا — زي سلوتة الشات) والتاب هو السطح.
   ========================================================================== */

type FloatPos = { x: number; y: number };
type FloatSize = { w: number; h: number };

export type FloatingWindowState = {
  pos: FloatPos | null;
  size: FloatSize | null;
  minimized: boolean;
  hidden: boolean;
};

/** عدّاد الـ z-index المشترك — آخر نافذة اتعمل عليها ضغط بتاخد أعلى قيمة. */
let topFloatZ = 65;

function isSmallViewport(): boolean {
  return typeof window !== "undefined" && window.innerWidth < 1024;
}

function isBelowXl(): boolean {
  return typeof window !== "undefined" && window.innerWidth < 1280;
}

function clampPos(pos: FloatPos): FloatPos {
  const margin = 8;
  const width = typeof window !== "undefined" ? window.innerWidth : 1024;
  const height = typeof window !== "undefined" ? window.innerHeight : 768;
  return {
    x: Math.min(Math.max(pos.x, margin), Math.max(margin, width - 200)),
    y: Math.min(Math.max(pos.y, margin), Math.max(margin, height - 120)),
  };
}

function clampSize(size: FloatSize, min: FloatSize): FloatSize {
  const width = typeof window !== "undefined" ? window.innerWidth : 1024;
  const height = typeof window !== "undefined" ? window.innerHeight : 768;
  return {
    w: Math.min(Math.max(size.w, min.w), Math.max(min.w, width - 24)),
    h: Math.min(Math.max(size.h, min.h), Math.max(min.h, height - 24)),
  };
}

/** قراءة الحالة المحفوظة — best-effort: أي شكل تالف ⇒ الافتراضي.
 *  ⚠️ الحجم المحفوظ بيتصلّح ضد الحد الأدنى **بتاع النافذة دي** (مش حد عام):
 *  حجم قديم أصغر من الأرضية (كان بيسبب انضغاط الـ Tutor وطيران مكان
 *  الكتابة) بيرجع لحجم صالح عند التحميل. */
function readFloatState(dayId: string, id: string, min: FloatSize): FloatingWindowState {
  const fallback: FloatingWindowState = { pos: null, size: null, minimized: false, hidden: false };
  if (typeof window === "undefined") return fallback;
  try {
    const raw =
      localStorage.getItem(`lesson-float:${dayId}:${id}`) ??
      // ترحيل مواضع النوتة القديمة (المفتاح قبل التعميم).
      (id === "notebook" ? localStorage.getItem(`lesson-notes-float:${dayId}`) : null);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<FloatingWindowState>;
    return {
      pos:
        parsed.pos && typeof parsed.pos.x === "number" && typeof parsed.pos.y === "number"
          ? clampPos(parsed.pos)
          : null,
      size:
        parsed.size && typeof parsed.size.w === "number" && typeof parsed.size.h === "number"
          ? clampSize(parsed.size, min)
          : null,
      minimized: parsed.minimized === true,
      hidden: parsed.hidden === true,
    };
  } catch {
    return fallback;
  }
}

/** الموضع الافتراضي: فوق شمال مساحة العمل (RTL — بعيد عن الـ Navigator). */
function defaultPosition(): FloatPos {
  const width = typeof window !== "undefined" ? window.innerWidth : 1024;
  return { x: Math.max(16, Math.round(width * 0.12)), y: 96 };
}

export default function FloatingWindow({
  id,
  dayId,
  title,
  icon,
  open,
  onOpen,
  onClose,
  onVisibleChange,
  width = 560,
  height = 420,
  minWidth = 320,
  minHeight = 240,
  mobile = "sheet",
  headerExtra,
  children,
  restoreLabel,
  ariaLabel,
}: {
  id: string;
  dayId: string;
  title: string;
  icon?: string;
  /** مفتوحة منطقيًا (من الـ provider) — الإغلاق (✕) بيحصل داخليًا وبيتحفظ. */
  open: boolean;
  /** الضغط على زر الاستعادة العائم (لو الـ provider محتاج يعرف). */
  onOpen?: () => void;
  /** تنظيف إضافي عند الإغلاق (✕) — الإخفاء نفسه داخلي ومحفوظ. */
  onClose?: () => void;
  /** إشعار تغيّر الظهور الفعلي — لمن يربط مواضع الـ DOM بالحالة. */
  onVisibleChange?: (shown: boolean) => void;
  width?: number;
  height?: number;
  minWidth?: number;
  minHeight?: number;
  /** sheet = bottom sheet على الموبايل · desktop-only = مخفية تحت الـ xl (children mounted). */
  mobile?: "sheet" | "desktop-only";
  /** أزرار إضافية جوّه الهيدر (قبل أزرار النافذة). */
  headerExtra?: React.ReactNode;
  children: React.ReactNode;
  /** نص زر الاستعادة العائم — لو مش مبعوت، مفيش زر استعادة. */
  restoreLabel?: string;
  ariaLabel?: string;
}) {
  const [state, setState] = useState<FloatingWindowState>({ pos: null, size: null, minimized: false, hidden: false });
  const [hydrated, setHydrated] = useState(false);
  const [z, setZ] = useState(() => ++topFloatZ);
  const [smallViewport, setSmallViewport] = useState(false);

  // ── الاستمرارية: قراءة الحالة المحفوظة لكل درس (بتصلّح الحجم الأصغر من الأرضية) ──
  useEffect(() => {
    // مزامنة مع نظام خارجي (localStorage) — نفس نمط LessonProgressPanel المعتمد.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState(readFloatState(dayId, id, { w: minWidth, h: minHeight }));
    setHydrated(true);
  }, [dayId, id, minWidth, minHeight]);

  const persist = useCallback(
    (next: FloatingWindowState) => {
      setState(next);
      try {
        localStorage.setItem(`lesson-float:${dayId}:${id}`, JSON.stringify(next));
      } catch {
        /* تجاهل */
      }
    },
    [dayId, id]
  );


  // تتبّع حجم الشاشة (السحب/الـ resize ديسكتوب بس — bottom sheet هناك).
  useEffect(() => {
    const update = () => setSmallViewport(isSmallViewport());
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  // فتح من أي مصدر (تاب/قائمة إضافة) بيلغي الإخفاء المحفوظ.
  useEffect(() => {
    if (open && state.hidden && hydrated) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- إلغاء الإخفاء المحفوظ لما النافذة تتفتح من أي مصدر.
      persist({ ...state, hidden: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- عند تغيّر الفتح/الاستعداد بس.
  }, [open, hydrated]);

  const isSheet = mobile === "sheet" && smallViewport;
  const belowXl = mobile === "desktop-only" && isBelowXl();
  /** ظاهرة فعلًا للطالب دلوقتي (المصغّرة مش «ظاهرة» — pill بس). */
  const shown = open && !state.hidden && hydrated && !state.minimized;

  useEffect(() => {
    onVisibleChange?.(shown && !belowXl);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- إشعار تغيّر الظهور بس.
  }, [shown, belowXl]);

  const bringToFront = useCallback(() => setZ(++topFloatZ), []);

  // ── السحب من الهيدر (ديسكتوب بس) ──
  const dragRef = useRef<{ startX: number; startY: number; baseX: number; baseY: number } | null>(null);
  const pos = state.pos ?? defaultPosition();

  const onHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isSheet || state.minimized) return;
    if ((e.target as HTMLElement).closest("button")) return;
    bringToFront();
    dragRef.current = { startX: e.clientX, startY: e.clientY, baseX: pos.x, baseY: pos.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const next = clampPos({ x: drag.baseX + (e.clientX - drag.startX), y: drag.baseY + (e.clientY - drag.startY) });
    setState((prev) => ({ ...prev, pos: next }));
  };

  const onHeaderPointerUp = () => {
    if (!dragRef.current) return;
    dragRef.current = null;
    persist(state);
  };

  // ── الـ resize من الحافة السفلية/اليسرى والزاوية (ديسكتوب بس) ──
  const resizeRef = useRef<{ startX: number; startY: number; baseW: number; baseH: number; edge: string } | null>(null);
  const size = state.size ?? { w: width, h: height };

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isSheet || state.minimized) return;
    e.stopPropagation();
    bringToFront();
    const edge = e.currentTarget.dataset.edge ?? "";
    resizeRef.current = { startX: e.clientX, startY: e.clientY, baseW: size.w, baseH: size.h, edge };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const resize = resizeRef.current;
    if (!resize) return;
    const dx = e.clientX - resize.startX;
    const dy = e.clientY - resize.startY;
    const next = clampSize(
      {
        // الحافة اليسرى (left ثابت) بتوسّع لليسار بصريًا في الـ RTL — نقصّ من العرض.
        w: resize.baseW + (resize.edge.includes("right") ? dx : resize.edge.includes("left") ? -dx : 0),
        h: resize.baseH + (resize.edge.includes("bottom") ? dy : 0),
      },
      { w: minWidth, h: minHeight }
    );
    setState((prev) => ({ ...prev, size: next }));
  };

  const onResizePointerUp = () => {
    if (!resizeRef.current) return;
    resizeRef.current = null;
    persist(state);
  };

  const handleClose = () => {
    persist({ ...state, hidden: true });
    onClose?.();
  };

  const handleRestore = () => {
    persist({ ...state, hidden: false, minimized: false });
    onOpen?.();
  };

  const toggleMaximize = () => {
    const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
    const vh = typeof window !== "undefined" ? window.innerHeight : 768;
    const maximized = state.size != null && state.size.w >= vw - 60;
    persist({
      ...state,
      size: maximized ? null : { w: Math.max(minWidth, vw - 48), h: Math.max(minHeight, vh - 160) },
      pos: maximized ? state.pos : { x: 24, y: 88 },
    });
  };

  const windowButtons = (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => persist({ ...state, minimized: !state.minimized })}
        className="btn btn-quiet text-[11px] px-2.5 py-1.5"
        aria-label={state.minimized ? `استعادة ${title}` : `تصغير ${title}`}
        title={state.minimized ? "استعادة" : "تصغير"}
      >
        ─
      </button>
      {!state.minimized && (
        <button
          type="button"
          onClick={toggleMaximize}
          className="btn btn-quiet text-[11px] px-2.5 py-1.5"
          aria-label={`تكبير ${title}`}
          title="تكبير"
        >
          ⤢
        </button>
      )}
      <button
        type="button"
        onClick={handleClose}
        className="btn btn-quiet text-[11px] px-2.5 py-1.5"
        aria-label={`إغلاق ${title}`}
      >
        ✕
      </button>
    </div>
  );

  /** زر الاستعادة العائم — النافذة مقفولة (✕) أو مش مفتوحة من الأساس. */
  const showRestore = Boolean(restoreLabel) && hydrated && !belowXl && !shown && !state.minimized;

  return (
    <>
      <AnimatePresence>
        {shown && (
          <motion.div
            key={`float-${id}`}
            initial={{ opacity: 0, y: 40 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 40 }}
            transition={{ duration: 0.2 }}
            dir="rtl"
            className={
              belowXl
                ? "hidden xl:block"
                : isSheet
                  ? "fixed inset-x-0 bottom-0 z-[65] mx-auto w-full px-3 pb-3"
                  : "fixed z-[65]"
            }
            style={isSheet || belowXl ? undefined : { left: pos.x, top: pos.y, zIndex: z, width: size.w }}
            role="complementary"
            aria-label={ariaLabel ?? title}
            onPointerDown={bringToFront}
          >
            <div
              className="relative rounded-2xl border border-[var(--border)] bg-[var(--card-primary)] shadow-[0_8px_40px_var(--shadow)] overflow-hidden flex flex-col"
              style={isSheet ? undefined : { height: size.h }}
            >
              {/* ─── الهيدر: مقبض السحب + الاسم + الأزرار (تصغير/تكبير/إغلاق) ─── */}
              <div
                onPointerDown={onHeaderPointerDown}
                onPointerMove={onHeaderPointerMove}
                onPointerUp={onHeaderPointerUp}
                className={`flex items-center justify-between gap-2 px-4 py-2.5 border-b border-[var(--border)] bg-[var(--card-secondary)] shrink-0 ${
                  isSheet ? "" : "cursor-grab active:cursor-grabbing select-none touch-none"
                }`}
              >
                <span className="text-[12.5px] font-bold text-ink flex items-center gap-1.5 min-w-0">
                  {!isSheet && <span aria-hidden className="text-ink-soft text-[10px]">⠿</span>}
                  {icon && <span aria-hidden>{icon}</span>}
                  <span className="truncate">{title}</span>
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {headerExtra}
                  {windowButtons}
                </div>
              </div>

              {/* ─── الجسم ─── */}
              <div className="flex-1 min-h-0 overflow-hidden">{children}</div>

              {/* ─── مقابض الـ resize (ديسكتوب بس): الحافة السفلية + اليسرى + الزاوية ─── */}
              {!isSheet && (
                <>
                  <div
                    onPointerDown={startResize} data-edge="bottom"
                    onPointerMove={onResizePointerMove}
                    onPointerUp={onResizePointerUp}
                    className="absolute bottom-0 inset-x-0 h-1.5 cursor-ns-resize touch-none"
                    aria-hidden
                  />
                  <div
                    onPointerDown={startResize} data-edge="left"
                    onPointerMove={onResizePointerMove}
                    onPointerUp={onResizePointerUp}
                    className="absolute bottom-0 top-0 left-0 w-1.5 cursor-ew-resize touch-none"
                    aria-hidden
                  />
                  <div
                    onPointerDown={startResize} data-edge="bottom-left"
                    onPointerMove={onResizePointerMove}
                    onPointerUp={onResizePointerUp}
                    className="absolute bottom-0 left-0 h-4 w-4 cursor-nesw-resize touch-none"
                    aria-hidden
                  />
                </>
              )}
            </div>
          </motion.div>
        )}

        {/* ─── المصغّرة: pill عائم بيرجّع النافذة ─── */}
        {!belowXl && shown === false && state.minimized && hydrated && open && !state.hidden && (
          <motion.button
            key={`float-min-${id}`}
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={{ duration: 0.15 }}
            type="button"
            onClick={() => persist({ ...state, minimized: false })}
            className={`fixed ${isSheet ? "bottom-24 inset-x-0 mx-auto w-fit" : "bottom-24 left-4"} z-[65] inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--card-primary)] px-3.5 h-10 text-[11.5px] font-bold text-ink shadow-[0_8px_24px_var(--shadow)]`}
            aria-label={`استعادة ${title}`}
          >
            {icon && <span aria-hidden>{icon}</span>}
            {title}
          </motion.button>
        )}
      </AnimatePresence>

      {/* ─── زر الاستعادة العائم — النافذة مقفولة/مش مفتوحة ─── */}
      {showRestore && (
        <button
          type="button"
          onClick={handleRestore}
          className="fixed bottom-36 left-4 z-[64] inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--card-primary)]/90 backdrop-blur px-3.5 h-10 text-[11.5px] font-bold text-ink-soft hover:text-ink shadow-[0_6px_20px_var(--shadow)] transition"
          aria-label={restoreLabel}
        >
          {icon && <span aria-hidden>{icon}</span>}
          {restoreLabel}
        </button>
      )}
    </>
  );
}
