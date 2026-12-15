"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { VideoCandidate, SavedLessonVideo } from "@/lib/lesson/video-server";
import type { OutlineSection } from "@/lib/lesson/outline";
import { EXPLANATION_MODE_LABELS, type ExplanationMode } from "@/lib/lesson/explanations";
import type { LessonSourceMaterial } from "@/lib/lesson/source-material";
import type { LessonCompletion } from "@/lib/lesson/completion";
import type { LessonSummaries } from "@/lib/lesson/summaries";
import {
  resolveExplanationLanguage,
  tutorLanguageLine,
  type ContentLanguage,
  type ExplanationLanguageChoice,
} from "@/lib/lesson/language";
import {
  detectContentType,
  detectTeachingProfile,
  tutorTeachingLine,
} from "@/lib/lesson/teaching-profile";
import {
  isSourceMode,
  sourceModeLine,
  sourceModeStorageKey,
  type SourceMode,
} from "@/lib/lesson/source-mode";
import { QUIZ_ME_TUTOR_LINE } from "@/lib/lesson/teaching-methods";
import { matchNotebookCommand, matchWhiteboardCommand } from "@/lib/lesson/whiteboard/commands";

/* ==========================================================================
   LessonStudioProvider — Context الوحيد للـ Studio (§2.2 من التصميم).
   حالة الـ Studio كلها here: التابات + الفيديو (مخفي افتراضيًا) + النوتة +
   مستوى الشرح + القسم الحالي + Smart Resume (localStorage — مفيش migration).
   أي تاب أو أداة بتقرا/تكتب عبر الـ hooks تحت — مفيش props drilling.
   ========================================================================== */

/**
 * خطوات رحلة الدرس (جولة Lesson Experience Redesign) — "start" بطاقة التعريف،
 * و"video" مش خطوة بقى (يدخل جوه «افهم») — فضلت قيمة صالحة للتوافق مع resumes قديمة.
 */
export type StudioTab = "start" | "learn" | "whiteboard" | "video" | "notes" | "practice" | "finish" | "tutor";

/** اللوحات المقسومة (Dock) — "tools" = لوحة أدوات المذاكرة (جولة إعادة التصميم). */
export type StudioDockId = "tutor" | "notebook" | "tools";

/** إحصاء أسئلة الأقسام (Checkpoints) — مصدر حساب التقدم المحلي في الهيدر. */
export type CheckpointStats = { total: number; answered: number; correct: number };

export type NotebookDraft = {
  title: string;
  body: string;
  source: string;
  /** 🖼️ صورة السبورة (dataURL PNG) — بتتحقن في صفحة النوتة تحت النص. */
  image?: string;
};

/** P1: mapping صادق من الأوضاع الأربعة الموجودة — deep_dive/exam_focus في P2. */
export type ExplanationLevel = "simplified" | "standard" | "deep_dive" | "practical" | "exam_focus";

export type TutorContextPayload = {
  lesson: { title: string; subject: string; content: string; description: string };
  extraContext: string;
  /** لغة ردّ المساعد — افتراضيًا العربي؛ بتتبني من اختيار لغة الشرح (مطلب اللغة). */
  language: "ar" | "en";
};

export type LessonStudioLesson = {
  dayId: string;
  topic: string;
  title: string;
  description: string;
  subject: string;
  category: string;
  learningStyle: "practical" | "visual" | "academic";
  xpReward: number;
  isCompleted: boolean;
  dayNumber: number;
};

export type ResumeState = {
  lastTab: StudioTab | null;
  lastSectionId: string | null;
  lastVideoId: string | null;
  updatedAt: string | null;
};

const RESUME_DEBOUNCE_MS = 3000;
/** حد أقصى لنص النوتة المُحقنة — نفس فلسفة حدود الـ payload في القرار المقفول. */
export const MAX_NOTE_DRAFT_CHARS = 20_000;

