"use client";

/**
 * WhiteboardSection — قسم «الشرح المرئي على السبورة» جوه تاب افهم.
 *
 * - جلب الدرس المرئي المحفوظ (GET) — أو توليده مرة واحدة (POST) بزر.
 * - الضغط على أي عنصر مرسوم ⇒ برومبت جاهز للـ Tutor عبر القناة الموجودة
 *   (sendTutorPrompt + openDock("tutor")) — من غير أي منطق شات جديد.
 * - التوليد والعرض والصوت كله في Whiteboard — القسم ده ربط بس.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Whiteboard } from "./Whiteboard";
import { SplitFileViewer, type SplitFileInfo } from "./SplitFileViewer";
import { UnifiedChat } from "@/components/unified-ai/UnifiedChat";
import { matchNotebookCommand, matchWhiteboardCommand } from "@/lib/lesson/whiteboard/commands";
import type { WhiteboardVersionSummary } from "@/lib/lesson/whiteboard/versions";
import { buildWhiteboardTimeline } from "@/lib/lesson/whiteboard/timeline";
import { readWhiteboardLesson, type DrawElement, type ImageDraw, type WhiteboardLesson } from "@/lib/lesson/whiteboard/types";
import { layoutWhiteboardLesson } from "@/lib/lesson/whiteboard/layout";
import { exportWhiteboardPdf, exportWhiteboardPng, whiteboardPngDataUrl } from "@/lib/lesson/whiteboard/export-whiteboard";
import { downloadWhiteboardVideo, shareWhiteboardVideo, type VideoExportProgress } from "@/lib/lesson/whiteboard/export-whiteboard-video";
import { trackEvent } from "@/lib/growth/track";
import { getCreditCost } from "@/lib/ai/credit-pricing";
import { useLessonStudio, type NotebookDraft } from "@/app/lesson/[dayId]/studio/LessonStudioProvider";
import AddToNotebookMenu from "@/app/lesson/[dayId]/studio/tools/AddToNotebookMenu";

type LoadState =
  | { kind: "loading" }
  | { kind: "none" } // مفيش درس محفوظ — زر التوليد
  | { kind: "ready"; lesson: WhiteboardLesson }
  | { kind: "error"; message: string };

/** مصدر الشرح — الطالب بيختاره قبل التوليد (مطابق لراوت السبورة). */
type SourceChoice = "lesson" | "lecture" | "file" | "text" | "ai";

const SOURCE_OPTIONS: { kind: SourceChoice; label: string; hint: string }[] = [
  { kind: "lesson", label: "📎 ملفات الدرس", hint: "المادة المرفوعة والشرح المحفوظ للدرس" },
  { kind: "lecture", label: "🎙️ محاضرة من مساحة العمل", hint: "تفريغ محاضرة عندك في المنصة" },
  { kind: "file", label: "📄 ملف", hint: "ارفع ملف جديد أو اختار من مكتبتك — بنقراه ونشرحه" },
  { kind: "text", label: "📝 نص أكتبه", hint: "الصق ملخص أو محتوى الدرس بنفسك" },
  { kind: "ai", label: "🤖 شرح بالذكاء الاصطناعي", hint: "Magic يكتب شرح المدرّس للموضوع من الصفر — أغلى" },
];

type LectureOption = { id: string; title: string; hasTranscript: boolean };
type WorkspaceFileOption = { id: string; name: string; fileType?: string };

/** لوحة التوليد المفتوحة — المصدر المختار قبل التنفيذ.
 *  voiceRequest: تسجيل صوتي اترفصّل — طلب الطالب (مثلاً «اشرحلي الجزء
 *  بتاع الألياف») بيتحقن كتركيز فوق المصدر المختار. */
type Pending = {
  force: boolean;
  source: SourceChoice;
  lectureId: string;
  fileId: string;
  text: string;
  voiceRequest: string;
};

/** 🎛️ تحكيم الطالب قبل التوليد — بيتحقن في البرومبت (صفر تكلفة). */
type Steer = {
  mode: "standard" | "deep";
  depth: "standard" | "quick" | "deep";
  chapters: number | null;
  focus: string;
};
const DEFAULT_STEER: Steer = { mode: "standard", depth: "standard", chapters: null, focus: "" };

const WB_COST = getCreditCost("whiteboard");
const WB_AI_COST = getCreditCost("whiteboard-ai");
const WB_DEEP_COST = getCreditCost("whiteboard-deep");
/** التكلفة حسب النمط والمصدر — المفصّل بيغطي أي مصدر. */
function costFor(steer: Steer): number {
  if (steer.mode === "deep") return WB_DEEP_COST;
  return WB_COST;
}

/** رسالة تفاصيل العملية — التكلفة والباقة بيرجعوا من السيرفر نفسه. */
type OperationNotice = { text: string; tone: "ok" | "warn" };