type LessonStudioContextValue = {
  // ── الدرس (static خلال الزيارة — من page.tsx) ──
  lesson: LessonStudioLesson;
  // ── التنقل ──
  activeTab: StudioTab;
  setActiveTab: (tab: StudioTab) => void;
  navigatorOpen: boolean;
  toggleNavigator: () => void;
  // ── أقسام الدرس (outline — يتغذى من LearnTab) ──
  outline: OutlineSection[];
  setOutline: (sections: OutlineSection[]) => void;
  // ── القسم الحالي (داخل الشرح) ──
  currentSectionId: string | null;
  setCurrentSectionId: (id: string | null) => void;
  // ── الفيديو (مخفي افتراضيًا — البحث lazy) ──
  video: {
    open: boolean;
    active: VideoCandidate | null;
    candidates: VideoCandidate[];
    loading: boolean;
    miniPlayerOn: boolean;
    lastTimestamp: number | null;
  };
  openVideo: (candidate?: VideoCandidate) => void;
  closeVideo: () => void;
  /** أول فتح لتاب الفيديو بس — الصفحة ما بتعملش بحث عند التحميل. */
  ensureVideoLoaded: () => void;
  /** «مش مناسب» — إخفاء ترشيح في الجلسة الحالية بس (P2 مطلب 3). */
  dismissVideoCandidate: (id: string) => void;
  /** الفيديو المختار المحفوظ في الداتابيز (P3) — لو موجود، البحث بيتوفر. */
  savedVideo: SavedLessonVideo | null;
  setSavedVideo: (video: SavedLessonVideo | null) => void;
  // ── النوتة ──
  notebook: {
    open: boolean;
    pendingDraft: NotebookDraft | null;
    /** آخر إضافة اتأكدت — لزر الـ Undo (حتى إغلاق الـ panel). */
    lastAppended: NotebookDraft | null;
  };
  openNotebook: (draft?: NotebookDraft) => void;
  closeNotebook: () => void;
  queueNotebookDraft: (draft: NotebookDraft) => void;
  /**
   * 🖼️ تسجيل مولّد لقطة السبورة (صورة + خلاصة) — الأوامر الصوتية/النصية
   * زي «احفظ السبورة في النوتة» بتنفذ من غير ما الطالب يحرك حاجة.
   */
  registerBoardSnapshot: (fn: (() => NotebookDraft | null) | null) => void;
  /**
   * 🎨 تسجيل مشغّل توليد السبورة — أمر «اشرحلي الجزئية دي على السبورة»
   * من الشات (صوت أو كتابة) بيولّد الشرح على السبورة بتركيز الجزئية.
   */
  registerWhiteboardTrigger: (fn: ((focus: string) => void) | null) => void;
  /** 🎨 طلب شرح على السبورة — من أي مكان؛ فاضي = الشرح كله. */
  requestWhiteboardLesson: (focus: string) => void;
  /** استرجاع آخر نوتة من الداتابيز عند فتح الدرس (P4). */
  restoreNoteFromDb: (draft: NotebookDraft | null) => void;
  /** موافقة الـ Preview — بيرجّع الـ draft المعتمد عشان الـ Panel يبعت postMessage بيه. */
  approvePendingDraft: () => NotebookDraft | null;
  dismissPendingDraft: () => void;
  undoLastAppend: () => void;
  // ── مستوى الشرح ──
  explanationLevel: ExplanationLevel;
  setExplanationLevel: (level: ExplanationLevel) => void;
  // ── طريقة الشرح (P2): general / summary / detailed — مصدر واحد للمحرك ──
  explanationMode: ExplanationMode;
  setExplanationMode: (mode: ExplanationMode) => void;
  /** نص الشرح المخزّن الحالي (لأوضاع الثلاثة) — الـ Tutor بيبقى واعي بيه. */
  explanationSnapshot: string | null;
  setExplanationSnapshot: (text: string | null) => void;
  // ── لغة الشرح (مطلب «الشرح واعي بلغة المادة») ──
  /** اختيار المستخدم المخزَّن لكل درس — auto = «نفس المادة». */
  explanationLangChoice: ExplanationLanguageChoice;
  /** لغة المادة المكتشفة (من GET) — null لو مفيش إشارة كافية. */
  detectedLanguage: ContentLanguage | null;
  /** اللغة المفعّلة: الاختيار الصريح يتفوق على الكشف. */
  resolvedExplanationLanguage: ContentLanguage;
  /** ترحيل حالة اللغة من GET (explanationLang + detectedLanguage). */
  setLanguageState: (next: { stored: "ar" | "en" | null; detected: ContentLanguage | null }) => void;
  /** تغيير الاختيار — بيتحفظ في lesson_content.explanation_lang (best-effort). */
  setExplanationLangChoice: (choice: ExplanationLanguageChoice) => void;
  // ── أوضاع مصدر الإجابة (المرحلة 2 — قرار المستخدم): محاضرتي / خارجية / اربط ──
  /** الوضع الحالي للدرس — محفوظ في localStorage (بدون migration). */
  sourceMode: SourceMode;
  setSourceMode: (mode: SourceMode) => void;
  // ── 🎤 «اسألني أسئلة» (المرحلة 3): Magic يبقى مدرّس يسأل ويتابع ──
  tutorQuizMode: boolean;
  setTutorQuizMode: (on: boolean) => void;
  // ── التقدم والـ Resume ──
  progress: ResumeState;
  saveResume: () => void;
  // ── «اسأل عن ده» (تحديد نص ⇒ Tutor): النص المحدد كسياق + برومبت جاهز يتبعت ──
  /** النص المحدد حاليًا كسياق للـ Tutor — بيتقري في tutorContext لحظة الإرسال. */
  tutorSelection: string | null;
  /** برومبت خارجي جاهز للإرسال (nonce بتزيد مع كل طلب) — TutorChatHost بيرصده ويرسله. */
  tutorAsk: { text: string; nonce: number } | null;
  /** «اسأل عن ده»: النص المحدد بيتخزّن كسياق + البرومبت يتبعت للـ Tutor فورًا. */
  askTutorAbout: (selectedText: string) => void;
  /** إرسال برومبت للـ Tutor من أي مكان (صوت/مقارنة…) — بدون سياق تحديد. */
  sendTutorPrompt: (text: string) => void;
  /**
   * ⚡ أوامر محلية — لو البرومبت طلع أمر نوتة (صوت أو كتابة) بينفذ فورًا
   * من غير نداء AI، وده إيه اتعمل بالظبط (يرند كرسالة تأكيد في لوحة Tutor).
   */
  tutorEcho: { text: string; nonce: number } | null;
  clearTutorEcho: () => void;
  /** بعد ما الـ UnifiedChat يستهلك البرومبت — نفضّي سياق التحديد. */
  clearTutorSelection: () => void;
  /** 🎓 وضع الامتحان — طلب فتحه من أي مكان (Navigator): بيرفع nonce ويفتح خطوة اختبر فهمك. */
  examModeNonce: number;
  requestExamMode: () => void;
  // ── 📄 فتح شريحة من ردود المساعد (شيب «شريحة N») — نفس نمط examModeNonce ──
  /** آخر طلب فتح شريحة — UnitSlideExplorer بيرصده وينتقل لها (consume يفضّيه). */
  openSlideUnit: { number: number; nonce: number } | null;
  requestOpenSlide: (number: number) => void;
  /** بعد ما المستكشف يعالج الطلب — منع إعادة التفعيل عند إعادة تركيب التاب. */
  consumeOpenSlide: () => void;
  // ── سياق الـ Tutor (يُقرأ لحظة الإرسال) ──
  tutorContext: () => TutorContextPayload;
  // ── اللوحات المقسومة (Dock — بديل النوافذ العائمة) ──
  /** اللوحة المفتوحة: tutor | notebook | tools | null — واحدة بس في نفس الوقت. */
  dockId: StudioDockId | null;
  /** ملء الشاشة — اللوحة 100% والمحتوى مخفي مؤقتًا (بيفضل mounted). */
  dockFull: boolean;
  openDock: (id: StudioDockId) => void;
  toggleDock: (id: StudioDockId) => void;
  closeDock: () => void;
  setDockFull: (full: boolean) => void;
  // ── 🎬 قسم الفيديو داخل خطوة «افهم» (مش خطوة مستقلة) ──
  videoSectionOpen: boolean;
  setVideoSectionOpen: (open: boolean) => void;
  // ── 📊 التقدم المحلي (شرائح + أسئلة الأقسام + الإكمال — بدون endpoint) ──
  unitsTotal: number;
  setUnitsTotal: (n: number) => void;
  unitsDoneCount: number;
  setUnitsDoneCount: (n: number) => void;
  checkpointStats: CheckpointStats;
  setCheckpointStats: (stats: CheckpointStats) => void;
  /** آخر لحظة حفظ محلي — الهيدر بيعرض «تم حفظ تقدمك ✓» بعدها مؤقتًا. */
  progressSavedAt: number | null;
  /** تنبيه الحفظ من أي كتابة محلية (فهمتها/إنهاء…) — بخلاف الـ resume التلقائي. */
  notifySaved: () => void;
  // ── ⏱️ جلسة مذاكرة — طلب فتحها من أدوات المذاكرة (نفس نمط examModeNonce) ──
  studySessionNonce: number;
  requestStudySession: () => void;
  // ── 📋 الملخصات (P4) — مصدر واحد: الطباعة في خطوة «افهم» + العرض في أدوات المذاكرة ──
  lessonSummaries: LessonSummaries | null;
  summariesLoading: boolean;
  summariesError: string | null;
  /** نداء AI واحد مجمّع — تتولد مرة وتخزّن (force = إعادة توليد). */
  loadLessonSummaries: (force?: boolean) => Promise<void>;
  /** بذر الملخصات المخزّنة من GET عند فتح الدرس (بدون نداء). */
  restoreLessonSummaries: (summaries: LessonSummaries | null) => void;
  // ── مستكشف الـ Slides (شرح الوحدات لوحدها) ──
  /** مادة الدرس المرفوعة — مصدر كتالوج الوحدات للـ Tutor وأزرار «اشرح Slide». */
  studioSourceMaterial: LessonSourceMaterial | null;
  setStudioSourceMaterial: (material: LessonSourceMaterial | null) => void;
  /** آخر وحدة فتحها الطالب — أزرار «اشرح Slide رقم…» في الـ Tutor بتبني عليها. */
  lastUnitNumber: number | null;
  setLastUnitNumber: (unitNumber: number | null) => void;
  // ── 🏁 إكمال الدرس (رحلة الدرس — محطة 3) ──
  /** الإكمال المخزَّن سيرفري (completion jsonb) — مصدر شارة «درس مكتمل 🎉». */
  lessonCompletion: LessonCompletion | null;
  setLessonCompletion: (completion: LessonCompletion | null) => void;
};