export function WhiteboardSection({ dayId, topic }: { dayId: string; topic: string }) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [generating, setGenerating] = useState(false);
  /** 🧩 تقدم مراحل التوليد — المصادر الطويلة بتتولد مرحلة مرحلة (شريط تقدم). */
  const [stageProgress, setStageProgress] = useState<{ done: number; total: number } | null>(null);
  /** ▶️ nonce — أول مرحلة توصل بنشغّل القلم تلقائيًا عشان يكتب الجزء الجاهز. */
  const [autoPlayNonce, setAutoPlayNonce] = useState(0);
  /** لوحة تأكيد قبل أي استهلاك — force = إعادة رسم فوق درس موجود. */
  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState<OperationNotice | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [exporting, setExporting] = useState<"png" | "pdf" | "video" | "share" | null>(null);
  /** 🎬 تقدم تصدير الفيديو — رسالة للطالب بدل الانتظار الصامت. */
  const [videoProgress, setVideoProgress] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  /** 🎙️ محاضرات مساحة العمل — بتتجلب أول ما الطالب يفتح اختيار المحاضرة. */
  const [lectureOptions, setLectureOptions] = useState<LectureOption[] | null>(null);
  const [lecturesLoading, setLecturesLoading] = useState(false);
  /** 🎛️ تحكيم الشرح — بيتصفّر مع كل لوحة جديدة. */
  const [steer, setSteer] = useState<Steer>(DEFAULT_STEER);
  /* ── 👀 مراجعة الشرح قبل الرسم — الطالب يعدّل نص الفصول قبل ما القلم يبدأ ── */
  const [reviewEnabled, setReviewEnabled] = useState(true);
  const [reviewHold, setReviewHold] = useState(false);
  /** تعديلات الفصول — { فهرس الفصل: النص الجديد } — التطبيق والتحفظ عند «ابدأ الرسم». */
  const [chapterEdits, setChapterEdits] = useState<Record<number, string>>({});
  /** برومبت تعديل — لو الطالب حابب الذكاء يعيد التوليد بتعليمات بدل التعديل اليدوي. */
  const [reviewPrompt, setReviewPrompt] = useState("");
  /** آخر طلب توليد — عشان «أعد التوليد بتعديل» يشتغل بنفس المصدر. */
  const lastPendingRef = useRef<Pending | null>(null);
  /** 💳 رصيد الكريدت — بيتجاب لما دايلوج التوليد يفتح (null = مش معروف). */
  const [creditBalance, setCreditBalance] = useState<number | null>(null);
  /** 💬 شات السبورة — الطالب يكلم Magic جوه العارض: سؤال عادي يجاوبه،
   *  وأمر «اشرح كذا على السبورة» بيرسم على اللوحة نفسها. */
  const [chatOpen, setChatOpen] = useState(true);
  /** 💬 آخر سؤال اتكتب في شات السبورة — زرار «اشرحه على السبورة» بيستخدمه. */
  const [lastBoardQuestion, setLastBoardQuestion] = useState("");
  /** 🎙️ طلب صوتي متحول لنص — بيتبعت للشات بنفس قناة الكتابة. */
  const [voicePrompt, setVoicePrompt] = useState<{ text: string; nonce: number } | null>(null);
  /** 🎙️ تسجيل بيشتغل في سياقين: الدايلوج أو الشات — بيحدد فين يروح النص. */
  const recordTargetRef = useRef<"dialog" | "chat">("dialog");
  /** 📌 الإضافة المباشرة — بتتسجل بعد تعريف الدالة (تجنب ترتيب الـ hooks). */
  const appendExplainRef = useRef<((focus: string) => void) | null>(null);
  /** ⚡ التنفيذ المباشر من خطوة واحدة — بيتهيأ بعد تعريف generate. */
  const runCommandDirectRef = useRef<((text: string) => void) | null>(null);
  const [seekNonce, setSeekNonce] = useState(0);
  const [seekTo, setSeekTo] = useState(0);
  /** 🛟 guard ضد تكرار fallback مصدر «ai» — مرة واحدة بس لكل طلب. */
  const aiFallbackRef = useRef(false);
  /** 🚦 generating كمرجع — يسمح بـ fallback داخلي من غير ما الحارس يمنع النداء. */
  const generatingRef = useRef(false);
  const { sendTutorPrompt, openDock, registerBoardSnapshot, queueNotebookDraft, registerWhiteboardTrigger, setActiveTab } =
    useLessonStudio();

  /* ── 💳 رصيد الكريدت — بيتجاب أول ما دايلوج التوليد يفتح ──
     عشان التحذير يظهر *قبل* الضغط: لو التكلفة أكبر من الرصيد الطالب
     يعرف من دلوقتي، مش يستغرب بعدها فين رصيده راح. */
  useEffect(() => {
    if (!pending) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/ai/balance", { cache: "no-store" });
        const data = (await res.json().catch(() => null)) as { balance?: unknown } | null;
        const balance = typeof data?.balance === "number" ? data.balance : null;
        if (!cancelled) setCreditBalance(balance);
      } catch {
        if (!cancelled) setCreditBalance(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pending !== null]);

  /* ── 🎨 أمر «اشرحلي الجزئية دي على السبورة» من ماجيك (صوت أو كتابة) ──
     المشغّل بيتسجل لما السبورة تركّب: بيرفع تاب السبورة ويولّد من الشرح
     المخزّن مع تركيز الجزئية (نفس قناة الطلب الصوتي — voiceRequest). */
  useEffect(() => {
    registerWhiteboardTrigger((focus) => {
      setActiveTab("whiteboard");
      // 📌 لو فيه سبورة موجودة ⇒ إضافة مباشرة من غير دايلوج ومن غير مسح.
      if (saveLessonRef.current) {
        appendExplainRef.current?.(focus.trim());
        return;
      }
      // ⚡ ولا سبورة ⇒ توليد مباشر من خطوة واحدة من غير دايلوج.
      runCommandDirectRef.current?.(focus.trim());
    });
    return () => registerWhiteboardTrigger(null);
  }, [registerWhiteboardTrigger, setActiveTab]);

  /* 🔗 رابط «اشرح على السبورة» من Workspace —
     /lesson/[dayId]?whiteboard=auto ⇒ يفتح تاب السبورة ويولّد من مصدر الدرس
     (نص الملف المزروع في الدرس الظل) من غير أي زرار تاني.
     لو سبورة محفوظة ⇒ يفتحها بس من غير توليد جديد. */
  const autoWhiteboardDayRef = useRef<string | null>(null);
  useEffect(() => {
    if (state.kind === "loading") return;
    if (autoWhiteboardDayRef.current === dayId) return;
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("whiteboard") !== "auto") return;
    autoWhiteboardDayRef.current = dayId;
    // نظّف الباراميتر من الـ URL من غير reload.
    params.delete("whiteboard");
    const qs = params.toString();
    window.history.replaceState(
      null,
      "",
      qs ? `${window.location.pathname}?${qs}` : window.location.pathname,
    );
    setActiveTab("whiteboard");
    if (state.kind === "ready") return; // سبورة محفوظة — تفتح بس
    // ⚡ ولا سبورة ⇒ توليد مباشر من مصدر الدرس (الملف المزروع).
    runCommandDirectRef.current?.("اشرح محتوى الملف ده على السبورة");
  }, [state.kind, setActiveTab, dayId]);

  /** 📌 السبورة ثابتة/موسّعة أول ما الدرس يجاهز (تحميل أو توليد). */
  const prevLoadKindRef = useRef(state.kind);
  useEffect(() => {
    if (state.kind === "ready" && prevLoadKindRef.current !== "ready") setExpanded(true);
    prevLoadKindRef.current = state.kind;
  }, [state.kind]);

  /* ── 💬 شات جوه السبورة — الهاندلر بيتعرف بعد جسر النوتة (P2/P4) ── */

  /** سياق الدرس للشات — الفصول والنصوص كاملة عشان Magic يجاوب من الدرس. */
  const boardChatLesson = useMemo(() => {
    if (state.kind !== "ready") return undefined;
    const l = state.lesson;
    const content = l.chapters
      .map((c) => `${c.title}: ${c.segments.map((s) => s.narration).join(" ")}`)
      .join("\n")
      .slice(0, 12_000);
    return { title: l.topic, content, description: `شرح مرئي على السبورة — ${l.chapters.length} فصول` };
  }, [state]);

  /* ── 📓 جسر السبورة → النوتة ──
     الزر + الأوامر الصوتية/النصية («احفظ السبورة في النوتة») بيستخدموا
     نفس المولّد: صورة البورد كاملة (بالنوته وتصحيح المدرّس) + خلاصة الشرح.
     registerBoardSnapshot بيخلي الأمر يشتغل من أي تاب — حتى لو السبورة مقفولة. */
  const [noteSaving, setNoteSaving] = useState(false);
  const buildBoardNoteDraft = useCallback(async (): Promise<NotebookDraft | null> => {
    const current = saveLessonRef.current;
    if (!current) return null;
    const summary = current.chapters
      .slice(0, 12)
      .map((c, i) => {
        const first = c.segments[0]?.narration?.trim() ?? "";
        return `${i + 1}. ${c.title}${first ? ` — ${first.slice(0, 220)}` : ""}`;
      })
      .join("\n");
    let image: string | undefined;
    try {
      image = await whiteboardPngDataUrl(current);
    } catch {
      image = undefined; // الصورة فشلت ⇒ النص يوصل لوحده
    }
    return {
      title: `سبورة: ${current.topic}`,
      body: summary || "لوحة الشرح المرئية للدرس.",
      source: "سبورة الدرس",
      image,
    };
  }, []);

  useEffect(() => {
    // المولّد async — نسجّله كنسخة متزامنة بتخزن آخر لقطة جاهزة.
    let latest: NotebookDraft | null = null;
    let building = false;
    const syncBuilder = (): NotebookDraft | null => latest;
    registerBoardSnapshot(syncBuilder);
    const rebuild = () => {
      if (building) return;
      building = true;
      void buildBoardNoteDraft()
        .then((draft) => {
          latest = draft;
        })
        .catch(() => {
          /* اللقطة اختيارية — الأوامر بترجع لنوتة الشرح */
        })
        .finally(() => {
          building = false;
        });
    };
    rebuild();
    const timer = setInterval(rebuild, 15_000); // يفضل محدّث لو الطالب كتب/cحّح
    return () => {
      clearInterval(timer);
      registerBoardSnapshot(null);
    };
  }, [buildBoardNoteDraft, registerBoardSnapshot]);

  const saveBoardToNote = useCallback(async () => {
    if (noteSaving) return;
    setNoteSaving(true);
    try {
      const draft = await buildBoardNoteDraft();
      if (draft) queueNotebookDraft(draft);
    } finally {
      setNoteSaving(false);
    }
  }, [buildBoardNoteDraft, noteSaving, queueNotebookDraft]);

  /* ── ✏️ حفظ تعديلات السبورة (تحريك/كتابة) — PATCH مع debounce ~600ms ── */
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveLessonRef = useRef<WhiteboardLesson | null>(null);
  const handleUpdateLesson = useCallback(
    (next: WhiteboardLesson) => {
      saveLessonRef.current = next;
      setSaveState("saving");
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(async () => {
        const body = saveLessonRef.current;
        if (!body) return;
        try {
          const res = await fetch("/api/lesson/whiteboard", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ dayId, whiteboard: body }),
          });
          setSaveState(res.ok ? "saved" : "error");
          if (res.ok) setTimeout(() => setSaveState("idle"), 2500);
        } catch {
          setSaveState("error");
        }
      }, 600);
    },
    [dayId]
  );
  useEffect(
    () => () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    },
    []
  );

  /* ── 💬 شات السبورة — كل الأوامر بتتاخد محليًا (صفر انتظار للسيرفر):
     📓 نوتة (P2) · 🎛️ تكيفي «مش فاهم ⇒ أبسط» (P4) · 🎨 أمر رسم على اللوحة.
     ⚠️ beforeSend لازم يرجع booleanync — أي شغل async بيتم في الخلفية. ── */
  /** 💬 P6 — إجابة سؤال عن الرسم نفسه (بصيرة البورد) بتظهر كارت جوه الشات. */
  const [boardAnswer, setBoardAnswer] = useState<{ question: string; answer: string } | null>(null);
  const [askingBoard, setAskingBoard] = useState(false);
  const SIMPLE_RE = /مش فاهم|مش واضحه|مش واضح|أبسط|ابسط|بسهل|بطيئ|بطيئة|بالأولي/;
  /** أسئلة بتشير للرسم نفسه ⇒ محتاج الموديل **يشوف** البورد (P6). */
  const BOARD_REF_RE = /الرسمه دي|الرسم ده|الشكل ده|الصورة دي|اللوحه دي|اللوحة دي|المنحني ده|المعادله دي|المعادلة دي|الخط ده/;
  /** P5 — طلب صورة توضيحية متولدة بـ AI ⇒ توليد + إدراج فصل صورة على البورد. */
  const IMAGE_RE = /صورة توضيحية|صوره توضيحية|ارسم صوره|ارسم صورة|دياگرام|داگرام|صورة عن|صوره عن/;
  const boardChatBeforeSend = useCallback(
    (text: string): boolean => {
      // 📓 P2 — أمر نوتة: صورة البورد + خلاصة الشرح بتروح للنوتة (async في الخلفية).
      if (matchNotebookCommand(text)) {
        void buildBoardNoteDraft().then((draft) => {
          if (draft) queueNotebookDraft(draft);
        });
        setChatOpen(false);
        return true;
      }
      // 🎛️ P4 — الطالب مش فاهم ⇒ إعادة توليد الشرح بأسلوب أبسط مع تركيز طلبه.
      if (SIMPLE_RE.test(text)) {
        setPending({
          force: true,
          source: "lesson",
          lectureId: "",
          fileId: "",
          text: "",
          voiceRequest: `اشرح أبسط وبخطوات أسهل: ${text.trim().slice(0, 240)}`,
        });
        setChatOpen(false);
        return true;
      }
      // 👁 P6 — سؤال عن الرسم نفسه ⇒ ابعت صورة البورد للموديل (vision).
      if (BOARD_REF_RE.test(text)) {
        const current = saveLessonRef.current;
        void (async () => {
          setAskingBoard(true);
          try {
            const boardImage = current ? await whiteboardPngDataUrl(current) : undefined;
            const res = await fetch("/api/lesson/whiteboard/ask", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                question: text.trim().slice(0, 1000),
                boardImage,
                topic: current?.topic,
                chapterTitles: current?.chapters.map((c) => c.title).slice(0, 12),
              }),
            });
            const data = (await res.json().catch(() => null)) as
              | { answer?: string; error?: { message?: string } }
              | null;
            setBoardAnswer({
              question: text.trim(),
              answer: data?.answer ?? data?.error?.message ?? "الموديل رجع بدون إجابة — جرّب تاني.",
            });
          } catch {
            setBoardAnswer({ question: text.trim(), answer: "تعذر الاتصال — جرّب تاني." });
          } finally {
            setAskingBoard(false);
          }
        })();
        return true;
      }
      // 🖼️ P5 — طلب صورة توضيحية AI ⇒ توليد + إدراج فصل صورة على البورد.
      if (IMAGE_RE.test(text)) {
        const current = saveLessonRef.current;
        if (!current) return false;
        const focus = text.trim().slice(0, 200);
        setNotice({ text: "🎨 Magic بيولّد الصورة التوضيحية… (5 كريدت)", tone: "warn" });
        void (async () => {
          try {
            const res = await fetch("/api/lesson/whiteboard/ai-image", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                topic: focus,
                chapterTitle: current.chapters[current.chapters.length - 1]?.title,
                subject: current.topic,
              }),
            });
            const data = (await res.json().catch(() => null)) as
              | { path?: string; error?: { message?: string } }
              | null;
            if (!res.ok || !data?.path) {
              setNotice({ text: data?.error?.message ?? "توليد الصورة فشل — جرّب تاني.", tone: "warn" });
              return;
            }
            const imgDraw: ImageDraw = {
              kind: "image",
              page: 1,
              x: 340,
              y: 180,
              w: 320,
              h: 240,
              src: `/api/lesson/whiteboard/ai-image?path=${encodeURIComponent(data.path)}`,
            };
            const next: WhiteboardLesson = {
              ...current,
              chapters: [
                ...current.chapters,
                {
                  title: "🖼️ صورة توضيحية",
                  segments: [{ narration: `صورة توضيحية: ${focus}`, draws: [imgDraw] }],
                },
              ],
            };
            handleUpdateLesson(next);
            setState({ kind: "ready", lesson: layoutWhiteboardLesson(next) });
            setNotice({ text: "✅ الصورة التوضيحية اترسمت على السبورة — اتحسب 5 كريدت.", tone: "ok" });
          } catch {
            setNotice({ text: "تعذر توليد الصورة — جرّب تاني.", tone: "warn" });
          }
        })();
        setChatOpen(false);
        return true;
      }
      // 🎨 أمر رسم على السبورة.
      const cmd = matchWhiteboardCommand(text);
      if (!cmd) {
        // سؤال عادي — يكمل للشات، وبيتحفظ عشان زرار «اشرحه على السبورة».
        setLastBoardQuestion(text.trim().slice(0, 300));
        return false;
      }
      // «الجزئية دي» من غير تحديد في العارض ⇒ النص نفسه هو التركيز.
      const focus = cmd.deictic ? text.trim() : cmd.focus;
      // 📌 سبورة موجودة ⇒ إضافة مباشرة من غير دايلوج (السبورة ثابته).
      if (saveLessonRef.current) {
        appendExplainRef.current?.(focus || text);
        setChatOpen(false);
        return true;
      }
      // ⚡ ولا سبورة ⇒ توليد مباشر من خطوة واحدة من غير دايلوج.
      runCommandDirectRef.current?.(focus || text);
      setChatOpen(false);
      return true; // اتاخد الأمر — متبعتش للشات
    },
    [buildBoardNoteDraft, queueNotebookDraft, handleUpdateLesson]
  );

  /* ── 🕘 P3 — سجل إصدارات السبورة: حفظ تلقائي بعد كل توليد + استعادة/حذف ── */
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [versions, setVersions] = useState<WhiteboardVersionSummary[] | null>(null);

  const loadVersions = useCallback(async () => {
    if (!dayId) return;
    try {
      const res = await fetch(`/api/lesson/whiteboard/versions?dayId=${encodeURIComponent(dayId)}`);
      const data = (await res.json().catch(() => null)) as { versions?: WhiteboardVersionSummary[] } | null;
      setVersions(data?.versions ?? []);
    } catch {
      setVersions([]);
    }
  }, [dayId]);

  /** حفظ snapshot من البورد الحالي — best-effort (اختياري ما يوقفش حاجة). */
  const saveVersionSnapshot = useCallback(
    async (label: string) => {
      const current = saveLessonRef.current;
      if (!current || !dayId) return;
      try {
        await fetch("/api/lesson/whiteboard/versions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ dayId, label, lesson: current }),
        });
        void loadVersions();
      } catch {
        /* النسخة اختياري */
      }
    },
    [dayId, loadVersions]
  );

  const restoreVersion = useCallback(
    async (id: string) => {
      try {
        const res = await fetch(
          `/api/lesson/whiteboard/versions?dayId=${encodeURIComponent(dayId)}&id=${encodeURIComponent(id)}`
        );
        const data = (await res.json().catch(() => null)) as { version?: { lesson?: unknown } } | null;
        const lesson = readWhiteboardLesson(data?.version?.lesson);
        if (!lesson) return;
        const next = layoutWhiteboardLesson(lesson);
        handleUpdateLesson(next);
        setState({ kind: "ready", lesson: next });
        setVersionsOpen(false);
        setNotice({ text: "✅ الإصدار اترجع على السبورة.", tone: "ok" });
      } catch {
        setNotice({ text: "استعادة الإصدار فشلت — جرّب تاني.", tone: "warn" });
      }
    },
    [dayId, handleUpdateLesson]
  );

  const deleteVersion = useCallback(
    async (id: string) => {
      try {
        await fetch("/api/lesson/whiteboard/versions", {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id }),
        });
      } finally {
        void loadVersions();
      }
    },
    [loadVersions]
  );

  useEffect(() => {
    if (versionsOpen) void loadVersions();
  }, [versionsOpen, loadVersions]);


  // جلب المحاضرات عند الطلب (lazy) — من GET الدرس نفسه (lectures + otherLectures).
  useEffect(() => {
    if (pending?.source !== "lecture" || lectureOptions || lecturesLoading) return;
    setLecturesLoading(true);
    fetch(`/api/lesson-content?dayId=${encodeURIComponent(dayId)}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((data: { lectures?: LectureOption[]; otherLectures?: LectureOption[] }) => {
        const withTranscript = (l: LectureOption) => l.hasTranscript;
        const subject = (data?.lectures ?? []).filter(withTranscript);
        const others = (data?.otherLectures ?? []).filter(withTranscript);
        setLectureOptions([
          ...subject.map((l) => ({ ...l, title: `${l.title} — مادة الدرس` })),
          ...others,
        ]);
      })
      .catch(() => setLectureOptions([]))
      .finally(() => setLecturesLoading(false));
  }, [pending?.source, lectureOptions, lecturesLoading, dayId]);

  /* ── 📄 ملفات المكتبة — lazy زي المحاضرات + رفع مباشر من اللوحة ── */
  const [fileOptions, setFileOptions] = useState<WorkspaceFileOption[] | null>(null);
  const [filesLoading, setFilesLoading] = useState(false);
  const [uploadStep, setUploadStep] = useState<string | null>(null);
  /** 📄 لوحة اختيار ملف للشرح — من الزرار «اشرح من ملف» في الهيدر أو الـ Dock. */
  const [filePickerOpen, setFilePickerOpen] = useState(false);
  /** 🖥️ Split Screen — الملف مفتوح جنبه السبورة وMagic بيشرح من محتواه. */
  const [splitFile, setSplitFile] = useState<SplitFileInfo | null>(null);
  useEffect(() => {
    if ((pending?.source !== "file" && !filePickerOpen) || fileOptions || filesLoading) return;
    setFilesLoading(true);
    fetch("/api/files")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((data: { files?: { id: string; original_name: string; file_type?: string }[] }) => {
        setFileOptions(
          (data?.files ?? []).map((f) => ({
            id: f.id,
            name: f.original_name,
            fileType: f.file_type ?? undefined,
          })),
        );
      })
      .catch(() => setFileOptions([]))
      .finally(() => setFilesLoading(false));
  }, [pending?.source, filePickerOpen, fileOptions, filesLoading, dayId]);

  /** 📤 رفع ملف جديد لمكتبة الطالب — نفس خط مساحة العمل: تذكرة → PUT → تأكيد. */
  const uploadFileRaw = useCallback(async (file: File): Promise<string | null> => {
    setUploadStep("بيجهّز الرفع…");
    try {
      const ticketRes = await fetch("/api/files/upload-ticket", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, size: file.size }),
      });
      const ticket = (await ticketRes.json().catch(() => null)) as
        | { ok?: boolean; fileId?: string; signedUrl?: string; error?: { message?: string } }
        | null;
      if (!ticketRes.ok || !ticket?.ok || !ticket.signedUrl) {
        setNotice({ text: ticket?.error?.message ?? "فشل تجهيز الرفع — جرّب تاني.", tone: "warn" });
        return null;
      }
      setUploadStep("بيرفع الملف…");
      const put = await fetch(ticket.signedUrl, {
        method: "PUT",
        body: file,
        headers: { "content-type": file.type || "application/octet-stream" },
      });
      if (!put.ok) {
        setNotice({ text: "فشل رفع الملف للتخزين — جرّب تاني.", tone: "warn" });
        return null;
      }
      setUploadStep("بيقرا الملف…");
      const completeRes = await fetch("/api/files/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileId: ticket.fileId }),
      });
      const complete = (await completeRes.json().catch(() => null)) as
        | { ok?: boolean; error?: { message?: string } }
        | null;
      if (!completeRes.ok || !complete?.ok) {
        setNotice({ text: complete?.error?.message ?? "الملف اترفع بس التأكيد فشل — جرّب تاني.", tone: "warn" });
        return null;
      }
      return ticket.fileId ?? null;
    } catch {
      setNotice({ text: "حصل خطأ في الاتصال أثناء الرفع — جرّب تاني.", tone: "warn" });
      return null;
    } finally {
      setUploadStep(null);
    }
  }, []);

  const uploadAndPick = useCallback(
    async (file: File) => {
      const fileId = await uploadFileRaw(file);
      if (!fileId) return;
      setFileOptions(null); // يعاد الجلب المرة الجاية
      setPending((prev) => (prev ? { ...prev, fileId } : prev));
      setNotice({ text: "✅ الملف اترفع واتقرا — دوس «أكّد وولّد».", tone: "ok" });
    },
    [uploadFileRaw]
  );

  /* ── 🎙️ التسجيل من المايك — MediaRecorder ثم تفريغ تلقائي ── */
  const [recordState, setRecordState] = useState<"idle" | "recording" | "transcribing">("idle");
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [recordError, setRecordError] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  /** بعد وقف التسجيل: تفريغ → تحويله لنص مصدر (بدون أي رفع يدوي). */
  const finishRecording = useCallback(async (blob: Blob) => {
    setRecordState("transcribing");
    try {
      const form = new FormData();
      form.append("file", blob, "recording.webm");
      const res = await fetch("/api/lecture-transcription", { method: "POST", body: form });
      const data = (await res.json().catch(() => null)) as
        | { transcript?: { text?: string }; error?: { message?: string } }
        | null;
      const text = typeof data?.transcript?.text === "string" ? data.transcript.text.trim() : "";
      // الشات بيقبل أوامر قصيرة («اشرحلي الكاش») — الدايلوج محتاج نص أطول.
      const minLen = recordTargetRef.current === "chat" ? 3 : 40;
      if (!res.ok || text.length < minLen) {
        setRecordError(data?.error?.message ?? "التفريغ طلع قصير أو فاضي — سجّل تاني واتكلم أوطى.");
        setRecordState("idle");
        return;
      }
      setRecordState("idle");
      if (recordTargetRef.current === "chat") {
        // 📬 الصوت بيروح لقناة الكتابة — الأوامر بتنفّذ مباشرة والأسئلة بتتجاوب في الشات.
        setVoicePrompt({ text, nonce: Date.now() });
        setNotice({ text: "✅ وصلك طلبك بالصوت — بيتنفّذ دلوقتي.", tone: "ok" });
      } else {
        setPending((prev) => (prev ? { ...prev, voiceRequest: text } : prev));
        setNotice({ text: "✅ سجّلت طلبك — الشرح هيركّز على اللي طلبته فوق المصدر المختار.", tone: "ok" });
      }
    } catch {
      setRecordError("التفريغ فشل — جرّب تسجّل تاني.");
      setRecordState("idle");
    }
  }, []);

  const startRecording = useCallback(async (target: "dialog" | "chat" = "dialog") => {
    recordTargetRef.current = target;
    setRecordError(null);
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setRecordError("المتصفح ده مش بيدعم التسجيل — استخدم كروم.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recordChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordChunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        void finishRecording(new Blob(recordChunksRef.current, { type: (recorder.mimeType || "audio/webm").split(";")[0] }));
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecordState("recording");
      setRecordSeconds(0);
      recordTimerRef.current = setInterval(() => {
        setRecordSeconds((s) => {
          // سقف لطيف 10 دقايق — بعدها بنوقف لوحنا (حد المنصّة على جسم الطلب).
          if (s >= 600) {
            if (recordTimerRef.current) clearInterval(recordTimerRef.current);
            mediaRecorderRef.current?.stop();
            mediaRecorderRef.current = null;
            return s;
          }
          return s + 1;
        });
      }, 1_000);
    } catch {
      setRecordError("مش قادر أوصل للمايك — اسمح بالوصول للميكروفون من المتصفح.");
    }
  }, [finishRecording]);

  const stopRecording = useCallback(() => {
    if (recordTimerRef.current) clearInterval(recordTimerRef.current);
    recordTimerRef.current = null;
    mediaRecorderRef.current?.stop();
    mediaRecorderRef.current = null;
  }, []);

  const runExport = useCallback(
    async (kind: "png" | "pdf" | "video" | "share", lesson: WhiteboardLesson) => {
      if (exporting) return;
      setExporting(kind);
      setExportError(null);
      try {
        if (kind === "png") await exportWhiteboardPng(lesson);
        else if (kind === "pdf") await exportWhiteboardPdf(lesson);
        else {
          const trackProgress = (p: VideoExportProgress) =>
            setVideoProgress(
              p.phase === "images"
                ? "🖼️ بيتجهز الصور…"
                : p.phase === "audio"
                  ? "🎙️ بيتجهز صوت الشرح…"
                  : `🎬 بيسجل الفيديو… ${Math.round(p.ratio * 100)}%`
            );
          if (kind === "share") {
            const result = await shareWhiteboardVideo(lesson, { dayId, onProgress: trackProgress });
            trackEvent(result === "shared" ? "whiteboard_shared" : "whiteboard_downloaded");
            setVideoProgress(result === "shared" ? "✅ ورقة المشاركة اتفتحت — ابعت الفيديو لصحابك 📤" : "✅ الفيديو اتنزل — شاركه على واتساب 📤");
            setTimeout(() => setVideoProgress(null), 5000);
          } else {
            const ext = await downloadWhiteboardVideo(lesson, { dayId, onProgress: trackProgress });
            trackEvent("whiteboard_downloaded");
            setVideoProgress(ext === "mp4" ? "✅ الفيديو MP4 اتنزل" : "✅ الفيديو WebM اتنزل (المتصفح مش بيدعم MP4)");
            setTimeout(() => setVideoProgress(null), 4000);
          }
        }
      } catch {
        setVideoProgress(null);
        setExportError(kind === "video" ? "تصدير الفيديو مش مدعوم في المتصفح ده — جرّب كروم." : "التصدير ماقدرش يكمل — جرّب تاني.");
      } finally {
        setExporting(null);
      }
    },
    [exporting]
  );

  useEffect(() => {
    let alive = true;
    fetch(`/api/lesson/whiteboard?dayId=${encodeURIComponent(dayId)}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((data: { whiteboard?: unknown }) => {
        if (!alive) return;
        const lesson = readWhiteboardLesson(data?.whiteboard);
        setState(lesson ? { kind: "ready", lesson: layoutWhiteboardLesson(lesson) } : { kind: "none" });
      })
      .catch(() => {
        if (alive) setState({ kind: "none" }); // فشل القراءة ⇒ يقدر يولّد عادي
      });
    return () => {
      alive = false;
    };
  }, [dayId]);

  /* 📌 الإضافة المباشرة — الأمر (صوت/شات) بيشرح جزء جديد وبيتضاف على
     السبورة الموجودة من غير دايلوج ومن غير مسح. لو مفيش سبورة ⇒ الدايلوج. */
  const appendExplain = useCallback(
    async (focusRaw: string, fileSource?: { fileId: string; name: string }) => {
      // 📄 مع المصدر «ملف» — التركيز هو اسم الملف نفسه والشرح بيجي من محتواه.
      const focus = (fileSource ? `اشرح محتوى ملف «${fileSource.name}»` : focusRaw.trim()).slice(0, 300);
      const current = saveLessonRef.current;
      if (!current || !dayId) {
        setPending(
          fileSource
            ? { force: true, source: "file", lectureId: "", fileId: fileSource.fileId, text: "", voiceRequest: focus }
            : { force: true, source: "lesson", lectureId: "", fileId: "", text: "", voiceRequest: focus }
        );
        return;
      }
      if (!focus || generatingRef.current) return;
      generatingRef.current = true;
      setGenerating(true);
      setNotice({ text: `🎨 Magic بيشرح «${focus.slice(0, 42)}» ويضيفه على السبورة…`, tone: "warn" });
      try {
        const res = await fetch("/api/lesson/whiteboard", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            dayId,
            force: true,
            source: fileSource ? { kind: "file", fileId: fileSource.fileId } : { kind: "ai", text: focus },
            steer: { focus },
            append: true,
          }),
        });
        const data = (await res.json().catch(() => null)) as
          | { whiteboard?: unknown; cost?: number; error?: { message?: string } }
          | null;
        const partial = res.ok ? readWhiteboardLesson(data?.whiteboard) : null;
        if (!partial || partial.chapters.length === 0) {
          setNotice({ text: data?.error?.message ?? "الشرح فشل — جرّب تاني.", tone: "warn" });
          return;
        }
        // 📌 الدمج: الفصول الجديدة بتتنضاف بعد القديمة — السبورة ثابته.
        const merged: WhiteboardLesson = {
          ...current,
          chapters: [...current.chapters, ...partial.chapters],
        };
        const laidOut = layoutWhiteboardLesson(merged);
        handleUpdateLesson(laidOut);
        setState({ kind: "ready", lesson: laidOut });
        setExpanded(true);
        // القلم يكمل من بداية الجزء الجديد (مش من الصفر).
        const timeline = buildWhiteboardTimeline(laidOut);
        setSeekTo(timeline.chapters[current.chapters.length]?.start ?? 0);
        setSeekNonce((n) => n + 1);
        setNotice({
          text:
            `✅ اتضاف شرح «${focus.slice(0, 42)}» على السبورة` +
            (typeof data?.cost === "number" ? ` — اتحسب ${data.cost} كريدت` : "") +
            ".",
          tone: "ok",
        });
        void saveVersionSnapshot(`إضافة ${new Date().toISOString().slice(0, 16).replace("T", " ")}`);
      } catch {
        setNotice({ text: "تعذر إضافة الشرح — جرّب تاني.", tone: "warn" });
      } finally {
        generatingRef.current = false;
        setGenerating(false);
      }
    },
    [dayId, handleUpdateLesson, saveVersionSnapshot]
  );

  useEffect(() => {
    appendExplainRef.current = (focus) => {
      void appendExplain(focus);
    };
    return () => {
      appendExplainRef.current = null;
    };
  }, [appendExplain]);

  const generate = useCallback(
    async (p: Pending, steerOverride?: Steer) => {
      if (generatingRef.current) return;
      generatingRef.current = true;
      const effSteer = steerOverride ?? steer;
      lastPendingRef.current = p;
      setGenerating(true);
      setPending(null);
      setNotice(null);
      setChapterEdits({});
      setReviewPrompt("");
      setReviewHold(false);
      // جسم المصدر — مطابق لـ parseWhiteboardSource على السيرفر.
      const source =
        p.source === "lecture"
          ? { kind: "lecture", lectureId: p.lectureId }
          : p.source === "file"
            ? { kind: "file", fileId: p.fileId }
            : p.source === "text"
              ? { kind: "text", text: p.text }
              : p.source === "ai"
                ? { kind: "ai", text: p.text }
                : { kind: "lesson" };
      // 🎙️ الطلب الصوتي بيتحقن كتركيز فوق المصدر — بس لما يكون فيه اختيار فعلي.
      const voiceFocus = p.voiceRequest.trim().slice(0, 300);
      // 🎛️ تحكيم الطالب — بنبته للسيرفر بس لما يكون فيه اختيار فعلي.
      const steerBody =
        effSteer.mode === "deep" || effSteer.depth !== "standard" || effSteer.chapters !== null || effSteer.focus.trim() || voiceFocus
          ? {
              ...(effSteer.mode === "deep" ? { mode: "deep" } : {}),
              depth: effSteer.depth,
              ...(effSteer.chapters !== null ? { chapters: effSteer.chapters } : {}),
              ...(voiceFocus ? { focus: voiceFocus } : { ...(effSteer.focus.trim() ? { focus: effSteer.focus.trim() } : {}) }),
            }
          : undefined;
      const sourceLabel =
        p.source === "lecture"
          ? "من محاضرة"
          : p.source === "file"
            ? "من الملف المختار"
            : p.source === "text"
              ? "من نصك"
              : p.source === "ai"
                ? "بشرح الذكاء الاصطناعي"
                : "من ملفات الدرس";
      try {
        /* 🧩 حلقة المراحل: المصادر الطويلة بتتولد مرحلة مرحلة — نداء لكل
           مرحلة (سقف رد كامل لكل نداء = ضغط أقل على السيرفر)، والفصول
           بتندمج بالترتيب والقلم يبدأ يكتب أول جزء فورًا بينما الباقي
           بيتولد. الكريديت بيتحسب مرة واحدة في المرحلة الأولى. */
        let merged: WhiteboardLesson | null = null;
        let index = 0;
        let total = 1;
        let token = "";
        let paidCost: number | null = null;
        let tier: string | null = null;
        let anyDegraded = false;
        let savedAll = true;
        // 🧩 عناوين الفصول اللي فشلت — بيتولّدوا بـ«أعد الرسم» بدل ما الدرس يقف.
        const failedTitles: string[] = [];
        // eslint-disable-next-line no-constant-condition -- حلقة المراحل بتقفل لما index يوصل total
        while (true) {
          const res = await fetch("/api/lesson/whiteboard", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              dayId,
              force: p.force,
              source,
              ...(steerBody ? { steer: steerBody } : {}),
              stage: { index, token },
            }),
          });
          const data = (await res.json().catch(() => null)) as
            | {
                whiteboard?: unknown;
                cost?: unknown;
                tier?: unknown;
                saved?: unknown;
                degraded?: unknown;
                chapterFailed?: unknown;
                stage?: { index?: unknown; total?: unknown; title?: unknown };
                stageToken?: unknown;
                error?: { message?: string; code?: string };
              }
            | null;
          const stageLesson = res.ok ? readWhiteboardLesson(data?.whiteboard) : null;
          if (!stageLesson) {
            /* 🧩 فصل فشل (chapterFailed — HTTP 200): ديناميكي بدل الخطأ الصلب —
               نسجّل عنوانه، وناخد الفصل اللي بعده فورًا. الدرس بيكمل يتولد،
               والفاقد بيتعلّم في التنبيه النهائي وبيتولد بـ«أعد الرسم». */
            if (res.ok && data?.chapterFailed === true) {
              if (data?.stage && typeof data.stage.total === "number" && data.stage.total >= 1) {
                total = Math.floor(data.stage.total);
              }
              if (typeof data?.stageToken === "string" && !token) token = data.stageToken;
              failedTitles.push(
                typeof data?.stage?.title === "string" && data.stage.title.trim()
                  ? data.stage.title.slice(0, 120)
                  : `الجزء ${index + 1}`,
              );
              index += 1;
              if (index >= total) break;
              continue;
            }
            if (merged) {
              // فشل متأخر — نعرض اللي اتولد فعلًا بدل ما نرميه.
              setState({ kind: "ready", lesson: layoutWhiteboardLesson(merged) });
              setExpanded(true);
              const cost = paidCost ?? costFor(effSteer);
              setNotice({
                text:
                  `⚠️ الشرح اتولّد ${index} من ${total} أجزاء ${sourceLabel} واتوقف — اتحسب ${cost} كريدت. ` +
                  (data?.error?.message ? `(${data.error.message}) ` : "") +
                  "دوس «♻️ أعد الرسم» لتوليد الباقي.",
                tone: "warn",
              });
            } else if (
              p.source === "lesson" &&
              !aiFallbackRef.current &&
              (data?.error?.code === "NO_SOURCE" || /محتوى كافي/.test(data?.error?.message ?? ""))
            ) {
              /* 🛟 الدرس المخزّن مالوش محتوى (سلايدات/تفريغ) — بدل ما الطالب يقف
                 على رسالة «محتوى غير كافي»، Magic يكتب الشرح من موضوع الدرس
                 تلقائيًا بمصدر «ai» (محاولة واحدة بس لكل طلب). */
              aiFallbackRef.current = true;
              setNotice({
                text: "📎 ملفات الدرس فاضية — Magic هيكتب الشرح من موضوع الدرس بدل ما تقف…",
                tone: "warn",
              });
              setTimeout(() => {
                aiFallbackRef.current = false;
                void generate({ ...p, source: "ai", text: p.voiceRequest.trim() });
              }, 60);
            } else {
              setState({
                kind: "error",
                message: data?.error?.message ?? "الشرح المرئي ماتولّدش — جرّب تاني.",
              });
              setNotice({ text: "↩️ ماتحسبش أي كريدت — التوليد فشل والاسترجاع تلقائي.", tone: "warn" });
            }
            return;
          }
          total =
            data?.stage && typeof data.stage.total === "number" && data.stage.total >= 1
              ? Math.floor(data.stage.total)
              : 1;
          if (typeof data?.stageToken === "string") token = data.stageToken;
          const base: WhiteboardLesson | null = merged;
          const nextLesson: WhiteboardLesson = base
            ? { ...base, chapters: [...base.chapters, ...stageLesson.chapters] }
            : stageLesson;
          merged = nextLesson;
          setStageProgress({ done: index + 1, total });
          setState({ kind: "ready", lesson: layoutWhiteboardLesson(merged) });
          setExpanded(true);
          if (index === 0) {
            /* 👀 لو المراجعة مفعّلة: نمسك القلم لحد ما الطالب يراجع ويعدّل —
               غير كده القلم يبدأ فورًا على أول جزء جاهز. */
            if (reviewEnabled) setReviewHold(true);
            else setAutoPlayNonce((n) => n + 1);
            if (typeof data?.cost === "number") paidCost = data.cost;
            if (typeof data?.tier === "string") tier = data.tier;
          }
          if (data?.degraded === true) anyDegraded = true;
          if (data?.saved === false) savedAll = false;
          index += 1;
          if (index >= total) break;
        }

        // 🧩 الفصول الفاشلة بتتعلّم على الدرس المدموج (partial) عشان الحفظ والعرض.
        if (failedTitles.length > 0 && merged) {
          merged = {
            ...merged,
            partial: true,
            missingChapters: [...(merged.missingChapters ?? []), ...failedTitles].slice(0, 8),
          };
        }

        // حفظ الدمج النهائي — لو تعددت المراحل (كل مرحلة بتحفظ جزءها الأول بس).
        if (total > 1 && merged) {
          const patch = await fetch("/api/lesson/whiteboard", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ dayId, whiteboard: merged }),
          });
          if (!patch.ok) savedAll = false;
        }

        const cost = paidCost ?? costFor(effSteer);
        // 📊 تتبع النمو — فيديو سبورة اتولّد (اللحظة الـ«آها» في المنتج).
        trackEvent("whiteboard_generated", { chapters: merged?.chapters.length ?? 0 });
        setNotice({
          text:
            `✅ الشرح المرئي اتولّد ${sourceLabel}` +
            (total > 1 ? ` على ${total} مراحل` : "") +
            (failedTitles.length > 0 ? ` (⚠️ فشل ${failedTitles.length}: ${failedTitles.join("، ")})` : "") +
            ` — اتحسب ${cost} كريدت` +
            (tier ? ` (باقتك: ${tier === "free" ? "مجانية" : tier})` : "") +
            (savedAll ? " — العرض والتشغيل مجاني من دلوقتي." : " — تنبيه: الحفظ المؤقت فشل، هيتولد تاني لما تفتح.") +
            // 🛟 Fallback — الخدمة كانت مضغوطة فاتولّد بوضع مضغوط.
            (anyDegraded ? " ⚠️ الخدمة كانت مشغولة — جزء من الشرح اتولّد بوضع مضغوط، ولّده تاني لو عايزه مفصّل أكتر." : "") +
            (failedTitles.length > 0 ? " — دوس «♻️ أعد الرسم» لتوليد الأجزاء الناقصة." : ""),
          tone: savedAll && !anyDegraded && failedTitles.length === 0 ? "ok" : "warn",
        });
        // 🕘 P3 — snapshot تلقائي بعد كل توليد ناجح (تاريخ اللوحات).
        if (merged) {
          void saveVersionSnapshot(`توليد ${new Date().toISOString().slice(0, 16).replace("T", " ")}`);
        }
      } catch {
        setState({ kind: "error", message: "حصل خطأ في الاتصال — جرّب تاني." });
      } finally {
        generatingRef.current = false;
        setGenerating(false);
        setStageProgress(null);
      }
    },
    [dayId, generating, steer, reviewEnabled, saveVersionSnapshot]
  );

  /* ⚡ الإدخال من خطوة واحدة — الطالب بيقول «اشرحلي كذا» ⇒ التنفيذ فورًا:
     سبورة موجودة ⇒ إضافة مباشرة؛ ولا ⇒ توليد كامل من المصدر التلقائي
     (lesson ⇒ لو فاضي fallback لـ ai تلقائيًا) من غير أي دايلوج. */
  const runCommandDirect = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean || generatingRef.current) return;
      if (saveLessonRef.current) {
        void appendExplain(clean);
        return;
      }
      void generate({ force: true, source: "lesson", lectureId: "", fileId: "", text: "", voiceRequest: clean });
    },
    [appendExplain, generate]
  );

  useEffect(() => {
    runCommandDirectRef.current = (text) => {
      runCommandDirect(text);
    };
    return () => {
      runCommandDirectRef.current = null;
    };
  }, [runCommandDirect]);

  /** 📄 «اشرح من ملف» — يفتح Split Screen (الملف جنبه السبورة) ويبدأ الشرح فورًا:
   *  سبورة موجودة ⇒ بيتضاف شرح من محتواه؛ ولا ⇒ توليد كامل من الملف. */
  const startFileExplain = useCallback(
    (file: WorkspaceFileOption) => {
      setSplitFile({ id: file.id, name: file.name, fileType: file.fileType });
      setFilePickerOpen(false);
      setExpanded(true);
      if (saveLessonRef.current) {
        void appendExplain("", { fileId: file.id, name: file.name });
      } else {
        void generate({ force: true, source: "file", fileId: file.id, lectureId: "", text: "", voiceRequest: "" });
      }
    },
    [appendExplain, generate]
  );

  /** 📤 رفع ملف جديد ثم بدء الشرح منه مباشرة — من غير ما يسيب لوحة الملف. */
  const uploadAndSplit = useCallback(
    async (file: File) => {
      const fileId = await uploadFileRaw(file);
      if (!fileId) return;
      setFileOptions(null);
      // نجيب اسم الملف بعد ما الاتقرا خلص.
      try {
        const res = await fetch("/api/files");
        const data = (await res.json().catch(() => null)) as
          | { files?: { id: string; original_name: string; file_type?: string }[] }
          | null;
        const rec = data?.files?.find((f) => f.id === fileId);
        startFileExplain({
          id: fileId,
          name: rec?.original_name ?? file.name,
          fileType: rec?.file_type ?? (file.type === "application/pdf" ? "pdf" : undefined),
        });
      } catch {
        startFileExplain({ id: fileId, name: file.name });
      }
    },
    [uploadFileRaw, startFileExplain]
  );

  /** 📝 شرح السبورة كنوتة — نفس مسار «أضف للنوتة» (معاينة ⇒ موافقة ⇒ إدراج). */
  const whiteboardNoteDraft = useCallback((): NotebookDraft | null => {
    if (state.kind !== "ready") return null;
    const current = state.lesson;
    const body = current.chapters
      .map((ch, i) => {
        const narration = ch.segments.map((s) => s.narration).join(" ");
        const src = ch.source === "lecture" ? " 🎙️ من المحاضرة" : ch.source === "files" ? " 📎 من الملفات" : "";
        return `${i + 1}. ${ch.title}${src}\n${narration}`;
      })
      .join("\n\n")
      .slice(0, 8_000);
    return { title: `🎨 السبورة: ${current.topic}`, body, source: "السبورة التعليمية" };
  }, [state]);

  /** الضغط على عنصر مرسوم ⇒ سؤال جاهز في لوحة الـ Tutor (القناة الموجودة). */
  const askAboutElement = useCallback(    (draw: DrawElement) => {
      const name = draw.label ?? (draw.kind === "text" ? draw.text : null);
      if (name && name.trim()) {
        sendTutorPrompt(
          `على سبورة الشرح المرئي لدرس «${topic}» فيه عنصر مرسوم باسم «${name.trim()}» — اشرحلي إيه هو وعلاقته بباقي الرسمة.`
        );
      } else {
        sendTutorPrompt(
          `على سبورة الشرح المرئي لدرس «${topic}» فيه ${kindName(draw.kind)} — اشرحلي هو بيمثل إيه في الدرس.`
        );
      }
      openDock("tutor");
    },
    [sendTutorPrompt, openDock, topic]
  );

  const lesson = state.kind === "ready" ? state.lesson : null;

  /* ── 👀 تطبيق تعديلات المراجعة — نص الفصل المعدّل بيتحوّل لمقطع واحد ──
     كل رسومات الفصل بتتجمع في المقطع المعدّل (التوزيع بيتعمل في الـ timeline). */
  const displayLesson = useMemo(() => {
    if (!lesson) return null;
    const indices = Object.keys(chapterEdits).map(Number);
    if (indices.length === 0) return lesson;
    return {
      ...lesson,
      chapters: lesson.chapters.map((ch, i) => {
        const edit = chapterEdits[i];
        if (edit === undefined) return ch;
        const draws = ch.segments.flatMap((s) => s.draws);
        return { ...ch, segments: [{ narration: edit, draws }] };
      }),
    };
  }, [lesson, chapterEdits]);

  /** ▶️ «ابدأ الرسم» — يحفظ التعديلات ويحرّك القلم. */
  const startDrawing = useCallback(() => {
    if (!displayLesson) return;
    if (displayLesson !== lesson && lesson) {
      setState({ kind: "ready", lesson: displayLesson });
      handleUpdateLesson(displayLesson);
    }
    setReviewHold(false);
    setAutoPlayNonce((n) => n + 1);
  }, [displayLesson, lesson, handleUpdateLesson]);

  /** ♻️ «أعد التوليد بتعديل البرومبت» — نفس المصدر، والبرومبت بيبقى التركيز. */
  const regenerateFromReview = useCallback(() => {
    const p = lastPendingRef.current;
    const prompt = reviewPrompt.trim().slice(0, 300);
    if (!p || !prompt) return;
    void generate({ ...p, force: true }, { ...steer, focus: prompt });
  }, [reviewPrompt, generate, steer]);

  return (
    <section
      dir="rtl"
      aria-label="الشرح المرئي على السبورة"
      className="mt-4 rounded-2xl border border-[var(--rule)] bg-[var(--card-primary)] p-4 2xl:p-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="flex items-center gap-1.5 text-[13px] font-extrabold text-ink"
        >
          🎨 السبورة التعليمية
          <span aria-hidden className="text-[11px] text-ink-soft">
            {expanded ? "▾" : "◂"}
          </span>
        </button>
        {lesson?.lectureTitle && (
          <span className="tag tag-quiet text-[10.5px]">🎙️ من محاضرة: {lesson.lectureTitle}</span>
        )}
        <span className="text-[11px] text-ink-soft">شرح مرسوم خطوة بخطوة — بالصوت والتفاعل.</span>
        <div className="ms-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setFilePickerOpen((v) => !v)}
            aria-pressed={filePickerOpen}
            disabled={generating || uploadStep !== null}
            className="btn btn-quiet text-[11px] px-2.5 py-1.5 disabled:opacity-50"
            title="ارفع ملف أو اختار من مكتبتك — Magic يشرح من محتواه على السبورة والملف يفتح جنبها (Split Screen)"
          >
            {uploadStep ? `📤 ${uploadStep}` : "📄 اشرح من ملف"}
          </button>
          {lesson && (
            <>
              <button
                type="button"
                onClick={() => void saveBoardToNote()}
                disabled={noteSaving}
                className="btn btn-quiet text-[11px] px-2.5 py-1.5 disabled:opacity-50"
                title="ابعت صورة السبورة وخلاصة الشرح للنوتة — بالكتابة اليدوية والتصحيح"
              >
                {noteSaving ? "…" : "📓 للنوتة"}
              </button>
              <button
                type="button"
                onClick={() => void runExport("png", lesson)}
                disabled={exporting !== null}
                className="btn btn-quiet text-[11px] px-2.5 py-1.5 disabled:opacity-50"
                title="تنزيل البورد كامل كصورة"
              >
                {exporting === "png" ? "…" : "🖼️ PNG"}
              </button>
              <button
                type="button"
                onClick={() => void runExport("pdf", lesson)}
                disabled={exporting !== null}
                className="btn btn-quiet text-[11px] px-2.5 py-1.5 disabled:opacity-50"
                title="PDF — صفحة لكل فصل"
              >
                {exporting === "pdf" ? "…" : "📄 PDF"}
              </button>
              <button
                type="button"
                onClick={() => void runExport("video", lesson)}
                disabled={exporting !== null}
                className="btn btn-quiet text-[11px] px-2.5 py-1.5 disabled:opacity-50"
                title="فيديو الشرح — بيسجل البورد وهو بيرسم (صامت)"
              >
                {exporting === "video" ? "🎬…" : "🎬 فيديو"}
              </button>
              <button
                type="button"
                onClick={() => setVersionsOpen((v) => !v)}
                aria-pressed={versionsOpen}
                className="btn btn-quiet text-[11px] px-2.5 py-1.5"
                title="سجل إصدارات السبورة — كل توليد بيتحفظ تلقائيًا، تقدر ترجع لأي نسخة"
              >
                {versionsOpen ? "🕘 قفل السجل" : "🕘 الإصدارات"}
              </button>
              <button
                type="button"
                onClick={() => setChatOpen((v) => !v)}
                aria-pressed={chatOpen}
                className="btn btn-quiet text-[11px] px-2.5 py-1.5"
                title="كلم Magic جوه السبورة — سؤال عادي يجاوبك بسياق الدرس، وأمر «اشرح كذا على السبورة» بيرسم على اللوحة"
              >
                {chatOpen ? "💬 قفل الشات" : "💬 اسأل على السبورة"}
              </button>
              <button
                type="button"
                onClick={() => void runExport("share", lesson)}
                disabled={exporting !== null}
                className="btn btn-quiet text-[11px] px-2.5 py-1.5 disabled:opacity-50"
                title="شارك فيديو الشرح — واتساب/تليجرام على الموبايل، أو تنزيل مباشر"
              >
                {exporting === "share" ? "📤…" : "📤 شارك"}
              </button>
              <button
                type="button"
                onClick={() => setPending({ force: true, source: "lesson", lectureId: "", fileId: "", text: "", voiceRequest: "" })}
                disabled={generating}
                className="btn btn-quiet text-[11px] px-2.5 py-1.5 disabled:opacity-50"
                title="توليد رسمة جديدة — بتحل مكان الحالية"
              >
                ♻️ أعد الرسم
              </button>
            </>
          )}
        </div>
      </div>

      {/* 📄 لوحة «اشرح من ملف» — اختيار من مكتبة Workspace أو رفع ملف جديد،
          واختيار أي ملف بيبدأ الشرح فورًا ويفتح Split Screen. */}
      {filePickerOpen && (
        <div dir="rtl" className="mt-3 rounded-xl border border-[var(--rule)] p-3" aria-label="اختيار ملف للشرح">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[12.5px] font-bold text-ink">📄 اشرح من ملف — اختار من مكتبتك أو ارفع جديد</p>
            <label className="btn btn-quiet cursor-pointer text-[11px] px-2.5 py-1.5">
              ⬆️ رفع ملف جديد
              <input
                type="file"
                className="hidden"
                accept=".pdf,.doc,.docx,.ppt,.pptx,.txt,.md,image/*,audio/*,video/*"
                disabled={uploadStep !== null}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void uploadAndSplit(f);
                  e.target.value = "";
                }}
              />
            </label>
          </div>
          {filesLoading || fileOptions === null ? (
            <p className="mt-2 text-[11.5px] text-ink-soft">… بنجيب ملفات مكتبتك</p>
          ) : fileOptions.length === 0 ? (
            <p className="mt-2 text-[11.5px] text-ink-soft">مكتبتك فاضية — ارفع ملف من الزرار فوق وهنشرح منه على طول.</p>
          ) : (
            <select
              value=""
              onChange={(e) => {
                const opt = fileOptions.find((f) => f.id === e.target.value);
                if (opt) startFileExplain(opt);
              }}
              aria-label="اختار ملف من مكتبتك للشرح"
              className="mt-2 w-full rounded-lg border border-[var(--rule)] bg-transparent px-2 py-1.5 text-[12px] text-ink"
            >
              <option value="">— دوس على ملف عشان Magic يشرحه على السبورة —</option>
              {fileOptions.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          )}
          <p className="mt-2 text-[11px] text-ink-soft">
            💡 الملف هيتفتح جنبه السبورة (Split Screen) وMagic بيقرأه ويشرح منه — وتقدر تكلمه من الشات بعد كده.
          </p>
        </div>
      )}

      {versionsOpen && lesson && (
        <div
          dir="rtl"
          className="mt-3 rounded-xl border border-[var(--rule)] p-3"
          aria-label="سجل إصدارات السبورة"
        >
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[12.5px] font-bold text-ink">🕘 إصدارات السبورة</p>
            <button
              type="button"
              onClick={() =>
                void saveVersionSnapshot(`نسخة يدوية ${new Date().toISOString().slice(0, 16).replace("T", " ")}`)
              }
              className="btn btn-quiet text-[11px] px-2 py-1"
            >
              💾 احفظ النسخة الحالية
            </button>
          </div>
          {versions === null ? (
            <p className="mt-2 text-[12px] text-ink-soft">بيحمّل…</p>
          ) : versions.length === 0 ? (
            <p className="mt-2 text-[12px] text-ink-soft">مفيش إصدارات محفوظة لسه — كل توليد جديد بيتحفظ تلقائيًا.</p>
          ) : (
            <ul className="mt-2 flex flex-col gap-1.5">
              {versions.map((v) => (
                <li
                  key={v.id}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--rule)] px-2.5 py-1.5"
                >
                  <span className="text-[12px] text-ink">
                    {v.label ?? "نسخة"} · {v.chapterCount} فصول ·{" "}
                    {new Date(v.created_at).toLocaleString("ar-EG")}
                  </span>
                  <span className="ms-auto flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void restoreVersion(v.id)}
                      className="btn btn-quiet text-[11px] px-2 py-1"
                    >
                      ↩️ استعادة
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteVersion(v.id)}
                      className="btn btn-quiet text-[11px] px-2 py-1"
                      aria-label="حذف الإصدار"
                    >
                      🗑️
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {state.kind === "error" && (
        <p className="mt-2 rounded-lg border border-[var(--danger)] bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] px-3 py-2 text-[12px] text-[var(--danger-ink)]">
          {state.message}
        </p>
      )}
      {videoProgress && (
        <p className="mt-2 rounded-lg border border-muted bg-muted/40 px-3 py-2 text-[12px] text-ink-soft" aria-live="polite">
          {videoProgress}
        </p>
      )}
      {exportError && (
        <p className="mt-2 rounded-lg border border-[var(--danger)] bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] px-3 py-2 text-[12px] text-[var(--danger-ink)]">
          {exportError}
        </p>
      )}

      {expanded && lesson && (
        <div className="mt-3">
          {/* 👀 مراجعة الشرح قبل الرسم — الطالب يعدّل نص أي فصل أو يطلب تعديل ببرومبت */}
          {reviewHold && (
            <div
              dir="rtl"
              className="mb-3 rounded-xl border border-[var(--wb-amber,#D97706)] bg-[color-mix(in_srgb,var(--wb-amber,#D97706)_8%,transparent)] p-3"
              aria-label="مراجعة الشرح قبل الرسم"
            >
              <p className="text-[13px] font-bold text-[var(--wb-ink,#26203B)]">
                👀 راجع الشرح قبل ما القلم يبدأ — عدّل أي فصل براحتك (مجاني)
              </p>
              <div className="mt-2 max-h-64 space-y-2 overflow-y-auto pe-1">
                {lesson.chapters.map((ch, i) => (
                  <label key={i} className="block text-[11.5px] font-bold text-[var(--wb-ink,#26203B)]">
                    {i + 1}. {ch.title}
                    <textarea
                      defaultValue={ch.segments.map((s) => s.narration).join(" ")}
                      rows={2}
                      maxLength={2_000}
                      onChange={(e) =>
                        setChapterEdits((prev) => ({ ...prev, [i]: e.target.value }))
                      }
                      aria-label={`نص الفصل ${i + 1}`}
                      className="mt-0.5 w-full rounded-lg border border-[var(--wb-bg-edge)] bg-transparent px-2 py-1.5 font-normal text-[12px] text-[var(--wb-ink,#26203B)]"
                    />
                  </label>
                ))}
              </div>
              <input
                type="text"
                value={reviewPrompt}
                onChange={(e) => setReviewPrompt(e.target.value)}
                maxLength={300}
                placeholder="أو اكتب برومبت تعديل — مثلاً: بسّط الفصل التاني وخليه أمثلة عملية"
                aria-label="برومبت تعديل الشرح"
                className="mt-2 w-full rounded-lg border border-[var(--wb-bg-edge)] bg-transparent px-2 py-1.5 text-[12px] text-[var(--wb-ink,#26203B)]"
              />
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={startDrawing}
                  className="btn text-[12px] px-3 py-1.5"
                >
                  ▶️ ابدأ الرسم
                </button>
                <button
                  type="button"
                  onClick={regenerateFromReview}
                  disabled={generating || !reviewPrompt.trim()}
                  className="btn btn-quiet text-[12px] px-3 py-1.5"
                  title="هيتولد من الأول بنفس المصدر — بيتحسب كريدت توليد جديد"
                >
                  ♻️ أعد التوليد بتعديل البرومبت
                </button>
                {generating && (
                  <span className="text-[11.5px] text-[var(--wb-ink,#26203B)] opacity-80" aria-live="polite">
                    ⏳ باقي الفصول بتتولد في الخلفية…
                  </span>
                )}
              </div>
            </div>
          )}
          {splitFile ? (
            /* 🖥️ Split Screen — الملف جنبه السبورة على الشاشات الكبيرة، وفوقها على الموبايل. */
            <div className="grid items-start gap-3 xl:grid-cols-2">
              <SplitFileViewer key={splitFile.id} file={splitFile} onClose={() => setSplitFile(null)} />
              <Whiteboard
                lesson={displayLesson ?? lesson}
                dayId={dayId}
                onElementClick={askAboutElement}
                onUpdateLesson={handleUpdateLesson}
                autoPlayNonce={autoPlayNonce}
                appendNonce={seekNonce}
                appendTo={seekTo}
              />
            </div>
          ) : (
            <Whiteboard
              lesson={displayLesson ?? lesson}
              dayId={dayId}
              onElementClick={askAboutElement}
              onUpdateLesson={handleUpdateLesson}
              autoPlayNonce={autoPlayNonce}
              appendNonce={seekNonce}
              appendTo={seekTo}
            />
          )}
          {saveState === "saving" && (
            <p className="mt-1 text-[11px] text-ink-soft" aria-live="polite">
              ✏️ بيتحفظ التعديل…
            </p>
          )}
          {saveState === "saved" && (
            <p className="mt-1 text-[11px] text-[var(--wb-green,#15803D)]" aria-live="polite">
              💾 التعديلات اتحفظت على السبورة
            </p>
          )}
          {saveState === "error" && (
            <p className="mt-1 text-[11px] text-[var(--danger-ink)]" aria-live="polite">
              ⚠️ الحفظ فشل — حاول تعدّل تاني.
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <p className="flex-1 text-[11px] text-ink-soft">
              💡 دوس على أي عنصر مرسوم يسأل Magic عنه — ولو مكتوب عليه اسم، هيسأل عنه بالاسم.
            </p>
            <AddToNotebookMenu
              buildDraft={whiteboardNoteDraft}
              convertSource={() => whiteboardNoteDraft()?.body ?? null}
              dayId={dayId}
              label="أضف شرح السبورة للنوتة"
              className="btn btn-quiet text-[11px] px-2.5 py-1.5"
            />
          </div>
        </div>
      )}

      {/* 💬 Dock تحت السبورة الثابتة — نظام رسايل واحد: اكتب أو سجّل */}
      {lesson && (
        <div className="mt-3 flex flex-col gap-2" aria-label="التواصل مع السبورة — كتابة أو صوت">
          {/* 🎙️ تسجيل صوتي — نظام رسايل واحد مع الكتابة */}
          <div className="flex flex-wrap items-center gap-2" dir="rtl">
            {recordState === "idle" && (
              <button type="button" onClick={() => void startRecording("chat")} className="btn btn-quiet text-[11.5px] px-3 py-1.5">
                ⏺️ سجّل بصوتك — زي «اشرحلي الـ Cache»
              </button>
            )}
            {recordState === "recording" && (
              <>
                <span className="rounded-full bg-[color-mix(in_srgb,var(--danger)_15%,transparent)] px-2.5 py-1 text-[11.5px] font-bold text-[var(--danger-ink)]" aria-live="polite">
                  ⏺️ بيسجّل… {Math.floor(recordSeconds / 60)}:{String(recordSeconds % 60).padStart(2, "0")}
                </span>
                <button type="button" onClick={stopRecording} className="btn btn-quiet text-[11.5px] px-3 py-1.5">
                  ⏹️ وقف التسجيل
                </button>
              </>
            )}
            {recordState === "transcribing" && (
              <p className="text-[11.5px] text-ink-soft" aria-live="polite">🎙️ بيرفّص صوتك…</p>
            )}
            <button
              type="button"
              onClick={() => setFilePickerOpen((v) => !v)}
              aria-pressed={filePickerOpen}
              className="btn btn-quiet text-[11.5px] px-3 py-1.5"
              title="ارفع ملف أو اختار من مكتبتك — Magic يشرح من محتواه والملف يفتح جنبه السبورة"
            >
              📄 اشرح من ملف
            </button>
            {recordError && <p className="text-[11.5px] text-[var(--danger-ink)]">{recordError}</p>}
          </div>
      {chatOpen && (
        <div className="mt-3 flex h-80 flex-col gap-2">
          {/* 👁 P6 — إجابة سؤال عن الرسم نفسه (الموديل شاف البورد) */}
          {(askingBoard || boardAnswer) && (
            <div
              dir="rtl"
              className="max-h-40 shrink-0 overflow-y-auto rounded-xl border border-[var(--rule)] bg-muted/30 p-3"
              aria-live="polite"
              aria-label="إجابة عن الرسم"
            >
              {askingBoard ? (
                <p className="text-[12px] text-ink-soft">👁 Magic بيبص على الرسم دلوقتي…</p>
              ) : boardAnswer ? (
                <>
                  <p className="text-[11px] font-bold text-ink-soft">❓ {boardAnswer.question}</p>
                  <p className="mt-1 text-[12.5px] text-ink">{boardAnswer.answer}</p>
                  <button
                    type="button"
                    onClick={() => setBoardAnswer(null)}
                    className="mt-1 text-[11px] text-ink-soft underline"
                  >
                    قفل
                  </button>
                </>
              ) : null}
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-hidden rounded-xl border border-[var(--rule)]" aria-label="شات السبورة — اسأل Magic">
            <UnifiedChat
              compact
              lesson={boardChatLesson}
              beforeSend={boardChatBeforeSend}
              inputPlaceholder="اسأل Magic عن الدرس… أو اكتب «اشرح ده على السبورة»"
            />
          </div>
          {/* 🎨 من الشات للسبورة — آخر سؤال اتكتب بيشرح على اللوحة بزرار واحد */}
          {lastBoardQuestion && (
            <button
              type="button"
              onClick={() => runCommandDirect(lastBoardQuestion)}
              disabled={generating}
              className="btn btn-quiet shrink-0 self-start text-[11.5px] px-3 py-1.5 disabled:opacity-50"
              title="هيتولّد شرح مرسوم على السبورة بالسؤال ده — بمراجعة قبل الرسم"
            >
              🎨 اشرح «{lastBoardQuestion.slice(0, 42)}{lastBoardQuestion.length > 42 ? "…" : ""}» على السبورة
            </button>
          )}
        </div>
      )}

        </div>
      )}

      {!expanded && (state.kind === "none" || state.kind === "ready") && (
        <p className="mt-2 text-[11.5px] text-ink-soft">
          {state.kind === "ready"
            ? "الدرس المرئي محفوظ — افتح القسم وشغّله."
            : "ولّد شرح مرئي مرسوم على سبورة — من نفس مادة الدرس."}
        </p>
      )}

      {notice && (
        <p
          className={`mt-2 rounded-lg border px-3 py-2 text-[12px] ${
            notice.tone === "ok"
              ? "border-[var(--rule)] bg-muted text-ink-soft"
              : "border-[var(--danger)] bg-[color-mix(in_srgb,var(--danger)_8%,transparent)] text-[var(--danger-ink)]"
          }`}
          aria-live="polite"
        >
          {notice.text}
        </p>
      )}

      {/* ⚠️ لوحة التأكيد — اختيار مصدر الشرح + تفاصيل كل عملية قبل التنفيذ */}
      {pending && !generating && (
        <div
          role="dialog"
          aria-label="تأكيد توليد الشرح المرئي"
          className="mt-2 rounded-xl border border-[var(--wb-bg-edge)] bg-[var(--wb-bg)] p-3"
          dir="rtl"
        >
          <p className="text-[13px] font-extrabold text-[var(--wb-ink)]">
            {pending.force ? "♻️ إعادة رسم الشرح المرئي" : "🎨 توليد الشرح المرئي"}
          </p>

          {/* 🎯 مصدر الشرح — الطالب بيختار قبل ما يولّد */}
          <fieldset className="mt-2">
            <legend className="text-[12px] font-bold text-[var(--wb-ink)]">منين هيشرح الدرس؟</legend>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5">
              {SOURCE_OPTIONS.map((opt) => {
                const active = pending.source === opt.kind;
                const disabled = opt.kind === "lesson" && state.kind === "loading";
                return (
                  <button
                    key={opt.kind}
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      setPending({ ...pending, source: opt.kind, lectureId: "", fileId: "", text: "" })                    }
                    aria-pressed={active}
                    title={opt.hint}
                    className={`rounded-lg border px-2 py-1.5 text-right text-[11.5px] transition-colors disabled:opacity-50 ${
                      active
                        ? "border-[var(--wb-amber,#D97706)] bg-[color-mix(in_srgb,var(--wb-amber,#D97706)_15%,transparent)] font-bold text-[var(--wb-ink)]"
                        : "border-[var(--wb-bg-edge)] text-[var(--wb-ink)] opacity-80 hover:opacity-100"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <p className="mt-1 text-[11px] text-[var(--wb-ink)] opacity-70">
              {SOURCE_OPTIONS.find((o) => o.kind === pending.source)?.hint}
            </p>
          </fieldset>

          {/* 🎙️ اختيار المحاضرة من مساحة العمل */}
          {pending.source === "lecture" && (
            <div className="mt-2">
              {lecturesLoading || lectureOptions === null ? (
                <p className="text-[11.5px] text-[var(--wb-ink)] opacity-70">… بنجيب محاضراتك من مساحة العمل</p>
              ) : lectureOptions.length === 0 ? (
                <p className="text-[11.5px] text-[var(--wb-ink)] opacity-70">
                  مفيش محاضرات متفصّحة في مساحة عملك — ارفع محاضرة وصدّرها نص أولًا، أو اختار مصدر تاني.
                </p>
              ) : (
                <select
                  value={pending.lectureId}
                  onChange={(e) => setPending({ ...pending, lectureId: e.target.value })}
                  aria-label="اختار المحاضرة"
                  className="w-full rounded-lg border border-[var(--wb-bg-edge)] bg-transparent px-2 py-1.5 text-[12px] text-[var(--wb-ink)]"
                >
                  <option value="">— اختار المحاضرة —</option>
                  {lectureOptions.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.title}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {/* 📄 ملف — رفع جديد أو اختيار من المكتبة */}
          {pending.source === "file" && (
            <div className="mt-2 space-y-1.5">
              {uploadStep && (
                <p className="text-[11.5px] text-[var(--wb-ink)] opacity-80" aria-live="polite">
                  ⏳ {uploadStep}
                </p>
              )}
              <label className="btn btn-quiet inline-block cursor-pointer text-[11px] px-2.5 py-1.5">
                📤 ارفع ملف جديد (PDF / Word / نص)
                <input
                  type="file"
                  className="hidden"
                  accept=".pdf,.doc,.docx,.txt,.md"
                  disabled={uploadStep !== null}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void uploadAndPick(f);
                    e.target.value = "";
                  }}
                />
              </label>
              {filesLoading || fileOptions === null ? (
                <p className="text-[11.5px] text-[var(--wb-ink)] opacity-70">… بنجيب ملفات مكتبتك</p>
              ) : fileOptions.length === 0 ? (
                <p className="text-[11.5px] text-[var(--wb-ink)] opacity-70">
                  مكتبتك فاضية — ارفع ملف من الزر اللي فوق أو اختار مصدر تاني.
                </p>
              ) : (
                <select
                  value={pending.fileId}
                  onChange={(e) => setPending({ ...pending, fileId: e.target.value })}
                  aria-label="اختار الملف"
                  className="w-full rounded-lg border border-[var(--wb-bg-edge)] bg-transparent px-2 py-1.5 text-[12px] text-[var(--wb-ink)]"
                >
                  <option value="">— اختار ملف من مكتبتك —</option>
                  {fileOptions.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {/* 🎙️ طلب صوتي اختياري — متاح مع أي مصدر: سجّل طلبك وبيتحقق كتركيز فوق المصدر */}
          <div className="mt-2 space-y-1.5">
            {pending.voiceRequest ? (
              <div className="rounded-lg border border-[var(--wb-amber,#D97706)] bg-[color-mix(in_srgb,var(--wb-amber,#D97706)_10%,transparent)] px-2.5 py-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11.5px] font-bold text-[var(--wb-ink)]">🎙️ طلبك الصوتي — بيتحقن كتركيز فوق المصدر</p>
                  <button
                    type="button"
                    onClick={() => setPending({ ...pending, voiceRequest: "" })}
                    className="btn btn-quiet text-[10.5px] px-2 py-0.5"
                    title="شيل الطلب الصوتي"
                  >
                    🗑️ شيله
                  </button>
                </div>
                <p className="mt-1 text-[11px] text-[var(--wb-ink)] opacity-80">
                  ✏️ عدّل الطلب لو حابب — بيتحقن كتركيز فوق المصدر:
                </p>
                <textarea
                  value={pending.voiceRequest}
                  onChange={(e) => setPending({ ...pending, voiceRequest: e.target.value })}
                  rows={2}
                  maxLength={300}
                  aria-label="تعديل الطلب الصوتي"
                  className="mt-1 w-full rounded-lg border border-[var(--wb-bg-edge)] bg-transparent px-2 py-1.5 text-[12px] text-[var(--wb-ink)]"
                />
              </div>
            ) : recordState === "idle" && (
              <button type="button" onClick={() => void startRecording()} className="btn btn-quiet text-[11.5px] px-3 py-1.5">
                ⏺️ سجّل طلبك بالصوت (اختياري) — مثلاً «اشرحلي الجزء بتاع كذا»
              </button>
            )}
            {recordState === "recording" && (
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-[color-mix(in_srgb,var(--danger)_15%,transparent)] px-2.5 py-1 text-[11.5px] font-bold text-[var(--danger-ink)]" aria-live="polite">
                  ⏺️ بيسجّل… {Math.floor(recordSeconds / 60)}:{String(recordSeconds % 60).padStart(2, "0")}
                </span>
                <button type="button" onClick={stopRecording} className="btn btn-quiet text-[11.5px] px-3 py-1.5">
                  ⏹️ وقف التسجيل
                </button>
              </div>
            )}
            {recordState === "transcribing" && (
              <p className="text-[11.5px] text-[var(--wb-ink)] opacity-80" aria-live="polite">
                🎙️ بيرفع التسجيل ويفصّله… (ثواني لدقايق حسب الطول)
              </p>
            )}
            {recordError && <p className="text-[11.5px] text-[var(--danger-ink)]">{recordError}</p>}
          </div>

          {/* 📝 نص ملصوق */}
          {pending.source === "text" && (
            <textarea
              value={pending.text}
              onChange={(e) => setPending({ ...pending, text: e.target.value })}
              rows={4}
              maxLength={20_000}
              placeholder="الصق أو اكتب محتوى الدرس هنا (40 حرف على الأقل)…"
              aria-label="نص الدرس"
              className="mt-2 w-full rounded-lg border border-[var(--wb-bg-edge)] bg-transparent px-2 py-1.5 text-[12px] text-[var(--wb-ink)]"
            />
          )}

          {/* 🤖 تلميح اختياري للشرح بالذكاء الاصطناعي */}
          {pending.source === "ai" && (
            <textarea
              value={pending.text}
              onChange={(e) => setPending({ ...pending, text: e.target.value })}
              rows={2}
              maxLength={2_000}
              placeholder="اختياري: نقط تحب Magic يركز عليها في الشرح…"
              aria-label="نقاط للتركيز"
              className="mt-2 w-full rounded-lg border border-[var(--wb-bg-edge)] bg-transparent px-2 py-1.5 text-[12px] text-[var(--wb-ink)]"
            />
          )}

          {/* 🎬 نمط الشرح — عادي أم مفصّل */}
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            {(
              [
                { mode: "standard", label: "📚 عادي", hint: "شرح عام مضغوط 2-4 دقايق" },
                { mode: "deep", label: "🎬 شرح مفصّل", hint: "شرح 5+ دقايق — خطوات وأمثلة وأعماق، ويقدر يستهدف جزء بعينه من التركيز" },
              ] as const
            ).map((opt) => {
              const active = steer.mode === opt.mode;
              return (
                <button
                  key={opt.mode}
                  type="button"
                  onClick={() => setSteer({ ...steer, mode: opt.mode })}
                  aria-pressed={active}
                  title={opt.hint}
                  className={`rounded-lg border px-2 py-1.5 text-[11.5px] transition-colors ${
                    active
                      ? "border-[var(--wb-amber,#D97706)] bg-[color-mix(in_srgb,var(--wb-amber,#D97706)_15%,transparent)] font-bold text-[var(--wb-ink)]"
                      : "border-[var(--wb-bg-edge)] text-[var(--wb-ink)] opacity-80 hover:opacity-100"
                  }`}
                >
                  {opt.label}
                  <span className="ms-1 text-[10.5px] opacity-70">
                    ({opt.mode === "deep" ? WB_DEEP_COST : WB_COST} كريدت)
                  </span>
                </button>
              );
            })}
          </div>
          {steer.mode === "deep" && (
            <p className="mt-1 text-[11px] text-[var(--wb-ink)] opacity-70">
              💡 اكتب في «تركيز خاص» الجزء اللي عايز شرحه بالتفصيل (مثلاً: الطبقات الجرثومية في الشريحة 4).
            </p>
          )}

          {/* 🎛️ تحكّم في الشرح — اختياري، مطوي افتراضيًا */}
          <details className="mt-2 rounded-lg border border-[var(--wb-bg-edge)] px-2.5 py-1.5">
            <summary className="cursor-pointer text-[12px] font-bold text-[var(--wb-ink)]">
              🎛️ تحكّم إضافي (اختياري)
            </summary>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <label className="text-[11.5px] text-[var(--wb-ink)]">
                العمق
                <select
                  value={steer.depth}
                  onChange={(e) => setSteer({ ...steer, depth: e.target.value as Steer["depth"] })}
                  className="mt-0.5 w-full rounded-lg border border-[var(--wb-bg-edge)] bg-transparent px-2 py-1 text-[12px] text-[var(--wb-ink)]"
                >
                  <option value="quick">⚡ مراجعة سريعة</option>
                  <option value="standard">📚 عادي</option>
                  <option value="deep">🔬 عميق</option>
                </select>
              </label>
              <label className="text-[11.5px] text-[var(--wb-ink)]">
                عدد الفصول
                <select
                  value={steer.chapters ?? ""}
                  onChange={(e) =>
                    setSteer({ ...steer, chapters: e.target.value ? Number(e.target.value) : null })
                  }
                  className="mt-0.5 w-full rounded-lg border border-[var(--wb-bg-edge)] bg-transparent px-2 py-1 text-[12px] text-[var(--wb-ink)]"
                >
                  <option value="">تلقائي</option>
                  {[3, 4, 5, 6, 7, 8].map((n) => (
                    <option key={n} value={n}>
                      {n} فصول
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <input
              type="text"
              value={steer.focus}
              onChange={(e) => setSteer({ ...steer, focus: e.target.value })}
              maxLength={300}
              placeholder="تركيز خاص — مثلاً: ركّز على أسئلة الامتحان في الفصل الأخير"
              aria-label="تركيز خاص"
              className="mt-2 w-full rounded-lg border border-[var(--wb-bg-edge)] bg-transparent px-2 py-1.5 text-[12px] text-[var(--wb-ink)]"
            />
          </details>

          {/* 👀 مراجعة الشرح قبل الرسم — تعديل نص الفصول أو برومبت إعادة توليد */}
          <label className="mt-2 flex cursor-pointer items-center gap-2 text-[12px] text-[var(--wb-ink)]">
            <input
              type="checkbox"
              checked={reviewEnabled}
              onChange={(e) => setReviewEnabled(e.target.checked)}
              className="accent-[var(--wb-amber,#D97706)]"
            />
            👀 راجع الشرح وعدّله قبل ما القلم يبدأ (مجاني)
          </label>

          {/* 💳 الرصيد والتحذير المسبق — الطالب يعرف قبل الضغط مش بعده */}
          {creditBalance !== null && (
            creditBalance < costFor(steer) ? (
              <p
                className="mt-2 rounded-lg border border-[var(--danger)] bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] px-2.5 py-1.5 text-[11.5px] font-bold text-[var(--danger-ink)]"
                role="alert"
              >
                ⚠️ رصيدك الحالي <b dir="ltr">{creditBalance}</b> كريدت أقل من تكلفة التوليد (
                <b dir="ltr">{costFor(steer)}</b> كريدت) — العملية دي مش هينجح تنفيذها لحد ما تشحن رصيدك.
              </p>
            ) : (
              <p className="mt-2 text-[11.5px] text-[var(--wb-ink)]">
                💳 رصيدك الحالي: <b dir="ltr">{creditBalance}</b> كريدت — التوليد هيستهلك منه {costFor(steer)}.
              </p>
            )
          )}

          <ul className="mt-2 space-y-1 text-[12px] leading-relaxed text-[var(--wb-ink)]">
            <li>
              💳 التوليد: <b>{costFor(steer)} كريدت</b>
              {steer.mode === "deep"
                ? " — شرح مفصّل 5+ دقايق من أي مصدر."
                : pending.source === "ai"
                  ? " — أغلى لأن Magic بيكتب الشرح من الصفر أولًا."
                  : " — مرة واحدة، مهما طال الشرح."}
            </li>
            <li>🔊 الصوت (اختياري): كريدت لكل 500 حرف لكل فصل — أول تشغيل بس، وبعدها مجاني للأبد.</li>
            <li>▶️ التشغيل والرسم والتصدير PNG/PDF: مجاني تمامًا.</li>
            <li>↩️ لو التوليد فشل، الكريدت بيرجع تلقائيًا.</li>
          </ul>
          <p className="mt-1.5 rounded-lg bg-[color-mix(in_srgb,var(--wb-amber,#D97706)_12%,transparent)] px-2.5 py-1.5 text-[11.5px] text-[var(--wb-ink)]">
            ⚠️ تحذير: الميزة متاحة لكل الباقات — الباقات المدفوعة (basic/pro/ultra) مسموحة دايمًا، والباقة المجانية بتستهلك من رصيد الكريدت.
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={
                (pending.source === "lecture" && !pending.lectureId) ||
                (pending.source === "file" && !pending.fileId)
              }
              onClick={() => void generate(pending)}
              className="btn btn-marker text-[12px] px-4 py-2 disabled:opacity-50"
            >
              ✅ أكّد وولّد ({costFor(steer)} كريدت)
            </button>
            <button
              type="button"
              onClick={() => setPending(null)}
              className="btn btn-quiet text-[12px] px-3 py-2"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      {generating && (
        <div
          className="mt-2 rounded-lg border border-dashed px-3 py-2 text-[12px] text-ink-soft"
          aria-live="polite"
        >
          <p>
            🎨 بنرسم الشرح… ({steer.mode === "deep" ? "نمط مفصّل — ممكن ياخد وقت أطول" : ""} بتحسب{" "}
            {costFor(steer)} كريدت — لو فشل بيرجع لوحده)
          </p>
          {stageProgress && (
            <div className="mt-1.5">
              <p className="font-bold text-[var(--wb-ink)]">
                🧩 الجزء {stageProgress.done} من {stageProgress.total}
                {stageProgress.done < stageProgress.total
                  ? " — القلم بيكتب اللي جهز والباقي بيجهز في الخلفية"
                  : " — آخر جزء خلص"}
              </p>
              <div
                className="mt-1 h-2 w-full overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--wb-ink)_12%,transparent)]"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={stageProgress.total}
                aria-valuenow={stageProgress.done}
                aria-label={`تقدم توليد الشرح — ${stageProgress.done} من ${stageProgress.total}`}
              >
                <div
                  className="h-full rounded-full bg-[var(--wb-amber,#D97706)] transition-all duration-500"
                  style={{ width: `${Math.round((stageProgress.done / stageProgress.total) * 100)}%` }}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {state.kind !== "ready" && !pending && !generating && (
        <div className="mt-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              /* ⚡ خطوة واحدة: Magic يجيب المصدر ويشرح على طول —
                 لو ملفات الدرس فاضية بيشتغل بـ AI تلقائيًا. */
              onClick={() =>
                void generate({ force: false, source: "lesson", lectureId: "", fileId: "", text: "", voiceRequest: "" })
              }
              disabled={state.kind === "loading"}
              className="btn btn-marker text-[12px] px-4 py-2 disabled:opacity-50"
            >
              {state.kind === "loading" ? "…" : "🎨 ولّد الشرح المرئي"}
            </button>
            <button
              type="button"
              onClick={() => setPending({ force: false, source: "lesson", lectureId: "", fileId: "", text: "", voiceRequest: "" })}
              className="btn btn-quiet text-[11px] px-3 py-2"
              title="اختيار المصدر يدويًا: محاضرة، ملف، نص، أو AI"
            >
              ⚙️ اختار المصدر
            </button>
          </div>
          <p className="mt-1 text-[11px] text-ink-soft">
            دوس «ولّد» وMagic يشرح على طول — أو «اختار المصدر» لو عايز تحدد محاضرة/ملف/nص.
          </p>
        </div>
      )}
    </section>
  );
}

function kindName(kind: DrawElement["kind"]): string {
  switch (kind) {
    case "rect":
      return "صندوق";
    case "ellipse":
      return "شكل دائري";
    case "arrow":
      return "سهم";
    case "line":
      return "خط";
    case "text":
      return "نص";
    case "diamond":
      return "معين قرار";
    case "frame":
      return "إطار تجميع";
    case "curve":
      return "سهم منحني";
    case "icon":
      return "رسمة توضيحية";
    case "image":
      return "صورة من ملفك";
  }
}