const LessonStudioContext = createContext<LessonStudioContextValue | null>(null);

export function LessonStudioProvider({
  lesson,
  edu,
  children,
}: {
  lesson: LessonStudioLesson;
  /** سياق التعليم (stage/grade/track/faculty) — لبحث الفيديو lazy. */
  edu: { stage?: string; grade?: string; track?: string; faculty?: string };
  children: React.ReactNode;
}) {
  const { dayId } = lesson;

  // ── التنقل ──
  const [activeTab, setActiveTabState] = useState<StudioTab>("start");
  const [navigatorOpen, setNavigatorOpen] = useState(false);

  // ── اللوحات المقسومة (Dock — بديل النوافذ العائمة): لوحة واحدة مفتوحة ──
  //   tutor | notebook | tools | null · dockFull = ملء الشاشة (المحتوى مخفي مؤقتًا).
  const [dockId, setDockId] = useState<StudioDockId | null>(null);
  const [dockFull, setDockFull] = useState(false);

  const closeDock = useCallback(() => {
    setDockId(null);
    setDockFull(false);
  }, []);

  const openDock = useCallback((id: StudioDockId) => {
    setDockId(id);
    setDockFull(false);
  }, []);

  /** زر الهيدر: ضغطة على اللوحة النشطة تقفلها (toggle واضح). */
  const toggleDock = useCallback((id: StudioDockId) => {
    setDockId((prev) => {
      if (prev === id) {
        setDockFull(false);
        return null;
      }
      setDockFull(false);
      return id;
    });
  }, []);

  // ── الأقسام + القسم الحالي ──
  const [outline, setOutline] = useState<OutlineSection[]>([]);
  const [currentSectionId, setCurrentSectionId] = useState<string | null>(null);

  // ── الفيديو: مقفول افتراضيًا — صفر نداء بحث عند تحميل الصفحة ──
  const [videoOpen, setVideoOpen] = useState(false);
  // 🎬 الفيديو مش خطوة مستقلة (جولة إعادة التصميم) — قسم مطوي جوه خطوة «افهم».
  const [videoSectionOpen, setVideoSectionOpenState] = useState(false);
  const [videoActive, setVideoActive] = useState<VideoCandidate | null>(null);
  const [videoCandidates, setVideoCandidates] = useState<VideoCandidate[]>([]);
  const [videoLoading, setVideoLoading] = useState(false);
  const [miniPlayerOn, setMiniPlayerOn] = useState(false);
  const [lastTimestamp, setLastTimestamp] = useState<number | null>(null);
  // «مش مناسب» — آيديهات مترشّحات متشالة من العرض في الجلسة الحالية بس.
  const [dismissedVideoIds, setDismissedVideoIds] = useState<Set<string>>(new Set());
  const videoFetchRef = useRef<{ started: boolean; cancelled: boolean }>({ started: false, cancelled: false });

  const dismissVideoCandidate = useCallback((id: string) => {
    setDismissedVideoIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  // ── الفيديو المحفوظ (P3): «ولّد مرة وخزّن» — البحث بيتوفر لو الفيديو متخزّن ──
  const [savedVideo, setSavedVideo] = useState<SavedLessonVideo | null>(null);
  // Ref مزامن — ensureVideoLoaded بيقرا آخر قيمة بدون ما يتغير معرف الدالة.
  const savedVideoRef = useRef<SavedLessonVideo | null>(null);
  useEffect(() => {
    savedVideoRef.current = savedVideo;
  }, [savedVideo]);

  /** حفظ الفيديو المختار عند أول تشغيل — fire-and-forget (الفشل ما يكسرش التشغيل). */
  const persistVideo = useCallback(
    (candidate: VideoCandidate) => {
      const payload: SavedLessonVideo = {
        videoId: candidate.id,
        title: candidate.title || "فيديو الدرس",
        channel: candidate.channel ?? null,
        embedUrl: candidate.embedUrl,
        watchUrl: candidate.watchUrl,
        thumbnail: candidate.thumbnail ?? null,
        pickedAt: new Date().toISOString(),
      };
      setSavedVideo(payload);
      void fetch("/api/lesson-content", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dayId, action: "set_video", video: payload }),
      }).catch(() => {
        /* الحفظ best-effort — التشغيل أهم */
      });
    },
    [dayId]
  );

  /** بحث الفيديو lazy — نفس payload الصفحة القديمة، بس أول طلب للفيديو بس.
   *  P3: لو فيه فيديو محفوظ للدرس — نعرضه فورًا من غير أي بحث (وفّر النداء). */
  const ensureVideoLoaded = useCallback(() => {
    if (videoFetchRef.current.started) return;
    videoFetchRef.current.started = true;
    // الفيديو المحفوظ موجود ⇒ skip البحث تمامًا (محفوظ من جلسة سابقة).
    if (savedVideoRef.current) {
      const saved: VideoCandidate = {
        id: savedVideoRef.current.videoId,
        title: savedVideoRef.current.title,
        channel: savedVideoRef.current.channel ?? undefined,
        reason: "محفوظ من جلسة سابقة",
        embedUrl: savedVideoRef.current.embedUrl,
        watchUrl: savedVideoRef.current.watchUrl,
        thumbnail: savedVideoRef.current.thumbnail ?? undefined,
        relevanceScore: 1,
      };
      setVideoCandidates([saved]);
      setVideoActive(saved);
      return;
    }
    setVideoLoading(true);
    const payload = {
      subject: lesson.subject || lesson.topic || "",
      lesson: lesson.topic || lesson.title || "",
      topic: lesson.topic || "",
      stage: edu.stage || "",
      grade: edu.grade || "",
      track: edu.track || "",
      faculty: edu.faculty || "",
      curriculum: lesson.category || "",
      unit: lesson.topic || "",
      country: "Egypt",
      language: "arabic",
    };
    fetch("/api/lesson/video", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then((r) => r.json())
      .then((d) => {
        if (videoFetchRef.current.cancelled) return;
        if (d.ok && Array.isArray(d.candidates)) {
          setVideoCandidates(d.candidates);
          // لو الطالب فتح الفيديو قبل ما النتايج توصل — اختار الأفضل فورًا.
          setVideoActive((prev) => prev ?? (d.candidates[0] as VideoCandidate | undefined) ?? null);
        }
      })
      .catch(() => {
        // Video failure must not break page (rule 12 / 15)
      })
      .finally(() => {
        if (!videoFetchRef.current.cancelled) setVideoLoading(false);
      });
  }, [lesson.subject, lesson.topic, lesson.title, lesson.category, edu.stage, edu.grade, edu.track, edu.faculty]);

  useEffect(() => {
    const ref = videoFetchRef.current;
    return () => {
      ref.cancelled = true;
    };
  }, []);

  const openVideo = useCallback(
    (candidate?: VideoCandidate) => {
      ensureVideoLoaded();
      if (candidate) {
        setVideoActive(candidate);
        // P3: أول تشغيل بيتخزّن — الجلسات الجاية من غير بحث.
        persistVideo(candidate);
      }
      setVideoOpen(true);
      setLastTimestamp(null); // بدون enablejsapi — التوقيت عبر &t= فقط (قرار مقفول)
    },
    [ensureVideoLoaded, persistVideo]
  );

  const closeVideo = useCallback(() => {
    setVideoOpen(false);
    setMiniPlayerOn(false);
  }, []);

  /** فتح/قفل قسم الفيديو جوه خطوة «افهم» — القفل والفيديو شغّال ⇒ Mini Player. */
  const setVideoSectionOpen = useCallback((open: boolean) => {
    setVideoSectionOpenState(open);
    if (!open) setMiniPlayerOn(true); // video.open بيفصل ظهور الميني بلاير فعليًا
  }, []);

  // ── النوتة — تعيش في اللوحة المقسومة (dockId === "notebook") ──
  const notebookOpen = dockId === "notebook";
  const [pendingDraft, setPendingDraft] = useState<NotebookDraft | null>(null);
  const [lastAppended, setLastAppended] = useState<NotebookDraft | null>(null);

  /** 💾 حفظ آخر نوتة مربوطة بالدرس في الداتابيز (P4 — بديل localStorage) — best-effort. */
  const persistNote = useCallback(
    (draft: NotebookDraft | null) => {
      void fetch("/api/lesson-content", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dayId, action: "save_note", note: draft }),
      }).catch(() => {
        /* الحفظ best-effort — إضافة النوتة نفسها ما بتتعتمدش عليه */
      });
    },
    [dayId]
  );

  /** استرجاع آخر نوتة من الداتابيز عند فتح الدرس (LearnTab boot). */
  const restoreNoteFromDb = useCallback((draft: NotebookDraft | null) => {
    setLastAppended(draft);
  }, []);

  const openNotebook = useCallback(
    (draft?: NotebookDraft) => {
      if (draft) setPendingDraft(draft);
      openDock("notebook");
    },
    [openDock]
  );

  const closeNotebook = useCallback(() => {
    if (dockId === "notebook") closeDock();
    setPendingDraft(null);
    setLastAppended(null);
  }, [dockId, closeDock]);

  const queueNotebookDraft = useCallback(
    (draft: NotebookDraft) => {
      setPendingDraft(draft);
      openDock("notebook");
    },
    [openDock]
  );

  const dismissPendingDraft = useCallback(() => setPendingDraft(null), []);

  /** موافقة الـ Preview — الـ NotebookPanel هو اللي يبعت الـ postMessage للـ iframe.
   *  P4: الموافقة بتحفظ النوتة مربوطة بالدرس في الداتابيز (زي localStorage قبل كده). */
  const approvePendingDraft = useCallback((): NotebookDraft | null => {
    const approved = pendingDraft;
    if (approved) {
      setLastAppended(approved);
      persistNote(approved);
    }
    setPendingDraft(null);
    return approved;
  }, [pendingDraft, persistNote]);

  const undoLastAppend = useCallback(() => {
    setLastAppended(null);
    persistNote(null);
  }, [persistNote]);

  // ── مستوى الشرح ──
  const [explanationLevel, setExplanationLevel] = useState<ExplanationLevel>("standard");
  // مستكشف الـ Slides: مادة الدرس (كتالوج الوحدات) + آخر وحدة فتحها الطالب.
  const [studioSourceMaterial, setStudioSourceMaterial] = useState<LessonSourceMaterial | null>(null);
  const [lastUnitNumber, setLastUnitNumber] = useState<number | null>(null);
  // 🏁 إكمال الدرس — بيتعرّف من GET أو بعد action: complete_lesson (تاب الإنهاء).
  const [lessonCompletion, setLessonCompletion] = useState<LessonCompletion | null>(null);

  // ── حساب التقدم المحلي (جولة إعادة التصميم — نفس مصادر ملخص الإنهاء، بدون endpoint) ──
  //   شرائح «فهمتها» / الكل + أسئلة الأقسام + الإكمال — بتتغذى من المستكشف والتابات.
  const [unitsTotal, setUnitsTotal] = useState(0);
  const [unitsDoneCount, setUnitsDoneCount] = useState(0);
  const [checkpointStats, setCheckpointStats] = useState<CheckpointStats>({ total: 0, answered: 0, correct: 0 });
  // 💾 مؤشر «تم حفظ تقدمك ✓» — بينور مؤقتًا بعد أي حفظ محلي (debounced).
  const [progressSavedAt, setProgressSavedAt] = useState<number | null>(null);
  const notifySaved = useCallback(() => setProgressSavedAt(Date.now()), []);
  // ⏱️ جلسة مذاكرة — طلب فتح لوحتها من أدوات المذاكرة (نفس نمط examModeNonce).
  const [studySessionNonce, setStudySessionNonce] = useState(0);
  const requestStudySession = useCallback(() => setStudySessionNonce((n) => n + 1), []);

  // ── 📋 الملخصات (P4) — تحميل/تخزين واحد للدرس (نفس action: summaries) ──
  const [lessonSummaries, setLessonSummaries] = useState<LessonSummaries | null>(null);
  const [summariesLoading, setSummariesLoading] = useState(false);
  const [summariesError, setSummariesError] = useState<string | null>(null);
  const loadLessonSummaries = useCallback(
    async (force = false) => {
      if (summariesLoading) return;
      setSummariesLoading(true);
      setSummariesError(null);
      try {
        const response = await fetch("/api/lesson-content", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ dayId, action: "summaries", force }),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data?.ok || !data?.summaries) {
          throw new Error(data?.error?.message || "التلخيص فشل — جرّب تاني.");
        }
        setLessonSummaries(data.summaries as LessonSummaries);
      } catch (error) {
        setSummariesError(error instanceof Error ? error.message : "التلخيص فشل — جرّب تاني.");
      } finally {
        setSummariesLoading(false);
      }
    },
    [dayId, summariesLoading]
  );

  // ── طريقة الشرح (P2): الوضع الافتراضي = شرح عام ──
  const [explanationMode, setExplanationMode] = useState<ExplanationMode>("general");
  const [explanationSnapshot, setExplanationSnapshot] = useState<string | null>(null);

  // ── «اسأل عن ده»: النص المحدد كسياق + برومبت جاهز (nonce = مشغّل إرسال واحد) ──
  const [tutorSelection, setTutorSelection] = useState<string | null>(null);
  const [tutorAsk, setTutorAsk] = useState<{ text: string; nonce: number } | null>(null);
  const tutorAskNonceRef = useRef(0);

  // ── ⚡ أوامر محلية (صوت/كتابة بدون AI) + 🖼️ لقطة السبورة المسجلة ──
  const [tutorEcho, setTutorEcho] = useState<{ text: string; nonce: number } | null>(null);
  const tutorEchoNonceRef = useRef(0);
  const clearTutorEcho = useCallback(() => setTutorEcho(null), []);
  /** مولّد لقطة السبورة — WhiteboardSection بيسجله وهو مركّب. */
  const boardSnapshotRef = useRef<(() => NotebookDraft | null) | null>(null);
  const registerBoardSnapshot = useCallback((fn: (() => NotebookDraft | null) | null) => {
    boardSnapshotRef.current = fn;
  }, []);

  /** 🎨 مشغّل توليد السبورة — WhiteboardSection بيسجله (بيفتح التاب ويولّد بتركيز). */
  const whiteboardTriggerRef = useRef<((focus: string) => void) | null>(null);
  const registerWhiteboardTrigger = useCallback((fn: ((focus: string) => void) | null) => {
    whiteboardTriggerRef.current = fn;
  }, []);
  const requestWhiteboardLesson = useCallback((focus: string) => {
    const trigger = whiteboardTriggerRef.current;
    tutorEchoNonceRef.current += 1;
    if (!trigger) {
      setTutorEcho({
        text: "🎨 السبورة مش مفتوحة لسه — افتح تاب «السبورة» في الدرس الأول وبعدها أقدر أرسم لك.",
        nonce: tutorEchoNonceRef.current,
      });
      setDockId("tutor");
      return;
    }
    setTutorEcho({
      text: focus.trim()
        ? `🎨 ماشي — بشرح «${focus.trim().slice(0, 60)}» على السبورة دلوقتي…`
        : "🎨 ماشي — بجهز الشرح على السبورة دلوقتي…",
      nonce: tutorEchoNonceRef.current,
    });
    trigger(focus.slice(0, 300));
  }, []);

  const sendTutorPrompt = useCallback((text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    // ⚡ أمر نوتة مباشر (صوت أو كتابة)؟ بينفذ محليًا — صفر كريدت وصفر انتظار.
    // الصوت بيوصل ملفوفًا في «اشرح لي النص ده: «...»» — فبنطارد المقتبس كمان.
    const command = matchNotebookCommand(trimmed);
    if (command) {
      let draft: NotebookDraft | null = null;
      if (command === "note_board") draft = boardSnapshotRef.current?.() ?? null;
      if (!draft) {
        // نوتة الشرح: آخر شرح ظهر للطالب، ومفيش ⇒ وصف الدرس.
        const body = explanationSnapshot?.trim() || lesson.description.trim();
        draft = {
          title: `شرح: ${lesson.title || lesson.topic}`,
          body: body.slice(0, 8_000),
          source: "whiteboard-command",
        };
      }
      queueNotebookDraft(draft);
      tutorEchoNonceRef.current += 1;
      setTutorEcho({
        text:
          command === "note_board"
            ? "📝 جهزت صورة السبورة وخلاصة الشرح في النوتة — راجعها واضغط تأكيد 👌"
            : "📝 جهزت خلاصة الشرح في النوتة — راجعها واضغط تأكيد 👌",
        nonce: tutorEchoNonceRef.current,
      });
      return;
    }
    // 🎨 أمر السبورة — «اشرحلي الجزئية دي على السبورة» ⇒ توليد بتركيز الجزئية.
    const wbCommand = matchWhiteboardCommand(trimmed);
    if (wbCommand) {
      // إشارة («الجزئية دي») ⇒ النص المحدد هو الجزئية المطلوبة.
      const selection = tutorSelection?.trim() ?? "";
      const focus = wbCommand.deictic ? selection : wbCommand.focus;
      requestWhiteboardLesson(focus);
      setTutorSelection(null);
      return;
    }
    tutorAskNonceRef.current += 1;
    setTutorAsk({ text: trimmed.slice(0, 4000), nonce: tutorAskNonceRef.current });
    // المساعد بتعيش في اللوحة المقسومة — مفيش تاب منفصل.
    setDockId("tutor");
  }, [lesson, explanationSnapshot, queueNotebookDraft, tutorSelection, requestWhiteboardLesson]);

  const askTutorAbout = useCallback(
    (selectedText: string) => {
      const snippet = selectedText.trim().slice(0, 2000);
      if (!snippet) return;
      setTutorSelection(snippet);
      sendTutorPrompt(`اشرح لي النص ده اللي حددته من الدرس:\n«${snippet}»`);
    },
    [sendTutorPrompt]
  );

  const clearTutorSelection = useCallback(() => setTutorSelection(null), []);

  // 🎓 وضع الامتحان — nonce بيرتفع مع كل طلب (PracticeLabTab بيرصده).
  const [examModeNonce, setExamModeNonce] = useState(0);
  const requestExamMode = useCallback(() => {
    setExamModeNonce((n) => n + 1);
    setActiveTabState("practice");
  }, []);

  // 📄 فتح شريحة من شيب «شريحة N» في ردود المساعد — nonce + فتح خطوة «افهم».
  const [openSlideUnit, setOpenSlideUnit] = useState<{ number: number; nonce: number } | null>(null);
  const requestOpenSlide = useCallback((number: number) => {
    setOpenSlideUnit((prev) => ({ number, nonce: (prev?.nonce ?? 0) + 1 }));
    setActiveTabState("learn");
  }, []);
  const consumeOpenSlide = useCallback(() => setOpenSlideUnit(null), []);

  // ── لغة الشرح (مطلب «الشرح واعي بلغة المادة») ──
  const [explanationLangChoice, setExplanationLangChoiceState] = useState<ExplanationLanguageChoice>("auto");
  const [detectedLanguage, setDetectedLanguage] = useState<ContentLanguage | null>(null);
  const resolvedExplanationLanguage: ContentLanguage = resolveExplanationLanguage(explanationLangChoice, detectedLanguage);

  const setLanguageState = useCallback((next: { stored: "ar" | "en" | null; detected: ContentLanguage | null }) => {
    setExplanationLangChoiceState(next.stored ?? "auto");
    setDetectedLanguage(next.detected);
  }, []);

  /** تغيير الاختيار — حفظ best-effort في lesson_content (null = نفس المادة). */
  const setExplanationLangChoice = useCallback(
    (choice: ExplanationLanguageChoice) => {
      setExplanationLangChoiceState(choice);
      void fetch("/api/lesson-content", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dayId, action: "set_language", lang: choice === "auto" ? null : choice }),
      }).catch(() => {
        /* الحفظ best-effort — التبديل الفوري أهم */
      });
    },
    [dayId]
  );

  // ── أوضاع مصدر الإجابة (المرحلة 2): محاضرتي / خارجية / اربط — localStorage للدرس ──
  const [sourceMode, setSourceModeState] = useState<SourceMode>("material");
  useEffect(() => {
    try {
      const raw = localStorage.getItem(sourceModeStorageKey(dayId));
      // eslint-disable-next-line react-hooks/set-state-in-effect -- مزامنة مع localStorage (نفس نمط resume)
      if (isSourceMode(raw)) setSourceModeState(raw);
    } catch {
      /* تجاهل */
    }
  }, [dayId]);
  const setSourceMode = useCallback(
    (mode: SourceMode) => {
      setSourceModeState(mode);
      try {
        localStorage.setItem(sourceModeStorageKey(dayId), mode);
      } catch {
        /* الحفظ محلي best-effort */
      }
    },
    [dayId]
  );

  // ── 🎤 «اسألني أسئلة» (المرحلة 3): وضع المدرّس — localStorage للدرس ──
  const [tutorQuizMode, setTutorQuizModeState] = useState(false);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(`lesson-quiz-me:${dayId}`);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- مزامنة مع localStorage (نفس نمط resume)
      if (raw === "1") setTutorQuizModeState(true);
    } catch {
      /* تجاهل */
    }
  }, [dayId]);
  const setTutorQuizMode = useCallback(
    (on: boolean) => {
      setTutorQuizModeState(on);
      try {
        localStorage.setItem(`lesson-quiz-me:${dayId}`, on ? "1" : "0");
      } catch {
        /* الحفظ محلي best-effort */
      }
    },
    [dayId]
  );

  // ── Smart Resume — localStorage `lesson-resume:<dayId>` (عمود resume = P2) ──
  const [progress, setProgress] = useState<ResumeState>({ lastTab: null, lastSectionId: null, lastVideoId: null, updatedAt: null });
  const resumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const saveResume = useCallback(() => {
    if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
    resumeTimerRef.current = setTimeout(() => {
      try {
        setProgress((prev) => ({
          lastTab: prev.lastTab ?? activeTab,
          lastSectionId: prev.lastSectionId,
          lastVideoId: prev.lastVideoId,
          updatedAt: new Date().toISOString(),
        }));
      } catch {
        /* تجاهل */
      }
    }, RESUME_DEBOUNCE_MS);
  }, [activeTab]);

  // أول تحميل: قراءة آخر موضع — من غير أي استعلام شبكة أو AI.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(`lesson-resume:${dayId}`);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<ResumeState>;
        // مزامنة مع نظام خارجي (localStorage) — نفس نمط LessonProgressPanel المعتمد.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setProgress({
          lastTab: (parsed.lastTab as StudioTab | null) ?? null,
          lastSectionId: parsed.lastSectionId ?? null,
          lastVideoId: parsed.lastVideoId ?? null,
          updatedAt: parsed.updatedAt ?? null,
        });
      }
    } catch {
      /* تجاهل */
    }
  }, [dayId]);

  // الكتابة: أي تغيير تاب/قسم/فيديو ⇒ حفظ debounced (3 ثواني) — صفر نداء شبكة.
  useEffect(() => {
    if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
    resumeTimerRef.current = setTimeout(() => {
      try {
        const next: ResumeState = {
          lastTab: activeTab,
          lastSectionId: currentSectionId,
          lastVideoId: videoActive?.id ?? null,
          updatedAt: new Date().toISOString(),
        };
        setProgress(next);
        localStorage.setItem(`lesson-resume:${dayId}`, JSON.stringify(next));
        // 💾 أي حفظ تقدم ⇒ مؤشر «تم حفظ تقدمك ✓» في الهيدر (مؤقت).
        setProgressSavedAt(Date.now());
      } catch {
        /* تجاهل */
      }
    }, RESUME_DEBOUNCE_MS);
    return () => {
      if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
    };
  }, [activeTab, currentSectionId, videoActive?.id, dayId]);

  /** تبديل الخطوة — «tutor» بيفتح لوحة المساعد، و«video» بيرجع لخطوة «افهم»
   *  مع فتح قسم الفيديو جواها (الفيديو مش خطوة مستقلة — جولة إعادة التصميم). */
  const setActiveTab = useCallback(
    (tab: StudioTab) => {
      if (tab === "tutor") {
        openDock("tutor");
        return;
      }
      if (tab === "video") {
        setVideoSectionOpenState(true);
        setActiveTabState("learn");
        return;
      }
      setActiveTabState(tab);
    },
    [openDock]
  );

  const toggleNavigator = useCallback(() => setNavigatorOpen((v) => !v), []);

  /** سياق الـ Tutor — دالة مش قيمة: بتتقري لحظة الإرسال (§2.4).
   *  P2: واعي بطريقة الشرح المختارة (عام/تلخيصي/تفصيلي) والشرح المخزّن —
   *  الطالب لما يسأل سؤال شرح، الرد بيكون على نفس الوضع وبناءً على الشرح المخزّن.
   *  ولغة الشرح (مطلب اللغة): المساعد يرد بنفس لغة الشرح المختارة. */
  const tutorContext = useCallback((): TutorContextPayload => {
    const snapshotExcerpt = explanationSnapshot?.trim().slice(0, 3500) ?? "";
    // 🎓 Adaptive Teaching Engine (المرحلة 2): البروفايل ونوع المحتوى من
    // المادة + الموضوع + عينة الشرح المتاح — مش اسم الكلية (نقّي ومشترك سيرفرًا).
    const teachingSample = snapshotExcerpt || lesson.description;
    const teachingProfile = detectTeachingProfile(lesson.subject, lesson.topic, teachingSample);
    const teachingContentType = detectContentType(teachingSample);
    const lines = [
      currentSectionId ? `القسم الحالي في الشرح: ${currentSectionId.replace(/^sec-\d+-/, "")}` : null,
      `مستوى الشرح المختار: ${explanationLevel}`,
      `طريقة الشرح المختارة: ${EXPLANATION_MODE_LABELS[explanationMode]} — لو الطالب طلب شرح، التزم بنفس الطريقة دي.`,
      tutorTeachingLine(lesson.subject, teachingProfile, teachingContentType),
      tutorLanguageLine(resolvedExplanationLanguage),
      // 📄🌐🔗 وضع مصدر الإجابة — تعليمات صريحة: الأولوية للمصدر + تنبيه المعلومات الخارجية.
      sourceModeLine(sourceMode),
      // 🎤 وضع «اسألني أسئلة» — Magic يبقى مدرّس يسأل ويتابع إجابات الطالب.
      tutorQuizMode ? QUIZ_ME_TUTOR_LINE : null,
      snapshotExcerpt
        ? `مقتطف من الشرح المخزّن للدرس (ارجع له وخلي إجابتك متسقة معه):\n${snapshotExcerpt}`
        : null,
      // 🎬 توصيات Magic (المرحلة 4): لما فيديو مفتوح، المساعد يرشّحه للجزء المناسب صراحةً.
      videoOpen && videoActive
        ? `🎬 فيديو مفتوح: «${videoActive.title}»${lastTimestamp ? ` — الطالب واقف عند التوقيت ${lastTimestamp} ثانية` : ""}. لو الشرح الحالي أو سؤال الطالب يغطيه الفيديو ده، اقترح عليه صراحةً «شوف الفيديو ده للجزء ${currentSectionId ? currentSectionId.replace(/^sec-\d+-/, "") : "اللي إحنا فيه"}» بالتوقيت المناسب — من غير ما تعيد شرح اللي فيه.`
        : null,
      tutorSelection ? `الطالب حدّد النص ده من الشرح وبيسأل عنه:\n«${tutorSelection}»` : null,
    ].filter(Boolean);
    return {
      lesson: {
        title: lesson.topic || lesson.title,
        subject: lesson.subject,
        content: snapshotExcerpt || lesson.description,
        description: lesson.description,
      },
      extraContext: lines.join("\n"),
      language: resolvedExplanationLanguage,
    };
  }, [currentSectionId, explanationLevel, explanationMode, explanationSnapshot, videoOpen, videoActive, lastTimestamp, tutorSelection, lesson, resolvedExplanationLanguage, sourceMode, tutorQuizMode]);

  const value = useMemo<LessonStudioContextValue>(
    () => ({
      lesson,
      activeTab,
      setActiveTab,
      navigatorOpen,
      toggleNavigator,
      outline,
      setOutline,
      currentSectionId,
      setCurrentSectionId,
      video: {
        open: videoOpen,
        active: videoActive,
        // المرشّحات المرفوضة («مش مناسب») متشالة من العرض في الجلسة الحالية.
        candidates: videoCandidates.filter((c) => !dismissedVideoIds.has(c.id)),
        loading: videoLoading,
        miniPlayerOn,
        lastTimestamp,
      },
      openVideo,
      closeVideo,
      ensureVideoLoaded,
      dismissVideoCandidate,
      savedVideo,
      setSavedVideo,
      notebook: { open: notebookOpen, pendingDraft, lastAppended },
      openNotebook,
      closeNotebook,
      queueNotebookDraft,
      registerBoardSnapshot,
      registerWhiteboardTrigger,
      requestWhiteboardLesson,
      restoreNoteFromDb,
      approvePendingDraft,
      dismissPendingDraft,
      undoLastAppend,
      explanationLevel,
      setExplanationLevel,
      explanationMode,
      setExplanationMode,
      explanationSnapshot,
      setExplanationSnapshot,
      explanationLangChoice,
      detectedLanguage,
      resolvedExplanationLanguage,
      setLanguageState,
      setExplanationLangChoice,
      sourceMode,
      setSourceMode,
      tutorQuizMode,
      setTutorQuizMode,
      progress,
      saveResume,
      tutorSelection,
      tutorAsk,
      askTutorAbout,
      sendTutorPrompt,
      tutorEcho,
      clearTutorEcho,
      clearTutorSelection,
      examModeNonce,
      requestExamMode,
      openSlideUnit,
      requestOpenSlide,
      consumeOpenSlide,
      tutorContext,
      dockId,
      dockFull,
      openDock,
      toggleDock,
      closeDock,
      setDockFull,
      videoSectionOpen,
      setVideoSectionOpen,
      unitsTotal,
      setUnitsTotal,
      unitsDoneCount,
      setUnitsDoneCount,
      checkpointStats,
      setCheckpointStats,
      progressSavedAt,
      notifySaved,
      studySessionNonce,
      requestStudySession,
      lessonSummaries,
      summariesLoading,
      summariesError,
      loadLessonSummaries,
      restoreLessonSummaries: setLessonSummaries,
      studioSourceMaterial,
      setStudioSourceMaterial,
      lastUnitNumber,
      setLastUnitNumber,
      lessonCompletion,
      setLessonCompletion,
    }),
    [
      lesson, activeTab, setActiveTab, navigatorOpen, toggleNavigator, outline, currentSectionId,
      videoOpen, videoActive, videoCandidates, videoLoading, miniPlayerOn, lastTimestamp, dismissedVideoIds,
      openVideo, closeVideo, ensureVideoLoaded, dismissVideoCandidate, savedVideo, notebookOpen, pendingDraft, lastAppended,
      openNotebook, closeNotebook, queueNotebookDraft, registerBoardSnapshot, registerWhiteboardTrigger, requestWhiteboardLesson, restoreNoteFromDb, approvePendingDraft, dismissPendingDraft,
      undoLastAppend, explanationLevel, explanationMode, explanationSnapshot, explanationLangChoice,
      detectedLanguage, resolvedExplanationLanguage, setLanguageState, setExplanationLangChoice,
      sourceMode, setSourceMode, tutorQuizMode, setTutorQuizMode,
      progress, saveResume,
      tutorSelection, tutorAsk, askTutorAbout, sendTutorPrompt, tutorEcho, clearTutorEcho, clearTutorSelection, examModeNonce, requestExamMode, tutorContext,
      openSlideUnit, requestOpenSlide, consumeOpenSlide,
      dockId, dockFull, openDock, toggleDock, closeDock, videoSectionOpen,
      unitsTotal, unitsDoneCount, checkpointStats, progressSavedAt, notifySaved, studySessionNonce,
      requestStudySession, setVideoSectionOpen,
      lessonSummaries, summariesLoading, summariesError, loadLessonSummaries,
      studioSourceMaterial, lastUnitNumber, lessonCompletion,
    ]
  );

  return <LessonStudioContext.Provider value={value}>{children}</LessonStudioContext.Provider>;
}

// ── الـ hooks العامة (§2.3) ──

export function useLessonStudio(): LessonStudioContextValue {
  const ctx = useContext(LessonStudioContext);
  if (!ctx) throw new Error("useLessonStudio لازم يتستخدم جوه LessonStudioProvider");
  return ctx;
}

export function useStudioTab(tab: StudioTab) {
  const { activeTab, setActiveTab } = useLessonStudio();
  return {
    isActive: activeTab === tab,
    open: () => setActiveTab(tab),
    close: () => setActiveTab("learn"),
  };
}

export function useTutorContext() {
  const { tutorContext } = useLessonStudio();
  return tutorContext;
}

export function useNotebook() {
  const { notebook, openNotebook, closeNotebook, queueNotebookDraft, restoreNoteFromDb, approvePendingDraft, dismissPendingDraft, undoLastAppend } = useLessonStudio();
  return { notebook, openNotebook, closeNotebook, queueNotebookDraft, restoreNoteFromDb, approvePendingDraft, dismissPendingDraft, undoLastAppend };
}

export function useStudioVideo() {
  const { video, openVideo, closeVideo, ensureVideoLoaded, dismissVideoCandidate } = useLessonStudio();
  return { video, openVideo, closeVideo, ensureVideoLoaded, dismissVideoCandidate };
}

/** طريقة الشرح (P2): الوضع المختار + الشرح المخزّن — مصدر واحد لـ Learn والـ Tutor. */
export function useStudioExplanation() {
  const { explanationMode, setExplanationMode, explanationSnapshot, setExplanationSnapshot, explanationLevel, setExplanationLevel } = useLessonStudio();
  return { explanationMode, setExplanationMode, explanationSnapshot, setExplanationSnapshot, explanationLevel, setExplanationLevel };
}

/** لغة الشرح (مطلب «الشرح واعي بلغة المادة») — الاختيار والكشف والمفعّلة. */
export function useStudioLanguage() {
  const { explanationLangChoice, detectedLanguage, resolvedExplanationLanguage, setLanguageState, setExplanationLangChoice } = useLessonStudio();
  return { explanationLangChoice, detectedLanguage, resolvedExplanationLanguage, setLanguageState, setExplanationLangChoice };
}

/** وضع مصدر الإجابة (المرحلة 2): محاضرتي / خارجية / اربط الاثنين. */
export function useSourceMode() {
  const { sourceMode, setSourceMode } = useLessonStudio();
  return { sourceMode, setSourceMode };
}

export function useStudioResume() {
  const { progress, saveResume } = useLessonStudio();
  return { progress, saveResume };
}

/** «اسأل عن ده» — النص المحدد كسياق + إرسال برومبت للـ Tutor (من أي تاب). */
export function useTutorAsk() {
  const { tutorSelection, tutorAsk, askTutorAbout, sendTutorPrompt, clearTutorSelection } = useLessonStudio();
  return { tutorSelection, tutorAsk, askTutorAbout, sendTutorPrompt, clearTutorSelection };
}
