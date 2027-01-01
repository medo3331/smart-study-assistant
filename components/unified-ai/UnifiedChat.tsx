"use client";
/* eslint-disable react-hooks/set-state-in-effect -- syncing conversations and URL-selected chat with external state */
/* eslint-disable @next/next/no-img-element -- previewUrl is dynamic blob URL, next/image not suitable */
/* eslint-disable @typescript-eslint/no-explicit-any -- TODO: proper typing requires architecture change, tracked separately */
/**
 * Unified Chat                              *         AgentRouter / OCR / 11 Agents            * Upload: ?? (PDF/text) / ??? (image) ? Preview ? OCR         ? Router         Response.
 *                  api/unified-ai       OCR + Router              
 */
import { useState, useRef, useCallback, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Send, Paperclip, ImagePlus, X, LoaderCircle, Sparkles, Crown, ShoppingBag, Clock, MessageCircle, Square, Pencil, Trash2, FileText, Globe, Mic, SlidersHorizontal } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ChatHeader, type ChatStudyMode } from "@/components/unified-ai/ChatHeader";
import { WeeklyQuotaBar, refreshWeeklyQuotaBar } from "@/components/unified-ai/WeeklyQuotaBar";
import { MessageContent } from "@/components/unified-ai/MessageContent";
import { ChatSlides, type ChatSlide } from "@/components/unified-ai/ChatSlides";
import { collectSlideNumbers } from "@/lib/lesson/slide-mentions";
import { FeatureGuide } from "@/components/FeatureGuide";
import { guides } from "@/lib/guides";
import { useLanguage } from "@/lib/i18n/LanguageProvider";
import { useTtsConfirm } from "@/hooks/useTtsConfirm";
import { notifyCreditsChanged } from "@/lib/upsell/use-plan-quota";
import { getSupportPhone, buildWhatsAppReport, buildWhatsAppUrl } from "@/lib/unified-ai/whatsapp-report";
import { CREDIT_COSTS } from "@/lib/ai/credit-pricing";
import { isMagicPersonaId } from "@/lib/magic/personas";
import type { AgentArtifact } from "@/lib/agent/actions";
import { AgentArtifacts } from "@/components/unified-ai/AgentArtifacts";
import { CitationsBlock } from "@/components/unified-ai/CitationsBlock";
import { extractPlanDraft, stripPlanFence } from "@/lib/agent/plan-draft";
import { extractWeeklyPlanDraft, stripWeeklyPlanFence } from "@/lib/agent/weekly-plan-draft";
import { extractAgentActions } from "@/lib/agent/actions";
import { buildChatWelcomeGreeting } from "@/lib/magic/greeting";
import { PlanApproveCard } from "./PlanApproveCard";
import { WeeklyPlanApproveCard } from "./WeeklyPlanApproveCard";
import { progressStepsForPrompt } from "@/lib/ai/progress";
import { classifyError, buildSupportErrorMessage } from "@/lib/errors/error-codes";
// 🎨 chips أساليب الشرح — قيم معروفة مسبقًا تطابق EXPLANATION_STYLES في السيرفر.
const STYLE_CHIPS = [
  { id: "simpler", label: "🪄 أبسط" },
  { id: "detailed", label: "📖 تفصيلي" },
  { id: "brief", label: "⚡ مختصر" },
  { id: "example", label: "🧪 بمثال" },
  { id: "analogy", label: "🎯 بتشبيه" },
  { id: "steps", label: "🪜 خطوة بخطوة" },
  { id: "english", label: "🌍 بالإنجليزي" },
] as const;

// ⚡ أوامر Magic الجاهزة — بتظهر في الشات الرئيسي لو مفيش chips من الخارج
//    (الضغطة بتبعت الأمر فورًا والوكيل بينفّذه: اختبار/خطة/ملف/مهام/مخطط).
const MAGIC_COMMANDS: { label: string; prompt: string; onClick?: () => void }[] = [
  { label: "🧪 اختبرني", prompt: "اختبرني اختبار سريع على آخر جزء ذاكرته" },
  { label: "🗺️ خطط لي", prompt: "اعمل لي خطة مذاكرة" },
  { label: "📄 لخّص لي", prompt: "لخّص لي المحاضرة الأخيرة في ملف ملخص" },
  { label: "📊 عرض تقديمي", prompt: "اعمل لي عرض تقديمي عن موضوع مذاكرتي الأخير" },
  { label: "📋 مهامي", prompt: "مهامي إيه النهارده؟" },
  { label: "🗺️ مخطط", prompt: "اعمل لي مخطط ذهني عن موضوع مذاكرتي الأخير" },
];
// 📡 أقصى عدد أجزاء التكملة — نفس القيمة اللي في الواجهة لعرض التكلفة القصوى للطالب.
const MAX_CONTINUATION_PARTS = 4;

function supportWhatsappHref(code?: string, detail?: string) {
  const phone = getSupportPhone();
  if (!phone) return "";
  const msg = buildWhatsAppReport({
    errorCode: code || "UNKNOWN",
    sanitizedSummary: detail ? detail.slice(0, 200) : undefined,
    timestamp: new Date().toISOString(),
  });
  return buildWhatsAppUrl(phone, msg);
}

type ChatMsg = {
  role: "user" | "assistant";
  content: string;
  attachmentName?: string;
  /** ⚡ استهلاك الطلب — من السيرفر (مصدر التكلفة الوحيد). */
  creditsUsed?: number;
  /** 🎭 الشخصية التي أجابت — من Persona Orchestrator. */
  persona?: string;
  /** 📖 عنوان المصدر المرتبط بالإجابة (workspace/lecture) — citation بسيط. */
  sourceTitle?: string;
  /** 📎 Citations (المرحلة 2) — اقتباسات موثّقة من المصدر، من السيرفر. */
  citations?: { family: "lecture" | "material"; sourceId: string; title: string; sentence: string; excerpt: string }[];
  /** إجراءات مقترحة (مثال: زر «افتح مولّد الامتحان»). */
  actions?: { label: string; href: string; external?: boolean }[];
  /** 🛠️ نتائج أدوات Magic Agent (مخططات/ملفات/صور/بحث/اختبارات). */
  artifacts?: AgentArtifact[];
};

type Attachment = {
  file: File;
  previewUrl: string;
  kind: "image" | "pdf" | "text";
};

type LessonContext = {
  title?: string;
  subject?: string;
  content?: string;
  description?: string;
};

/** ⏱ مقطع تفريغ من /api/lectures/[id]/segments (index · start · end · text). */
type LectureSegment = {
  index: number;
  start: number;
  end: number | null;
  text: string;
};

/** ثواني ⇒ «12:30» — عرض توقيت المقطع في الفهرس. */
function segTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function UnifiedChat({
  initialContext,
  lesson,
  initialConversationId,
  initialDraft,
  initialSourceId,
  initialSourceFamily,
  initialSourceTitle,
  compact = false,
  quickPrompts,
  inputPlaceholder,
  externalPrompt,
  onExternalPromptConsumed,
  beforeSend,
  augmentContext,
  onOpenSlide,
}: {
  initialContext?: any;
  lesson?: LessonContext;
  initialConversationId?: string;
  /** رسالة جاهزة في خانة الكتابة — من ردود سريعة خارجية (?q=). */
  initialDraft?: string;
  /** 📚 مصدر مفتوح من مساحة العمل (?lectureId= / ?fileId=) — الشات بيعرف
      المحاضرة/الملف ده من أول رسالة وكل أمر بيتنفذ عليه. */
  initialSourceId?: string;
  initialSourceFamily?: "lecture" | "material";
  initialSourceTitle?: string;
  /** 🎛️ وضع اللوحة الجانبية (Lesson Studio TutorPanel): من غير شريط المحادثات
      الجانبي وبارتفاع الحاوية — نفس منطق الشات مايتغيرش. */
  compact?: boolean;
  /** ⚡ أزرار سريعة فوق شريط الكتابة (Lesson Studio P2: شرح عام/تلخيصي/تفصيلي) —
      الضغطة بتبعت البرومبت مباشرة عبر نفس مسار الإرسال، و`onClick` اختياري
      لحالة جانبية (زي تحديث وضع الشرح في الـ provider). */
  quickPrompts?: { label: string; prompt?: string; onClick?: () => void }[];
  /** 💬 نص placeholder خانة الكتابة (Lesson Studio: «اسأل Magic…») — اختياري. */
  inputPlaceholder?: string;
  /** 📌 برومبت خارجي جاهز (Lesson Studio: «اسأل عن ده» / الصوت) — بتتبعت مرة واحدة
      لما الـ nonce يتغيّر، عبر نفس مسار الإرسال — بدون أي تعديل سيرفر. */
  externalPrompt?: { text: string; nonce: number } | null;
  onExternalPromptConsumed?: () => void;
  /** ⚡ اعتراض قبل الإرسال (Lesson Studio: أوامر محلية زي «اشرح على السبورة»
      و«احفظ في النوتة») — يرجّع true ⇒ الرسالة اتنفذت محليًا ومتتبعتش للـ AI. */
  beforeSend?: (text: string) => boolean;
  /** 🔍 إثراء سياق الطلب من رسالة الطالب قبل الإرسال (Lesson Studio: كشف
      «اشرح slide N» client-side وإضافة نص الوحدة للسياق) — نقية: بترجّع ctx. */
  augmentContext?: (prompt: string, ctx: Record<string, unknown>) => Record<string, unknown>;
  /** 📄 شيبس «شريحة N» القابلة للضغط في ردود المساعد (Lesson Studio) — الضغطة بتفتح الشريحة في المستكشف. */
  onOpenSlide?: (number: number) => void;
}) {
  const router = useRouter();
  const { locale } = useLanguage();
  const isAr = locale === "ar";
  const [messages, setMessages] = useState<ChatMsg[]>([
    { role: "assistant", content: buildChatWelcomeGreeting(null, typeof window !== "undefined" ? new Date().getHours() : 12), },
  ]);
  const [input, setInput] = useState(initialDraft ?? "");
  const [loading, setLoading] = useState(false);
  // 🔄 تقييم ردود ماجيك — آخر رد بس (بيتخزن ويستخدم في تحسين البرومبت).
  const [ratedIdx, setRatedIdx] = useState<number | null>(null);
  const lastAssistantIdx = messages.reduce((acc, m, i) => (m.role === "assistant" ? i : acc), -1);
  const sendFeedback = async (rating: "up" | "down", idx: number) => {
    setRatedIdx(idx);
    try {
      await fetch("/api/magic/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rating }),
      });
    } catch { /* التقييم اختياري — الفشل صامت */ }
  };
  // ⚡ البث الحقيقي — نص الرد وهو واصل لحظة بلحظة (delta) قبل رسالة نهائية.
  const [streamText, setStreamText] = useState<string | null>(null);
  const [conversations, setConversations] = useState<Array<{ id: string; title: string; updated_at: string }>>([]);
  // 🗂️ سجل المحادثات — ChatGPT style: مفتوح افتراضيًا على الديسكتوب، والحالة
  //    بتحفظ على الجهاز. على الموبايل مقفول (overlay) والزر ☰ بيفتحه.
  const [sidebarOpen, setSidebarOpenState] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      const saved = window.localStorage.getItem("chat-sidebar-open");
      if (saved !== null) return saved === "1";
    } catch { /* ignore */ }
    return window.innerWidth >= 768;
  });
  const setSidebarOpen = (v: boolean | ((prev: boolean) => boolean)) => {
    setSidebarOpenState((prev) => {
      const next = typeof v === "function" ? v(prev) : v;
      try { window.localStorage.setItem("chat-sidebar-open", next ? "1" : "0"); } catch { /* ignore */ }
      return next;
    });
  };
  const [loadingConversations, setLoadingConversations] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [studyMode, setStudyMode] = useState<ChatStudyMode>("explain");
  const [conversationId, setConversationId] = useState<string | null>(null);
  // 🧭 Phase 1 — المصدر النشط: إشارة client-side فقط (sourceId من ردود السيرفر
  //    الموثوقة) بتتبعت مع كل رسالة كـ hint — التصريح والملكية بيتحققوا server-side.
  // 🧭 المصدر النشط — بيتفعّل من فتح محاضرة/ملف في الشات (?lectureId=) أو من
  //    رد السيرفر الموثوق بعد بحث مساحة العمل. البيانات اللي بتوصل للموديل
  //    بتتحقق من الملكية على السيرفر في كل طلب.
  const [activeSource, setActiveSource] = useState<{ id: string; family: "lecture" | "material" } | null>(
    initialSourceId && (initialSourceFamily === "lecture" || initialSourceFamily === "material")
      ? { id: initialSourceId, family: initialSourceFamily }
      : null,
  );
  const [sourceTitle, setSourceTitle] = useState<string | null>(initialSourceTitle ?? null);
  // رصيد الكريدت بعد آخر طلب — السيرفر هو مصدره الوحيد (metadata.balance)
  const [creditBalance, setCreditBalance] = useState<number | null>(null);
  // 📊 شرائح الشات — لوحة واحدة مفتوحة في المرة (index = رقم رسالة المساعد).
  const [slidesPanel, setSlidesPanel] = useState<{ index: number; loading: boolean; topic?: string; slides?: ChatSlide[] } | null>(null);
  // 📖 عارض مقاطع المحاضرة المفتوحة — زي فهرس صفحة الدرس: قائمة مقاطع التفريغ
  //    بتوقيتها، والضغط على مقطع بيبعت «اشرح المقطع ده» للشات فورًا.
  const [lecturePanelOpen, setLecturePanelOpen] = useState(false);
  const [lectureSegments, setLectureSegments] = useState<LectureSegment[] | null>(null);
  const [lectureSegLoading, setLectureSegLoading] = useState(false);
  // 🔊 الشرح الصوتي — مقاطع Orpheus بتتشغّل بالترتيب، والزر بيبوّظ الكل.
  const [speakingIdx, setSpeakingIdx] = useState<number | null>(null);
  const audioRefs = useRef<HTMLAudioElement[]>([]);
  const speakTokenRef = useRef(0);
  const browserSpeakingRef = useRef(false);
  // 🔇 رسالة فشل الصوت — بتظهر لما TTS السيرفر وصوت المتصفح الاتنين يفشلوا.
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  // 📚 مكتبتي — ملفات مساحة العمل المرتبطة بالمساعد (نفس مصدر /api/files).
  const [libraryFiles, setLibraryFiles] = useState<Array<{ id: string; original_name?: string | null; file_name?: string | null; file_size?: number | null }>>([]);
  const [libraryOpen, setLibraryOpen] = useState(true);
  const [libraryError, setLibraryError] = useState(false);
  // 🎧 التسجيلات الصوتية المحفوظة — نفس المكتبة، مصدر `lectures`.
  const [libraryRecordings, setLibraryRecordings] = useState<Array<{ id: string; title: string; duration_seconds: number | null }>>([]);
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/files");
        if (!res.ok) { setLibraryError(true); return; }
        const d = await res.json().catch(() => ({}));
        if (Array.isArray(d?.files)) setLibraryFiles(d.files);
      } catch { setLibraryError(true); }
      try {
        const res = await fetch("/api/recordings");
        if (res.ok) {
          const d = await res.json().catch(() => null);
          if (Array.isArray(d?.recordings)) setLibraryRecordings(d.recordings);
        }
      } catch {}
    })();
  }, []);
  // 🎨 أسلوب الشرح المختار — بيحقن كتعليمات تعليمية في السيرفر.
  // 💬 نافذة الرسائل المتحركة (100/5 ساعات) — عدّاد مشترك من السيرفر عبر /api/chat/usage.
  //    نفس العدّاد لكل مداخل الشات (chat / ai / unified-ai) — مفيش عدّاد محلي.
  const [chatUsage, setChatUsage] = useState<{
    rolling: { remaining: number; limit: number; resetAt: string | null; windowHours: number };
    daily: { messages: number; creditsConsumed: number };
    creditsBalance: number;
    storage?: { usedBytes: number; capBytes: number } | null;
    edition?: { id: string; title: string; version: string; brand: string } | null;
  } | null>(null);
  const loadChatUsage = useCallback(async () => {
    try {
      const res = await fetch("/api/chat/usage");
      if (!res.ok) { setChatUsage(null); return; }
      const d = await res.json().catch(() => null);
      if (d?.rolling) setChatUsage(d); else setChatUsage(null);
    } catch { setChatUsage(null); }
  }, []);
  useEffect(() => { void loadChatUsage(); }, [loadChatUsage]);
  // 🎨 أسلوب الشرح المختار — بيحقن كتعليمات تعليمية في السيرفر.
  const [styleModifier, setStyleModifier] = useState<string | null>(null);
  // 🌐 بحث في الإنترنت — زر صريح زي ChatGPT: الطالب يتحكم بدل تخمين الكلام.
  const [webSearchOn, setWebSearchOn] = useState(false);
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  // 💬 رسايل التقدم بتتبني من نية الطلب في `progressStepsForPrompt`—
  //    مش تيمرات مكررة. بتتسجل عند الإرسال وبتتحدث مع استلام الرد.
  const [stageNote, setStageNote] = useState<string | null>(null);
  const [rateLimitInfo, setRateLimitInfo] = useState<{
    error: string;
    message?: string;
    actions?: { label: string; href: string; external?: boolean }[];
    retryAfterHours?: number;
    retryAfter?: number;
    limit?: number;
    used?: number;
    kind?: "credits" | "limit" | "access" | "technical";
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  // 🧰 منطقة الأدوات المطوية — أساليب الشرح والأوامر السريعة.
  const [toolsOpen, setToolsOpen] = useState(false);
  // 🎙️ التسجيل الصوتي — MediaRecorder + Whisper (نفس مسار الفقاعة العائمة):
  //    التسجيل بيتبعت لـ /api/voice/transcribe والنص بيتكتب في الخانة ويتبعت.
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const recorderRef = useRef<{ recorder: MediaRecorder; chunks: Blob[] } | null>(null);
  const mediaSupported = typeof window !== "undefined" && typeof MediaRecorder !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);

  const stopRecording = async () => {
    const media = recorderRef.current;
    if (!media) return;
    recorderRef.current = null;
    try { media.recorder.stop(); } catch { /* ignore */ }
    media.recorder.stream.getTracks().forEach((t) => t.stop());
    media.recorder.ondataavailable = null;
    setRecording(false);
    setTranscribing(true);
    try {
      const blob = new Blob(media.chunks, { type: media.recorder.mimeType || "audio/webm" });
      if (blob.size < 1000) {
        setVoiceNote("التسجيل كان قصير أوي — دوس على المايك وقول سؤالك وبعدها دوس تاني.");
        return;
      }
      const form = new FormData();
      form.append("audio", new File([blob], "speech.webm", { type: blob.type || "audio/webm" }));
      const res = await fetch("/api/voice/transcribe", { method: "POST", body: form });
      const data = await res.json().catch(() => null);
      const text = typeof data?.text === "string" ? data.text.trim() : "";
      if (text) {
        setVoiceNote(null);
        await send(text); // 🗣️ اتكلم ← اتبعت على طول
      } else {
        setVoiceNote("معرفتش أفهم التسجيل — قرّب المايك واتكلم أوضح، أو اكتب سؤالك.");
      }
    } catch {
      setVoiceNote("حصلت مشكلة في إرسال التسجيل — جرب تاني أو اكتب سؤالك.");
    } finally {
      setTranscribing(false);
    }
  };

  const toggleRecording = () => {
    if (recording) {
      void stopRecording();
      return;
    }
    if (!window.isSecureContext) {
      setVoiceNote("المايك بيشتغل بس على اتصال آمن (https) — افتح الموقع بـ https.");
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => {
        setVoiceNote(null);
        const recorder = new MediaRecorder(stream);
        const chunks: Blob[] = [];
        recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
        recorderRef.current = { recorder, chunks };
        recorder.start();
        setRecording(true);
      })
      .catch(() => {
        setVoiceNote("اتصال المايك متمنع — اسمح للمايك من أيقونة القفل 🔒 جنب رابط الموقع وبعدها جرب تاني.");
      });
  };
  // 📡 التوصيل التدريجي — الشرح الطويل بيتولّد على أجزاء متتالية وجزء جزء ورا بعض.
  const [continuing, setContinuing] = useState(false);
  const continueAbortRef = useRef(false);

  // 📎 Phase 0.5c — حالة فهرسة المرفق الخلفية: الرد بيرجع فورًا، والفهرسة
  //    بتخلص خلفيًا — الطالب يشوف الحالة ويعرف امتى يقدر يسأل عن أي صفحة.
  const [fileIndexing, setFileIndexing] = useState<{ name: string } | null>(null);
  const [fileIndexStatus, setFileIndexStatus] = useState<"processing" | "ready" | "partial" | "failed" | null>(null);
  // 🗂️ «من ملفاتي» — ربط ملف سبق فهرسته بمحادثة بدون إعادة رفع.
  const [filesPickerOpen, setFilesPickerOpen] = useState(false);
  const [libraryItems, setLibraryItems] = useState<Array<{ documentId: string; originalName: string; status: string }> | null>(null);
  const [libraryLoading, setLibraryLoading] = useState(false);

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>, kind: "file" | "image") => {
    const f = e.target.files?.[0];
    if (!f) return;
    const url = URL.createObjectURL(f);
    setAttachment({ file: f, previewUrl: url, kind: kind === "image" ? (f.type.startsWith("image/") ? "image" : "pdf") : "text" });
    e.target.value = "";
  };

  const removeAttachment = useCallback(() => {
    if (attachment?.previewUrl) URL.revokeObjectURL(attachment.previewUrl);
    setAttachment(null);
  }, [attachment]);

  // 📎 polling حالة الفهرسة — كل 4 ثوانٍ حتى 40 محاولة (~2.5 دقيقة)،
  //    ويتوقف أول ما الحالة تتغير عن processing (أو المحادثة تغير).
  useEffect(() => {
    if (!fileIndexing || !conversationId) return;
    let cancelled = false;
    let tries = 0;
    const tick = async () => {
      tries++;
      try {
        const res = await fetch(`/api/chat/attachments/status?conversationId=${encodeURIComponent(conversationId)}`);
        if (res.ok) {
          const data = (await res.json()) as { attachments?: Array<{ original_name?: string; status?: string }> };
          const row = data.attachments?.find((a) => a.original_name === fileIndexing.name);
          if (row?.status && row.status !== "processing") {
            if (!cancelled) {
              setFileIndexStatus(row.status as "ready" | "partial" | "failed");
              // النجاح يختفي لوحده بعد قليل — الفشل يبقى ظاهرًا للطالب.
              if (row.status !== "failed") {
                setTimeout(() => { setFileIndexing(null); setFileIndexStatus(null); }, 15000);
              }
            }
            return;
          }
        }
      } catch { /* الشبكة ترجع — نكمل */ }
      if (tries >= 40 || cancelled) {
        if (!cancelled && tries >= 40) setFileIndexStatus("partial");
        return;
      }
      setTimeout(() => { void tick(); }, 4000);
    };
    const t = setTimeout(() => { void tick(); }, 4000);
    return () => { cancelled = true; clearTimeout(t); };
  }, [fileIndexing, conversationId]);

  // 🗂️ فتح مكتبة «من ملفاتي» — متاحة بعد أول رسالة (لازمنا conversationId).
  const openLibrary = useCallback(async () => {
    setFilesPickerOpen(true);
    setLibraryLoading(true);
    try {
      const res = await fetch("/api/chat/attachments/library");
      if (res.ok) {
        const data = (await res.json()) as {
          attachments?: Array<{ documentId: string; originalName: string; status: string }>;
        };
        setLibraryItems(data.attachments ?? []);
      } else {
        setLibraryItems([]);
      }
    } catch {
      setLibraryItems([]);
    } finally {
      setLibraryLoading(false);
    }
  }, []);

  // 🔗 ربط ملف سابق بالمحادثة الحالية — صفر إعادة رفع ولا معالجة.
  const linkFromLibrary = useCallback(async (documentId: string, name: string) => {
    if (!conversationId) return;
    try {
      const res = await fetch("/api/chat/attachments/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId, documentId }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: { message?: string } } | null;
      if (res.ok && data?.ok) {
        setFilesPickerOpen(false);
        // نعرضه بشريط الحالة نفسه — الملف جاهز فورًا (الفهرس موجود).
        setFileIndexing({ name });
        setFileIndexStatus("ready");
      } else {
        setMessages((m) => [...m, {
          role: "assistant",
          content: `📎 ماقدرتش أربط «${name}»: ${data?.error?.message ?? "خطأ غير معروف"}.`,
        }]);
      }
    } catch {
      setMessages((m) => [...m, { role: "assistant", content: "📎 حصل خطأ في الربط — جرّب تاني." }]);
    }
  }, [conversationId]);

  const loadConversations = useCallback(async () => {
    setLoadingConversations(true);
    try {
      const res = await fetch("/api/chat/conversations");
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) setConversations(data.conversations ?? []);
    } catch {}
    finally { setLoadingConversations(false); }
  }, []);

  useEffect(() => { loadConversations(); }, [loadConversations]);

  const newChat = useCallback(() => {
    setMessages([{ role: "assistant", content: buildChatWelcomeGreeting(null, new Date().getHours()) }]);
    setConversationId(null);
    setActiveSource(null);
    setInput("");
    removeAttachment();
  }, [removeAttachment]);

  const openConversation = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/chat/conversations/${id}`);
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        setConversationId(id);
        const msgs = (data.messages ?? []).map((m: any) => ({
          role: m.role,
          content: m.content,
          ...(Array.isArray(m.citations) && m.citations.length > 0 ? { citations: m.citations } : {}),
        }));
        setMessages(msgs.length ? msgs : [{ role: "assistant", content: "لا توجد رسائل." }]);
      }
    } catch {}
  }, []);

  // فتح محادثة قديمة من رابط Workspace: /chat?conversation=<id>
  useEffect(() => {
    if (!initialConversationId) return;
    void openConversation(initialConversationId);
  }, [initialConversationId, openConversation]);

  const renameConversation = useCallback(async (id: string) => {
    if (!renameValue.trim()) { setRenamingId(null); return; }
    await fetch(`/api/chat/conversations/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: renameValue }) });
    setRenamingId(null);
    loadConversations();
  }, [renameValue, loadConversations]);

  const deleteConversation = useCallback(async (id: string) => {
    if (!confirm("حذف هذه المحادثة؟")) return;
    await fetch(`/api/chat/conversations/${id}`, { method: "DELETE" });
    if (conversationId === id) newChat();
    loadConversations();
  }, [conversationId, newChat, loadConversations]);

  const stopSpeech = useCallback(() => {
    audioRefs.current.forEach((a) => a.pause());
    audioRefs.current = [];
    if (typeof window !== "undefined" && window.speechSynthesis) window.speechSynthesis.cancel();
    browserSpeakingRef.current = false;
    setSpeakingIdx(null);
  }, []);

  // 🔊 استماع للشرح — /api/voice/speak بيرجّع إما ملف صوتي (ElevenLabs) أو
  //    JSON {segments} (Groq Orpheus — حد 200 حرف/طلب) وبنشغّل المقاطع بالترتيب.
  const speakAnswer = useCallback(async (index: number, answer: string) => {
    if (speakingIdx === index) { stopSpeech(); return; }
    stopSpeech();
    const token = ++speakTokenRef.current;
    setSpeakingIdx(index);
    setVoiceNotice(null);
    // 🔇 بديل المتصفح — بيشتغل لو TTS السيرفر فشل (ElevenLabs/Groq) بدل الصمت التام.
    const speakBrowser = () => {
      if (speakTokenRef.current !== token) return;
      if (typeof window === "undefined" || !window.speechSynthesis) {
        setVoiceNotice("خدمة الصوت غير متاحة حالياً — جرّب تاني، ولو المشكلة استمرت أبلغ الدعم.");
        setSpeakingIdx(null);
        return;
      }
      const clean = answer.replace(/[#*_>|~]/g, " ").replace(/\s+/g, " ").trim().slice(0, 1200);
      const u = new SpeechSynthesisUtterance(clean);
      u.lang = "ar-EG";
      u.onend = () => { browserSpeakingRef.current = false; if (speakTokenRef.current === token) setSpeakingIdx(null); };
      u.onerror = () => { browserSpeakingRef.current = false; if (speakTokenRef.current === token) setSpeakingIdx(null); };
      browserSpeakingRef.current = true;
      window.speechSynthesis.speak(u);
    };
    let serverTtsError: string | null = null;
    try {
      const res = await fetch("/api/voice/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: answer }),
      });
      if (!res.ok) {
        // 📢 سبب الفشل الحقيقي بيرجع من السيرفر (رصيد/حد استخدام/خدمة) —
        //    نعرضه للطالب بدل الصمت عشان يعرف ليه الصوت اتغيّر.
        try {
          const j = (await res.json()) as { error?: { message?: string } | string };
          serverTtsError = typeof j.error === "string" ? j.error : j.error?.message ?? null;
        } catch { /* بدون تفاصيل */ }
        throw new Error("tts-failed");
      }
      const ct = res.headers.get("content-type") || "";
      const play = async (src: Blob | string) => {
        if (speakTokenRef.current !== token) return;
        const url = typeof src === "string"
          ? src
          : URL.createObjectURL(src);
        const audio = new Audio(url);
        audioRefs.current.push(audio);
        await new Promise<void>((resolve) => {
          audio.onended = () => resolve();
          audio.onerror = () => resolve();
          // ⏹ الإيقاف اليدوي (pause) لازم يفض الحلقة المعلّقة — من غيره الـ await يفضل مستني للأبد.
          audio.onpause = () => resolve();
          void audio.play().catch(() => resolve());
        });
        if (typeof src !== "string") URL.revokeObjectURL(url);
      };
      if (ct.includes("application/json")) {
        const data = (await res.json()) as { segments?: string[] };
        for (const seg of data.segments ?? []) {
          if (speakTokenRef.current !== token) return;
          const bytes = Uint8Array.from(atob(seg), (c) => c.charCodeAt(0));
          await play(new Blob([bytes], { type: "audio/wav" }));
        }
      } else {
        await play(await res.blob());
      }
    } catch {
      // 📢 الشفافية: صوت المتصفح مؤقت ومختلف عن أصوات الشخصيات — الطالب يستحق يعرف ليه.
      setVoiceNotice(
        serverTtsError
          ? `الصوت البشري مش متاح دلوقتي (${serverTtsError}) — شغّلنا صوت مؤقت من المتصفح بداله.`
          : "الصوت البشري مش متاح دلوقتي — شغّلنا صوت مؤقت من المتصفح بداله.",
      );
      speakBrowser();
    } finally {
      // لو صوت المتصفح شغّال، الإيقاف بيتظبط من onend/onerror — من غيرها هينقطع فوراً.
      if (speakTokenRef.current === token && !browserSpeakingRef.current) setSpeakingIdx(null);
    }
    }, [speakingIdx, stopSpeech]);

  // 📊 شرائح من جواب المساعد — نفس خط /dashboard/slides بس جوه الشات.
  const generateSlides = useCallback(async (index: number, answer: string) => {
    if (slidesPanel?.index === index && !slidesPanel.loading) { setSlidesPanel(null); return; }
    setSlidesPanel({ index, loading: true });
    const topic = (
      answer.match(/^#{1,6}\s*(.+)$/m)?.[1] ||
      answer.split("\n").find((l) => l.trim()) ||
      "شرح"
    ).replace(/[*#>_]/g, "").trim().slice(0, 150);
    try {
      const res = await fetch("/api/generate-slides", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic, source: answer.slice(0, 6000) }),
      });
      const data = await res.json().catch(() => ({}));
      const slides = (data?.data?.slides ?? []) as ChatSlide[];
      setSlidesPanel(res.ok && Array.isArray(slides) && slides.length > 0 ? { index, loading: false, topic, slides } : { index, loading: false, slides: [] });
    } catch {
      setSlidesPanel({ index, loading: false, slides: [] });
    }
  }, [slidesPanel]);

  /**
   * 📡 استكمال تلقائي — لما السيرفر يرجّع `hasMore` بنطلب باقي الأجزاء واحد ورا
   *    التاني وكل جزء بيظهر كرسالة مستقلة (جزء جزء ورا بعض). كل طلب صغير وسريع
   *    فمش بيضرب حدود TPM ولا مهلة الدالة — ده حل مشكلة rate limit في الشرح الطويل.
   */
  const runContinuation = async (baseForm: FormData, firstPart: string) => {
    setContinuing(true);
    continueAbortRef.current = false;
    const MAX_PARTS = 4;
    let accumulated = firstPart;
    try {
      for (let part = 2; part <= MAX_PARTS; part++) {
        if (continueAbortRef.current) break;
        setLoading(true);
        const form = new FormData();
        for (const [k, v] of baseForm.entries()) form.append(k, v);
        form.append("continuationPart", String(part));
        form.append("previousTail", accumulated.slice(-1200));
        let data: { ok?: boolean; answer?: string; hasMore?: boolean; creditsUsed?: number } = {};
        try {
          const res = await fetch("/api/unified-ai", { method: "POST", body: form });
          data = await res.json().catch(() => ({}));
        } catch {
          break;
        } finally {
          setLoading(false);
        }
        if (!data?.ok || !data.answer) break;
        accumulated += `\n\n${data.answer}`;
        setMessages((m) => [...m, {
          role: "assistant",
          content: data.answer as string,
          ...(typeof data.creditsUsed === "number" ? { creditsUsed: data.creditsUsed } : {}),
        }]);
        if (!data.hasMore) break;
      }
    } finally {
      setLoading(false);
      setContinuing(false);
      void loadChatUsage();
    }
  };

  /**
   * 📖 فتح/إغلاق عارض مقاطع المحاضرة المفتوحة — الجلب مرة واحدة (lazy) من
   *    /api/lectures/[id]/segments (ملكية عبر RLS). الضغط على مقطع بيبعت
   *    «اشرح المقطع» عبر نفس مسار الإرسال.
   */
  const toggleLecturePanel = async () => {
    if (lecturePanelOpen) {
      setLecturePanelOpen(false);
      return;
    }
    setLecturePanelOpen(true);
    if (lectureSegments || lectureSegLoading) return;
    if (activeSource?.family !== "lecture" || !activeSource.id) return;
    setLectureSegLoading(true);
    try {
      const res = await fetch(`/api/lectures/${activeSource.id}/segments`);
      const data = await res.json().catch(() => null);
      const segs = (data?.segments ?? []) as LectureSegment[];
      setLectureSegments(Array.isArray(segs) ? segs : []);
    } catch {
      setLectureSegments([]);
    } finally {
      setLectureSegLoading(false);
    }
  };

  /** ضغط مقطع في العارض ⇒ أمر شرح مباشر للموديل + إغلاق اللوحة. */
  const askAboutSegment = (seg: LectureSegment) => {
    const at = segTime(seg.start);
    void send(`اشرحلي المقطع رقم ${seg.index + 1} من المحاضرة المفتوحة (بيبدأ من الدقيقة ${at}) بالتفصيل.`);
    setLecturePanelOpen(false);
  };

  /**
   * 📤 P-Big — ملف أكبر من ما الشات يقدر يحلله فورًا ⇒ رفع مباشر لمساحة
   * العمل (تذكرة موقّعة — الملف عمره ما بيلمس الفانكشن فبيتجاوز حد Vercel
   * ~4.5MB) + قصصه وفهرسته بنفس pipeline مساحة العمل. بدل إيرور خام:
   * ماجيك بيستلم الملف ويرد برسالة بسيطة وواضحة.
   */
  const sendLargeFileViaWorkspace = async (file: File): Promise<void> => {
    const name = file.name;
    const failureText =
      `📂 «${name}» حجمه كبير على الفحص الفوري في الشات، والرفع التلقائي لمساحة عملك فشل.\n` +
      `جرّب تاني، أو ارفعه بنفسك من مساحة العمل (صفحة الملفات ← ارفع ملف) وابعتلي اسمه هنا وهشرحهولي صفحة صفحة 👌`;
    try {
      // 1) تذكرة موقّعة — نفس مسار رفع مساحة العمل بالظبط
      const ticketRes = await fetch("/api/files/upload-ticket", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, size: file.size }),
      });
      const ticket = await ticketRes.json().catch(() => null);
      if (!ticketRes.ok || !ticket?.ok) {
        // رسالة السيرفر (حصة تخزين/نوع/حجم) أوضح للطالب من نص عام.
        setMessages((m) => [...m, {
          role: "assistant",
          content: (ticket?.error?.message as string) || failureText,
        }]);
        setAttachment(null);
        return;
      }
      // 2) رفع مباشر للتخزين من جهاز الطالب — يتجاوز حد Vercel
      const put = await fetch(ticket.signedUrl as string, {
        method: "PUT",
        body: file,
        headers: { "content-type": file.type || "application/octet-stream" },
      });
      if (!put.ok) throw new Error("storage put failed");
      // 3) إقرار + استخراج + فهرسة/تقطيع بنفس pipeline مساحة العمل
      const completeRes = await fetch("/api/files/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileId: ticket.fileId }),
      });
      const complete = await completeRes.json().catch(() => null);
      if (!completeRes.ok || !complete?.ok) throw new Error("complete failed");
      const material = complete?.material as { id: string; title?: string } | undefined;
      const unread = ((complete?.document?.unread_pages ?? []) as number[]) ?? [];
      if (material?.id) {
        setActiveSource({ id: material.id, family: "material" });
        setSourceTitle(material.title || name);
      }
      setAttachment(null);
      setMessages((m) => [...m, {
        role: "assistant",
        content:
          `📂 استلمت «${name}» ✅ حجمه كبير على الفحص الفوري في الشات، فحفظته في مساحة عملك وقصصته هناك عشان أفهمه صفحة صفحة ✂️\n` +
          (unread.length > 0 ? `ملحوظة: ${unread.length} صفحة مصوّرة مش متفهرسة — الباقي كله متاح.\n` : "") +
          `اسألني عنه براحتك: «اشرحلي ${name}» أو «ملخص الملف» أو أي جزء منه 👌`,
        sourceTitle: material?.title || name,
      }]);
      setFileIndexing({ name });
      setFileIndexStatus(unread.length > 0 ? "partial" : "ready");
    } catch {
      setMessages((m) => [...m, { role: "assistant", content: failureText }]);
      setAttachment(null);
    }
  };

  const send = async (overrideText?: string) => {
    const text = (typeof overrideText === "string" ? overrideText : input).trim();
    if (!text && !attachment) return;
    // ⚡ أوامر محلية (سبورة/نوتة) — بتتنفذ عند المستضيف ومتتبعتش للـ AI.
    if (beforeSend && beforeSend(text)) return;

    // 🎫 P-Ticket — ref ملف اترفع للتخزين بالتذكرة الموقّعة (بدون بايتات في
    //    جسم الطلب). بيتحط في FormData بدل الملف الخام والسيرفر بيقراه.
    let fileRef: { path: string; name: string; type: string; size: number } | null = null;

    // 📎 P-Big — فحص الحجم قبل الإرسال: بدل إيرور خام، الملف الكبير يتحوّل
    //    تلقائيًا لرفع مباشر لمساحة العمل (تذكرة موقّعة) وقصص هناك، والصورة
    //    الكبيرة تتضغط أولًا بنفس منطق مساحة العمل.
    let effAttachment = attachment;
    if (effAttachment) {
      const f = effAttachment.file;
      const isImg = f.type.startsWith("image/");
      // 🖼️ سقف الرؤية اترفع لـ5MB — نضغط فقط فوق كده (كان 2MB بيفقد جودة بلا داعي).
      if (isImg && f.size > 5 * 1024 * 1024) {
        try {
          const { prepareFileForUpload } = await import("@/lib/image-compress");
          const prepared = await prepareFileForUpload(f);
          if (prepared.error) {
            setMessages((m) => [...m, { role: "assistant", content: prepared.error as string }]);
            setAttachment(null);
            return;
          }
          if (prepared.file.size <= 5 * 1024 * 1024) {
            effAttachment = { ...effAttachment, file: prepared.file };
            setAttachment(effAttachment);
          }
        } catch { /* فشل الضغط ⇒ السيرفر هيرد بالرسالة المناسبة */ }
      }
      const effFile = effAttachment.file;
      const effIsImg = effFile.type.startsWith("image/");
      // حد جسم الطلب على Vercel ~4.5MB — فوق كده الشات مش هيوصل أصلًا
      // فنحوّل لمساحة العمل مباشرة (PDF لغاية 100MB هناك).
      const CHAT_FILE_BODY_LIMIT = 4_400_000;
      const CHAT_IMAGE_VISION_LIMIT = 5 * 1024 * 1024;
      const effLimit = effIsImg ? CHAT_IMAGE_VISION_LIMIT : CHAT_FILE_BODY_LIMIT;
      if (effFile.size > effLimit) {
        setLoading(true);
        try {
          await sendLargeFileViaWorkspace(effFile);
        } finally {
          setLoading(false);
        }
        return;
      }
      // 🎫 فوق ~900KB: رفع بالتذكرة الموقّعة — الملف عمره ما بيلمس جسم
      //    الطلب والسيرفر بيقراه من التخزين. فشلها ⇒ مسار البايتات عادي.
      const CHAT_TICKET_THRESHOLD = 900_000;
      if (effFile.size > CHAT_TICKET_THRESHOLD) {
        try {
          const ticketRes = await fetch("/api/chat/upload-ticket", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ filename: effFile.name, size: effFile.size }),
          });
          const ticket = await ticketRes.json().catch(() => null);
          if (ticketRes.ok && ticket?.ok && typeof ticket.path === "string" && typeof ticket.signedUrl === "string") {
            const put = await fetch(ticket.signedUrl as string, {
              method: "PUT",
              body: effFile,
              headers: { "content-type": effFile.type || "application/octet-stream" },
            });
            if (put.ok) {
              fileRef = { path: ticket.path as string, name: effFile.name, type: effFile.type, size: effFile.size };
            }
          }
        } catch { /* التذكرة فشلت ⇒ مسار البايتات المباشر تحت */ }
      }
    }

    const progressSteps = progressStepsForPrompt(text, Boolean(effAttachment));
    setStageNote(progressSteps[0] ?? null);

    const userMsg: ChatMsg = { role: "user", content: text || "📎 مرفق", attachmentName: effAttachment?.file.name };
    setMessages((m) => [...m, userMsg]);
    setInput("");
    setLoading(true);

    try {
      // Build FormData for /api/unified-ai (supports prompt + file/photo)
      const formData = new FormData();
      formData.append("prompt", text);
      if (effAttachment) {
        if (fileRef) {
          // 🎫 الملف اترفع للتخزين بالتذكرة — بيبعت المرجع بس (بدون بايتات).
          formData.append("fileRef", JSON.stringify(fileRef));
        } else if (effAttachment.kind === "image") {
          formData.append("imageInput", effAttachment.file, effAttachment.file.name);
        } else {
          formData.append("file", effAttachment.file, effAttachment.file.name);
        }
      }
      // Pass context language + lesson context (                )
      let ctx: Record<string, unknown> = {};
      if (initialContext && typeof initialContext === "object") {
        Object.assign(ctx, initialContext);
      }
      // 🔍 إثراء السياق من رسالة الطالب (مثال: «اشرح slide 12» ⇒ سياق الوحدة).
      if (augmentContext) {
        ctx = augmentContext(text, ctx) ?? ctx;
      }
      if (!ctx.language) ctx.language = locale || "ar";
      //                +              (         /api/chat              )
      if (conversationId) ctx.conversationId = conversationId;
      if (studyMode && studyMode !== "explain") ctx.mode = studyMode;
      if (styleModifier) ctx.style = styleModifier;
      if (webSearchOn) ctx.web = true;
      // 🤖 شخصية Magic Agent موحّدة — مفيش اختيار شخصيات بعد الدمج.
      //                                             API    hidden system prompt
      if (lesson && (lesson.title || lesson.content || lesson.description)) {
        ctx.lesson = {
          title: lesson.title || "",
          subject: lesson.subject || "",
          content: lesson.content || lesson.description || "",
          description: lesson.description || "",
        };
      }
      // 🧭 المصدر النشط كإشارة — السيرفر بيعيد التحقق من الملكية في كل طلب.
      if (activeSource?.id && activeSource.family) {
        ctx.activeSourceId = activeSource.id;
        ctx.activeSourceFamily = activeSource.family;
      }
      // 📚 المصدر المفتوح مباشرة (من ?lectureId= / ?fileId=) — بایس مطابقة
      //    العناوين على السيرفر: المحاضرة/الملف ده هو السياق لأي أمر.
      if (activeSource?.id && activeSource.family === "lecture") formData.append("lectureId", activeSource.id);
      if (activeSource?.id && activeSource.family === "material") formData.append("materialId", activeSource.id);
      formData.append("context", JSON.stringify(ctx));
      formData.append("language", (ctx.language as string) || "ar");
      // 📓 نوتات الطالب من مفكرته المحلية — مقتطفات مطابقة لموضوع الرسالة
      //    (بيانات من جهازه، السيرفر بيعاملها كمصدر غير موثوق). الفشل صامت.
      try {
        const { getNotesContextForPrompt } = await import("@/lib/notes/chat-notes-bridge");
        const notesContext = await getNotesContextForPrompt(text);
        if (notesContext) formData.append("notesContext", notesContext);
      } catch { /* بدون نوتات — الشات عادي */ }

      // ⚡ البث الحقيقي — بدون مرفقات فقط (مسار السيرفر stream للشات النصي).
      const wantsStreamHere = !effAttachment;
      if (wantsStreamHere) formData.append("stream", "1");

      type SuccessPayload = {
        ok?: boolean;
        error?: string;
        answer?: string;
        hasMore?: boolean;
        creditsUsed?: number;
        conversationId?: string;
        artifacts?: AgentArtifact[];
        actions?: { label: string; href: string; external?: boolean }[];
        sourceTitle?: string;
        citations?: { family: "lecture" | "material"; sourceId: string; title: string; sentence: string; excerpt: string }[];
        sourceId?: string;
        sourceFamily?: "lecture" | "material";
        metadata?: { balance?: number; persona?: string };
      };

      // معالجة النجاح — مشتركة بين مساري الـ NDJSON والـ JSON العادي.
      const applySuccess = async (data: SuccessPayload) => {
        setStageNote(null);
        // 🧭 تحديث المصدر النشط من رد السيرفر الموثوق (إشارة للرسالة الجاية فقط).
        if (typeof data?.sourceId === "string" && data.sourceId && (data.sourceFamily === "lecture" || data.sourceFamily === "material")) {
          // مصدر جديد من السيرفر ⇒ فهرس المقاطع القديم يتصفّر (المصدر ممكن يكون محاضرة تانية).
          if (activeSource?.id !== data.sourceId) {
            setLectureSegments(null);
            setLecturePanelOpen(false);
          }
          setActiveSource({ id: data.sourceId, family: data.sourceFamily });
          if (typeof data?.sourceTitle === "string" && data.sourceTitle) setSourceTitle(data.sourceTitle);
        }
        if (typeof data?.conversationId === "string" && data.conversationId) {
          setConversationId(data.conversationId);
          loadConversations();
        }
        const assistantText = data?.answer || "Unified AI.";
        // تحديث رصيد الكريدت من السيرفر (بعد التسوية) — وبثّ الحدث للعروض الأخرى
        if (typeof data?.metadata?.balance === "number") {
          setCreditBalance(data.metadata.balance);
          notifyCreditsChanged(data.metadata.balance);
        }
        // ⚡ إجراءات من السيرفر (مثال: طلب امتحان مكتمل ⇒ رابط المولّد).
        const replyActions = Array.isArray(data?.actions)
          ? (data.actions as { label: string; href: string; external?: boolean }[])
          : undefined;
        // 🛠️ نتائج أدوات Magic Agent من السيرفر.
        const replyArtifacts = Array.isArray(data?.artifacts)
          ? (data.artifacts as AgentArtifact[])
          : undefined;
        setMessages((m) => [
          ...m,
          {
            role: "assistant",
            content: assistantText,
            ...(typeof data?.creditsUsed === "number" ? { creditsUsed: data.creditsUsed } : {}),
            ...(isMagicPersonaId(data?.metadata?.persona) ? { persona: data.metadata.persona } : {}),
            ...(typeof data?.sourceTitle === "string" && data.sourceTitle ? { sourceTitle: data.sourceTitle } : {}),
            ...(Array.isArray(data?.citations) && data.citations.length > 0 ? { citations: data.citations } : {}),
            ...(replyActions ? { actions: replyActions } : {}),
            ...(replyArtifacts ? { artifacts: replyArtifacts } : {}),
          },
        ]);
        removeAttachment();
        void loadChatUsage();
        // 📎 0.5c — ملف (غير صورة) ⇒ تتبع فهرسته الخلفية للطالب.
        if (attachment && attachment.kind !== "image") {
          setFileIndexing({ name: attachment.file.name });
          setFileIndexStatus("processing");
        }
        // 📡 لو الجزء الأول لوّم بـ [[متابعة]] — نطلب الباقي تلقائيًا جزء جزء.
        if (data?.hasMore && typeof data.answer === "string" && data.answer) {
          await runContinuation(formData, data.answer);
        }
      };

      const res = await fetch("/api/unified-ai", {
        method: "POST",
        body: formData,  // Use FormData instead of JSON
      });
      setStageNote(progressSteps[1] ?? progressSteps[0] ?? null);

      // ⚡ NDJSON streaming — السيرفر رجّع بث بدل JSON (delta/reset/done).
      const resContentType = res.headers.get("content-type") || "";
      if (wantsStreamHere && resContentType.includes("ndjson")) {
        setLoading(false);
        const reader = res.body?.getReader();
        let doneData: SuccessPayload | null = null;
        if (reader) {
          const decoder = new TextDecoder();
          let buf = "";
          for (;;) {
            const { value, done: rdDone } = await reader.read();
            if (rdDone) break;
            buf += decoder.decode(value, { stream: true });
            const lines = buf.split("\n");
            buf = lines.pop() ?? "";
            for (const line of lines) {
              if (!line.trim()) continue;
              let ev: (SuccessPayload & { type?: string; text?: string }) | null = null;
              try { ev = JSON.parse(line); } catch { continue; }
              if (ev?.type === "delta" && typeof ev.text === "string" && ev.text) {
                setStreamText((prev) => (prev ?? "") + ev.text);
              } else if (ev?.type === "reset") {
                setStreamText("");
              } else if (ev?.type === "done") {
                doneData = ev;
              }
            }
          }
        }
        setStreamText(null);
        if (!doneData || !doneData.ok) {
          refreshWeeklyQuotaBar();
          setMessages((m) => [...m, {
            role: "assistant",
            content: (doneData?.error as string) || "حدث خطأ غير متوقع. جرّب تاني.",
          }]);
          return;
        }
        await applySuccess(doneData);
        refreshWeeklyQuotaBar();
        return;
      }

      const data = await res.json().catch(() => ({}));
      setLoading(false);
      setStageNote(null);

      if (!res.ok || !data?.ok) {
        const code =
          (data?.code as string | undefined) ||
          (data?.error?.code as string | undefined) ||
          "";
        //                                       m?ltiples                :
         // reasonAr (   /api/chat)  message (             error.message  error
         const rawError =
          (data?.message as string | undefined) ||
          (typeof data?.error === "string" ? data.error : data?.error?.message) ||
          (res.status === 429
            ? "وصلت الحد الأقصى للطلبات المتاحة حالياً. جرّب تاني بعد شوية أو طوّر باقتك."
            : "حدث خطأ غير متوقع. جرّب تاني.");
        const supportHref = supportWhatsappHref(code || String(res.status), rawError);
        const supportAction = { label: "التواصل مع الدعم عبر واتساب", href: supportHref, external: true };

        // ??      AI Credits     (402)              ??
        if (res.status === 402 || code === "INSUFFICIENT_CREDITS") {
          const info = {
            error: isAr ? "رصيدك من الكريدت غير كافٍ" : "Insufficient AI Credits.",
            message: isAr
              ? "رصيدك الحالي لا يكفي لتنفيذ هذا الطلب. يمكنك زيارة المتجر لشراء كريدت إضافي"
              : "You do not have enough credits for this request. Please visit the store to purchase more credits.",
            actions: [
              { label: isAr ? "شراء كريدت" : "Buy Credits", href: "/store" },
              supportAction,
            ],
            kind: "credits" as const,
          };
          setRateLimitInfo(info);
          setMessages((m) => [...m, { role: "assistant", content: `${info.error}\n\n${info.message}` }]);
          return;
        }

        // 403 — صلاحية الموديل
        if (res.status === 403 || code === "MODEL_ACCESS_REQUIRED") {
          const info = {
            error: isAr ? "النموذج ده غير متاح على باقتك الحالية." : (rawError || "Model access required."),
            message: isAr
              ? "محتاج ترقية باقتك للوصول للموديل ده، أو اختار نموذج متاح مجاناً."
              : "Upgrade your plan to access this model, or pick a free model.",
            actions: [
              { label: isAr ? "ترقية الباقة" : "Upgrade Plan", href: "/pricing" },
              supportAction,
            ],
            kind: "access" as const,
          };
          setRateLimitInfo(info);
          return;
        }

        // 📊 كوتا أسبوعية مستنفدة (QUOTA_EXCEEDED) — قبل الـ 429 العام:
        //    رسالة واضحة بموعد التجديد + تحديث فوري لشريط الكوتا، مش «عطل فني».
        if (code === "QUOTA_EXCEEDED") {
          refreshWeeklyQuotaBar();
          const qReset = (data?.quotaInfo as { resetAt?: string | null } | undefined)?.resetAt;
          const resetText = qReset
            ? ` الكوتا بتتجدد ${new Date(qReset).toLocaleDateString("ar-EG", { weekday: "long", day: "numeric", month: "long" })}.`
            : "";
          const info = {
            error: isAr ? "الكوتا الأسبوعية المجانية خلصت للموديل ده" : "Weekly free quota exhausted.",
            message: (isAr
              ? `استهلكت حدّك الأسبوعي المجاني.${resetText} جرّب موديل مجاني تاني من اختيار النموذج، أو اشحن كريدت وكمّل دلوقتي.`
              : `You reached your weekly free quota.${resetText} Try another free model or buy credits.`),
            actions: [
              { label: isAr ? "شراء كريدت" : "Buy Credits", href: "/store" },
              supportAction,
            ],
            kind: "limit" as const,
          };
          setRateLimitInfo(info);
          setMessages((m) => [...m, { role: "assistant", content: `${info.error}\n\n${info.message}` }]);
          return;
        }

        // 429 — تجاوز حد الاستخدام المؤقت
        if (res.status === 429 || code === "RATE_LIMIT_EXCEEDED" || code === "GUEST_RATE_LIMIT") {
          const info = {
            error: isAr ? "وصلت للحد المؤقت للرسائل." : (rawError || "Rate limit reached."),
            message:
              data?.message ||
              (isAr
                ? "خد نفسك وقفة قصيرة وجرّب تاني — أو قسّم طلبك لأجزاء أصغر."
                : "Take a short break and try again, or split your request into smaller parts."),
            actions: (data?.actions as { label: string; href: string }[]) || [
              { label: isAr ? "ترقية الباقة" : "Upgrade Plan", href: "/pricing" },
              { label: isAr ? "شراء كريدت" : "Buy Credits", href: "/store" },
              supportAction,
            ],
            retryAfterHours: data?.retryAfterHours as number | undefined,
            retryAfter: data?.retryAfter as number | undefined,
            limit: data?.limit as number | undefined,
            used: data?.used as number | undefined,
            kind: "limit" as const,
          };
          setRateLimitInfo(info);
          return;
        }

        // 📦 الرسالة/الملف أطول من حدود الموديل (413) — رسالة واضحة مش «عطل فني»
        if (res.status === 413 || code === "PAYLOAD_TOO_LARGE") {
          const info = {
            error: rawError || "الرسالة أو الملف المرفق أطول من الحد المسموح للموديل.",
            message: "جرّب تقصّر رسالتك أو تقسّم الملف لأجزاء أصغر — وابعت الجزء اللي محتاجه بالظبط.",
            actions: [supportAction],
            kind: "limit" as const,
          };
          setRateLimitInfo(info);
          return;
        }

        // 5xx / technical error — pure local classification (0 credits consumed)
        const incidentId = (data?.incidentId as string | undefined) || "";
        const errorDef = classifyError({ status: res.status, rawCode: code, message: rawError });
        const supportPhone = getSupportPhone();
        const waMessage =
          buildSupportErrorMessage({
            def: errorDef,
            page: typeof window !== "undefined" ? window.location.pathname : undefined,
          }) + (incidentId ? `\nمعرّف البلاغ: ${incidentId}` : "");
        const technicalInfo = {
          error: errorDef.titleAr,
          message: `${errorDef.userMessageAr}\nكود العطل: ${errorDef.code}${incidentId ? ` | معرّف البلاغ: ${incidentId}` : ""}`,
          actions: [
            ...(supportPhone
              ? [{ label: "الإبلاغ عبر واتساب", href: buildWhatsAppUrl(supportPhone, waMessage), external: true }]
              : []),
            supportAction,
          ],
          kind: "technical" as const,
        };
        setRateLimitInfo(technicalInfo);
        return;
      }

      //                                         
      await applySuccess(data);
      refreshWeeklyQuotaBar();
    } catch {
      setLoading(false);
      setStageNote(null);
      const supportPhone = getSupportPhone();
      const waMessage = buildWhatsAppReport({
        errorCode: "NETWORK_ERROR",
        timestamp: new Date().toISOString(),
      });
      setRateLimitInfo({
        error: isAr ? "مشكلة في الاتصال" : "Network Error.",
        message: isAr ? "مش قادر أوصل للسيرفر. اتأكد من اتصالك بالإنترنت وجرّب تاني." : "Unable to connect to the server.",
        actions: supportPhone
          ? [{ label: isAr ? "التواصل مع الدعم عبر واتساب" : "Contact Support", href: buildWhatsAppUrl(supportPhone, waMessage), external: true }]
          : [],
        kind: "technical",
      });
      // Restore draft for retry; keep attachment intact.
      setInput(text);

    }
  };

  // 📌 برومبت خارجي (Lesson Studio: «اسأل عن ده» / الصوت) — بيتابع الـ nonce
  //    وبيبعت مرة واحدة لكل طلب — نفس مسار الإرسال بالظبط.
  const lastExternalNonceRef = useRef(0);
  useEffect(() => {
    if (!externalPrompt || externalPrompt.nonce === lastExternalNonceRef.current) return;
    lastExternalNonceRef.current = externalPrompt.nonce;
    void send(externalPrompt.text);
    onExternalPromptConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- الإرسال مرة واحدة لكل nonce فقط.
  }, [externalPrompt?.nonce]);

  const { request: requestTts, confirmElement: ttsConfirmElement } = useTtsConfirm();
  return (
    /* ⚠️ الارتفاع = الشاشة **ناقص** الشريط العلوي (`--nav-h`).
       السبب: الشريط `sticky` — يعني **بياخد مكان من الـ flow** (مش
       `fixed` اللي بيقعد فوق المحتوى). فلو الشات كان `h-screen` (100vh)
       والـ nav فوقه بـ 56px، الصفحة بتعمل scrollbar (56px زيادة) **و**
       الشات جوه بيعمل scrollbar تاني → scrollbar مزدوج، وآخر 56px من
       الشات (شريط الكتابة) بتتحت الـ fold.

       `100dvh` مش `100vh`: على الموبايل `vh` بيحسب مع شريط المتصفح،
       فالمحتوى بيختفي تحته. `dvh` بيتحسب مع الشريط وهو ظاهر.

       ⚠️ `--nav-h` (3.5rem) = ارتفاع الشريط العلوي — معرّف في
       `app/globals.css`. الصفحتان اللي فيها الشات (`/chat` و
       `/lesson/[dayId]`) الاتنين عندهم الشريط فوقهم. */
    <div className={compact ? "flex h-full min-h-0" : "flex h-[calc(100dvh_-_var(--nav-h))] max-h-[calc(100dvh_-_var(--nav-h))]"}>
      {ttsConfirmElement}
      {/* ⚠️ الـ aside على الموبايل `fixed` — لازم يبدأ **تحت** الشريط
          العلوي (`--nav-h`) وإلا غطّاه. وعلى الديسكتوب `md:static` فيصير
          جوّه الـ flex عادي. */}
      {/* 🗂️ سجل المحادثات — على الشمال بنمط ChatGPT (dir rtl ⇒ left = البداية
          البصرية المقصودة). على الموبايل overlay بينزلق من الشمال. */}
      <aside className={`${compact ? "hidden" : sidebarOpen ? "block translate-x-0" : "hidden -translate-x-full"} fixed md:sticky md:top-0 z-40 left-0 top-[var(--nav-h)] h-[calc(100%-var(--nav-h))] md:h-full w-72 bg-[var(--card)] border-r border-[var(--border)] p-3 transition-transform flex flex-col shrink-0`}>
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-bold text-sm">المحادثات المحفوظة</h2>
          <button onClick={() => setSidebarOpen(false)} className="md:hidden p-1" aria-label="إغلاق"><X size={14} /></button>
        </div>
        <button onClick={newChat} className="w-full mb-3 px-3 py-2 rounded-xl bg-[var(--accent)] text-[var(--on-marker)] text-sm font-bold">+ محادثة جديدة</button>
        {/* 📚 مكتبتي — ربط مساحة العمل بالمساعد: ملفات الطالب الجاهزة للسؤال */}
        <div className="mb-3 border border-[var(--border)] rounded-xl p-2">
          <button onClick={() => setLibraryOpen((v) => !v)} className="w-full flex items-center justify-between text-xs font-bold text-ink">
            <span className="flex items-center gap-1.5"><FileText size={13} /> 📚 مكتبتي — ملفات مساحة العمل</span>
            <span className="text-[10px] text-ink-soft">{libraryOpen ? "▲" : "▼"}</span>
          </button>
          {libraryOpen && (
            <div className="mt-2 max-h-44 overflow-y-auto space-y-0.5">
              {libraryFiles.length === 0 && (
                <p className="text-[11px] text-ink-soft leading-relaxed px-1 py-1">
                  {libraryError
                    ? "سجّل دخولك عشان تشوف ملفاتك هنا."
                    : "مفيش ملفات لسه — ارفع ملفاتك في مساحة العمل وهتظهر هنا، والمساعد هيجاوبك منها."}
                </p>
              )}
              {libraryFiles.map((f) => {
                const name = f.original_name || f.file_name || "ملف";
                return (
                  <button
                    key={f.id}
                    onClick={() => { setInput(`اشرح لي الملف «${name}» اللي رفعته في مساحة العمل`); setSidebarOpen(false); }}
                    className="w-full text-right rounded-lg px-2 py-1.5 text-xs hover:bg-[var(--panel-tint)] transition flex items-center gap-1.5"
                    title={`اسأل عن: ${name}`}
                  >
                    <FileText size={12} className="shrink-0 text-ink-soft" />
                    <span className="truncate flex-1">{name}</span>
                    {typeof f.file_size === "number" && <span className="text-[9px] text-ink-soft shrink-0">{Math.max(1, Math.round(f.file_size / 1024))} KB</span>}
                  </button>
                );
              })}
              {libraryRecordings.map((rec) => (
                <button
                  key={rec.id}
                  onClick={() => { setInput(`اشرح لي المحاضرة الصوتية «${rec.title}» — وقفز على أهم اللحظات فيها`); setSidebarOpen(false); }}
                  className="w-full text-right rounded-lg px-2 py-1.5 text-xs hover:bg-[var(--panel-tint)] transition flex items-center gap-1.5"
                  title={`اسأل عن: ${rec.title}`}
                >
                  <span className="shrink-0" aria-hidden>🎧</span>
                  <span className="truncate flex-1">{rec.title}</span>
                  {typeof rec.duration_seconds === "number" && (
                    <span className="text-[9px] text-ink-soft shrink-0 ltr-num">{Math.max(1, Math.round(rec.duration_seconds / 60))} د</span>
                  )}
                </button>
              ))}
              <Link href="/dashboard/workspace" className="block text-[11px] text-[var(--accent)] hover:underline px-2 pt-1">＋ ارفع ملف جديد في مساحة العمل →</Link>
            </div>
          )}
        </div>
        <div className="overflow-y-auto flex-1 min-h-0 space-y-1">
          {loadingConversations && <p className="text-xs text-ink-soft">جارٍ التحميل...</p>}
          {conversations.map((c) => (
            <div key={c.id} className={`group rounded-xl px-2 py-2 text-sm cursor-pointer ${conversationId === c.id ? "bg-[var(--accent)]/10" : "hover:bg-[var(--panel-tint)]"}`}>
              {renamingId === c.id ? (
                <input value={renameValue} onChange={(e) => setRenameValue(e.target.value)} onBlur={() => renameConversation(c.id)} onKeyDown={(e) => e.key === "Enter" && renameConversation(c.id)} className="w-full text-xs border rounded px-1" autoFocus />
              ) : (
                <div onClick={() => openConversation(c.id)} className="flex items-center justify-between gap-1">
                  <span className="truncate flex-1">{c.title}</span>
                  <span className="opacity-0 group-hover:opacity-100 flex gap-1">
                    <button onClick={(e) => { e.stopPropagation(); setRenamingId(c.id); setRenameValue(c.title); }} className="text-[10px]" aria-label="إعادة تسمية"><Pencil size={12} /></button>
                    <button onClick={(e) => { e.stopPropagation(); deleteConversation(c.id); }} className="text-[10px]" aria-label="حذف"><Trash2 size={12} /></button>
                  </span>
                </div>
              )}
              <p className="text-[10px] text-ink-soft mt-0.5">{new Date(c.updated_at).toLocaleString("ar")}</p>
            </div>
          ))}
          {!loadingConversations && conversations.length === 0 && <p className="text-xs text-ink-soft leading-relaxed">ابدأ أول محادثة — هتتخزن هنا تلقائياً وتقدر ترجع لها في أي وقت.</p>}
        </div>
      </aside>
      {/* ⚠️ عمود المحتوى: ثلاثة صفوف في CSS grid —
          (1) `auto`            = header الشات الثابت
          (2) `minmax(0,1fr)` = منطقة الرسائل (اللي بتسكرول)
          (3) `auto`            = شريط الكتابة (مثبّت، بيتحسب على مقاسه)

          الـ `minmax(0,…)` ضرورية: من غيرها الـ row بيكبر على محتوى
          الرسائل والـ composer بينزل تحت الـ fold.

          الـ composer **مش** جوه الـ scroller: لو كان جواها كان لازم
          تعمل scroll لحد ما توصله، فكان بيختفي تحت الـ fold. */}
      <div className="grid min-h-0 flex-1 grid-rows-[auto_auto_minmax(0,1fr)_auto]">
        <ChatHeader
          mode={studyMode}
          onModeChange={setStudyMode}
          onNewChat={newChat}
          onOpenDashboard={() => router.push("/dashboard")}
          onToggleSidebar={compact ? undefined : () => setSidebarOpen((v) => !v)}
          sidebarOpen={sidebarOpen}
          usage={chatUsage?.rolling ?? null}
          credits={creditBalance ?? chatUsage?.creditsBalance ?? null}
          edition={chatUsage?.edition?.brand ?? "Magic"}
          editionLocked={chatUsage?.edition?.id === "v1"}
        />
        {/* 📊 شريط الكوتا الأسبوعية — ثابت تحت الهيدر، يتحدث بعد كل رد */}
        <div className={`mx-auto w-full px-4 pt-3 ${compact ? "max-w-none px-3" : "max-w-3xl md:max-w-4xl xl:max-w-5xl"}`}>
          <WeeklyQuotaBar compact={compact} />
        </div>
        {/* منطقة الرسائل — هي اللي بتسكرول */}
        <div className="min-h-0 overflow-y-auto">
        <div className={`mx-auto px-4 py-5 ${compact ? "max-w-none px-3 py-3" : "max-w-3xl md:max-w-4xl xl:max-w-5xl"}`} dir="rtl">
      {/* 📌 دليل الاستخدام — أول حاجة في العمود، قبل المحادثة نفسها.
          هنا بالذات محتاجه: أربع أوضاع (`Explain` / `Quiz` / `Summarize` /
          `Review`) مكتوبة بالإنجليزي ومن غير شرح، فالمستخدم الجديد
          مش هيعرف يختار. */}
      <FeatureGuide {...guides.chat} storageKey="guide:chat" />

      {/* Chat messages */}
      <div className="space-y-3 mb-4 min-h-[240px]">
        {messages.map((msg, i) => {
        const planDraft = msg.role === "assistant" ? extractPlanDraft(msg.content) : null;
        const weeklyPlanDraft = msg.role === "assistant" ? extractWeeklyPlanDraft(msg.content) : null;
        // 🛠️ تنظيف دفاعي: كتل magic-action المحفوظة في التاريخ ما تتنعرضش كنص.
        const agentCleaned = msg.role === "assistant" ? extractAgentActions(msg.content).cleanedMessage : msg.content;
        const withoutExamPlanFence = planDraft ? stripPlanFence(agentCleaned) : agentCleaned;
        const displayContent = weeklyPlanDraft ? stripWeeklyPlanFence(withoutExamPlanFence) : withoutExamPlanFence;
        return (
          <div key={i} className={`flex ${msg.role === "user" ? "justify-start" : "justify-end"}`}>
            <div className={`rounded-2xl px-4 py-3 text-sm leading-relaxed ${msg.role === "user" ? "max-w-[85%] border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)]" : "max-w-[96%] border border-[var(--border)] bg-[var(--surface-1)] text-[var(--text)] shadow-sm"}`}>
              {msg.role === "user" ? (
                <div className="prose prose-sm max-w-none text-sm leading-relaxed text-[var(--text)]"><ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown></div>
              ) : (
                <>
                  <MessageContent content={displayContent}>
                  {/* 📄 شيبس «شريحة N» — مراجع المساعد قابلة للضغط: بتفتح الشريحة في المستكشف. */}
                  {onOpenSlide && (() => {
                    const slideNums = collectSlideNumbers(displayContent).slice(0, 6);
                    if (slideNums.length === 0) return null;
                    return (
                      <div className="flex flex-wrap gap-1.5 mt-2 pt-2 border-t border-[var(--rule)]">
                        {slideNums.map((n) => (
                          <button
                            key={n}
                            type="button"
                            onClick={() => onOpenSlide(n)}
                            className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-full bg-[var(--tag-bg)] text-ink hover:opacity-80 transition ltr-num"
                            aria-label={`فتح الشريحة ${n} في مستكشف المحاضرة`}
                          >
                            📄 شريحة {n}
                          </button>
                        ))}
                      </div>
                    );
                  })()}
                  {planDraft && <PlanApproveCard draft={planDraft.draft} />}
                  {weeklyPlanDraft && <WeeklyPlanApproveCard draft={weeklyPlanDraft.draft} />}
                  {/* 📎 Citations (المرحلة 2) — إجابة موثّقة: كل جملة بدليلها من مصادرك */}
                  {msg.citations && msg.citations.length > 0 && (
                    <CitationsBlock
                      citations={msg.citations}
                      onOpenSource={(c) => router.push(`/workspace/lesson/${c.sourceId}`)}
                    />
                  )}
                  {msg.artifacts && msg.artifacts.length > 0 && <AgentArtifacts artifacts={msg.artifacts} />}
                  </MessageContent>
                </>
              )}
              {msg.attachmentName && (
                <span className="inline-block mt-2 text-[10px] opacity-80 bg-[var(--tag-bg)] rounded px-2 py-0.5">📎 {msg.attachmentName}</span>
              )}
              {(msg.sourceTitle || (typeof msg.creditsUsed === "number" && msg.creditsUsed > 0) || (msg.persona && msg.persona !== "magic")) && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] text-ink-soft">
                  {msg.persona && msg.persona !== "magic" && isMagicPersonaId(msg.persona) && (
                    <span className="rounded-full bg-[var(--panel-tint)] px-2 py-0.5">
                      🤖 Magic Agent
                    </span>
                  )}
                  {msg.sourceTitle && (
                    <span className="rounded-full bg-[var(--panel-tint)] px-2 py-0.5">📖 المصدر: {msg.sourceTitle}</span>
                  )}
                  {typeof msg.creditsUsed === "number" && msg.creditsUsed > 0 && (
                    <span className="rounded-full bg-[var(--panel-tint)] px-2 py-0.5">⚡ {msg.creditsUsed} credit</span>
                  )}
                </div>
              )}
              {/* 🔄 تقييم آخر رد — بيغذي حلقة تحسين البرومبت */}
              {msg.role === "assistant" && i === lastAssistantIdx && !loading && (
                <div className="mt-2 flex items-center gap-1.5 border-t border-[var(--rule)] pt-2">
                  {ratedIdx === i ? (
                    <span className="text-[10px] text-ink-soft">شكرًا على تقييمك 🌟 — ماجيك بيتعلّم منه</span>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => void sendFeedback("up", i)}
                        className="rounded-lg border border-[var(--rule)] px-2 py-0.5 text-xs text-ink-soft transition hover:text-ink"
                        aria-label="رد مفيد"
                      >
                        👍 مفيد
                      </button>
                      <button
                        type="button"
                        onClick={() => void sendFeedback("down", i)}
                        className="rounded-lg border border-[var(--rule)] px-2 py-0.5 text-xs text-ink-soft transition hover:text-ink"
                        aria-label="رد مش مفيد"
                      >
                        👎 مش مفيد
                      </button>
                    </>
                  )}
                </div>
              )}
              {(msg.actions?.length ?? 0) > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {(msg.actions ?? []).map((action) =>
                    action.href.startsWith("#") ? (
                      <button
                        key={action.href + action.label}
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-extrabold text-[var(--on-marker)] transition hover:brightness-110"
                      >
                        {action.label}
                      </button>
                    ) : action.external ? (
                      <a
                        key={action.href}
                        href={action.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-extrabold text-[var(--on-marker)] transition hover:brightness-110"
                      >
                        {action.label}
                      </a>
                    ) : (
                      <a
                        key={action.href}
                        href={action.href}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-extrabold text-[var(--on-marker)] transition hover:brightness-110"
                      >
                        {action.label}
                      </a>
                    )
                  )}
                </div>
              )}
              {/* 📊/🔊 أدوات الشرح — بس للأجوبة الطويلة (مش رسالة الترحيب) */}
              {msg.role === "assistant" && msg.content.length > 120 && (
                <>
                  <div className="mt-2 flex flex-wrap gap-2 border-t border-[var(--rule)] pt-2">
                    <button type="button" onClick={() => generateSlides(i, msg.content)} className="text-[11px] font-bold px-2.5 py-1 rounded-lg border border-[var(--rule)] text-ink-soft hover:bg-paper-3 transition">
                      {slidesPanel?.index === i && slidesPanel.loading ? "⏳ جاري التوليد…" : slidesPanel?.index === i ? "✕ إخفاء الشرائح" : "📊 شرائح"}
                    </button>
                    <button type="button" onClick={() => requestTts(msg.content, (t) => speakAnswer(i, t))} className="text-[11px] font-bold px-2.5 py-1 rounded-lg border border-[var(--rule)] text-ink-soft hover:bg-paper-3 transition">
                      {speakingIdx === i ? "⏹ إيقاف" : "🔊 استمع"}
                    </button>
                  </div>
                  {slidesPanel?.index === i && slidesPanel.loading && (
                    <p className="mt-1 text-[11px] text-ink-soft">جاري توليد الشرائح من الشرح…</p>
                  )}
                  {slidesPanel?.index === i && !slidesPanel.loading && (slidesPanel.slides?.length ?? 0) === 0 && (
                    <p className="mt-1 text-[11px] text-rose-600">تعذر توليد الشرائح — جرب تاني.</p>
                  )}
                  {slidesPanel?.index === i && (slidesPanel.slides?.length ?? 0) > 0 && (
                    <ChatSlides topic={slidesPanel.topic ?? ""} slides={slidesPanel.slides!} />
                  )}
                </>
              )}
            </div>
          </div>
        );
        })}
        {loading && (
          <div className="flex justify-end">
            <div className="max-w-[85%] rounded-2xl px-4 py-3 bg-[var(--accent)] text-[var(--on-marker)] text-sm flex items-center gap-2">
              <LoaderCircle className="w-4 h-4 animate-spin" /> {stageNote ?? "جارٍ التفكير…"}
            </div>
          </div>
        )}
        {streamText !== null && (
          <div className="flex justify-start">
            <div className="max-w-[85%] rounded-2xl px-4 py-3 bg-[var(--card)] border border-rule text-sm leading-relaxed whitespace-pre-wrap break-words">
              {streamText || <span className="inline-flex items-center gap-2 text-ink-soft"><LoaderCircle className="w-4 h-4 animate-spin" /> Magic بيكتب…</span>}
            </div>
          </div>
        )}
      </div>
        </div>{/* ← قفل max-w-3xl (نهاية منطقة الرسائل) */}
      </div>{/* ← قفل الـ scroller */}

      {/* ═══════════════════════════════════════════════════════════════
          شريط الكتابة (composer) — **مثبّت** تحت منطقة الرسائل.

          ⚠️ كان جوه الـ scroller، فكان بيختفي تحت الـ fold والصفحة
             بتعمل scrollbar مزدوج (الصفحة + الـ scroller). دلوقتي هو
             sibling للـ scroller جوّه grid، فبيفضل ظاهر مهما
             الـ messages scroll.

             الخلفية `bg-paper` ضرورية: من غيرها الـ messages بتظهر
             من ورا الشريط لما بتسكرول.
          ═══════════════════════════════════════════════════════════════ */}
      <div className="border-t border-rule bg-paper">
        <div className="mx-auto max-w-3xl md:max-w-4xl xl:max-w-5xl px-4 py-3" dir="rtl">

      {/* Attachment preview (visible, user controls) */}
      {attachment && (
        <div className="flex items-center gap-2 mb-3">
          <div className="relative rounded-lg overflow-hidden border border-rule w-24 h-24 bg-paper-3 shrink-0">
            {attachment.kind === "image" ? (
              <img src={attachment.previewUrl} alt="preview" className="w-full h-full object-cover" />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-xs text-ink-soft">PDF / ملف</div>
            )}
            <button
              onClick={removeAttachment}
              className="absolute top-1 left-1 bg-black/60 text-white rounded-full p-0.5 hover:bg-black/80 text-[10px]"
               aria-label="Remove attachment"
            >
              <X size={12} />
            </button>
          </div>
          <div className="text-xs">
            <p className="font-medium">{attachment.file.name}</p>
            <p>المساعد هيقرأ محتواه تلقائياً</p>
          </div>
        </div>
      )}

      {voiceNotice && (
        <p className="mb-2 text-[11px] text-rose-600" role="alert">🔇 {voiceNotice}</p>
      )}

      {voiceNote && (
        <p className="mb-2 text-[11px] text-rose-600" role="alert">🎙️ {voiceNote}</p>
      )}
      {recording && (
        <p className="mb-2 inline-flex items-center gap-2 rounded-full border border-rose-300 bg-rose-50 px-3 py-1 text-[11px] font-bold text-rose-700" role="status">
          <span className="h-2 w-2 rounded-full bg-rose-500 motion-safe:animate-pulse" aria-hidden />
          بيسمعك… اتكلم ودوس على المايك تاني عشان يبعت
        </p>
      )}

      {/* 🧰 الأدوات — مطوية افتراضيًا عشان الشات يفضل نضيف، بزر واحد تفتح:
          أساليب الشرح + الأوامر السريعة. (الشخصية موحّدة — Magic Agent). */}
      {(() => {
        const activeCount = (styleModifier ? 1 : 0) + (webSearchOn ? 1 : 0);
        return (
          <div className="mb-2">
            <button
              type="button"
              onClick={() => setToolsOpen((v) => !v)}
              aria-expanded={toolsOpen}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-bold transition ${
                toolsOpen || activeCount > 0
                  ? "border-[var(--accent)]/40 bg-[var(--panel-tint)] text-ink"
                  : "border-rule bg-paper text-ink-soft hover:text-ink"
              }`}
            >
              <SlidersHorizontal size={13} />
              {toolsOpen ? "إخفاء الأدوات" : "أدوات"}
              {activeCount > 0 && (
                <span className="grid h-4 min-w-4 place-items-center rounded-full bg-[var(--accent)] px-1 text-[9px] font-black text-[var(--on-marker)] tnum">
                  {activeCount.toLocaleString("ar-EG")}
                </span>
              )}
            </button>
          </div>
        );
      })()}
      {toolsOpen && (
        <>
      {/* 🤖 Magic Agent — شخصية موحّدة واحدة، مفيش اختيار شخصيات. */}
      <div className="flex flex-wrap gap-1.5 mb-2" role="group" aria-label="الشخصية">
        <span
          className="text-[11px] font-bold px-2.5 py-1 rounded-full border border-transparent bg-[var(--accent)] text-[var(--on-marker)]"
          aria-current="true"
        >
          🤖 Magic Agent
        </span>
      </div>

      {/* 🎨 أساليب الشرح — شرح تفاعلي بأكثر من طريقة (زي المدرس الشطور) */}
      <div className="flex flex-wrap gap-1.5 mb-2" role="group" aria-label="أسلوب الشرح">
        {STYLE_CHIPS.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setStyleModifier((v) => (v === c.id ? null : c.id))}
            aria-pressed={styleModifier === c.id}
            className={`text-[11px] font-bold px-2.5 py-1 rounded-full border transition ${
              styleModifier === c.id
                ? "bg-[var(--accent)] text-[var(--on-marker)] border-transparent"
                : "border-rule bg-paper text-ink-soft hover:bg-paper-3"
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      {/* ⚡ أزرار سريعة (Lesson Studio P2) — الضغطة بتبعت نفس مسار الإرسال */}
      <div className="flex flex-wrap items-center gap-1.5 mb-2 px-1">
        {(quickPrompts && quickPrompts.length > 0 ? quickPrompts : MAGIC_COMMANDS).map((q) => (
          <button
            key={q.label}
            type="button"
            onClick={() => { q.onClick?.(); if (q.prompt) void send(q.prompt); }}
            disabled={loading || continuing}
            className="text-[11px] font-bold px-3 py-1.5 rounded-full border border-rule bg-paper text-ink-soft hover:text-ink hover:bg-paper-3 transition disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {q.label}
          </button>
        ))}
      </div>
        </>
      )}

      {/* 🗂️ مكتبة الملفات السابقة */}
      {filesPickerOpen && (
        <div className="border border-rule rounded-2xl bg-paper p-3 max-h-64 overflow-y-auto">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-ink-soft">ملفاتك المفهرسة — اضغط لربطه بهذه المحادثة</span>
            <button
              type="button"
              onClick={() => setLibraryOpen(false)}
              aria-label="إغلاق"
              className="text-ink-soft hover:text-ink"
            >
              <X size={16} />
            </button>
          </div>
          {libraryLoading && <div className="text-xs text-ink-soft py-2">جاري التحميل…</div>}
          {!libraryLoading && (libraryItems ?? []).length === 0 && (
            <div className="text-xs text-ink-soft py-2">مفيش ملفات مفهرسة قبل كده — ارفع ملف أول وسيظهر هنا.</div>
          )}
          {!libraryLoading && (libraryItems ?? []).map((item) => (
            <button
              key={item.documentId}
              type="button"
              onClick={() => { void linkFromLibrary(item.documentId, item.originalName); }}
              className="w-full text-right flex items-center gap-2 px-2 py-2 rounded-xl hover:bg-paper-3 transition text-sm"
            >
              <FileText size={16} className="shrink-0 text-ink-soft" />
              <span className="truncate flex-1">{item.originalName}</span>
              {item.status === "partial" && <span className="text-[10px] text-amber-600 shrink-0">جزئي</span>}
            </button>
          ))}
        </div>
      )}

      {/* 📎 0.5c — حالة فهرسة المرفق الخلفية — شفافية بدل صمت */}
      {fileIndexing && fileIndexStatus && (
        <div
          role="status"
          className={`text-xs px-3 py-2 rounded-xl border ${
            fileIndexStatus === "processing"
              ? "border-rule bg-paper text-ink-soft"
              : fileIndexStatus === "failed"
                ? "border-red-300 bg-red-50 text-red-700"
                : "border-emerald-300 bg-emerald-50 text-emerald-700"
          }`}
        >
          {fileIndexStatus === "processing" && (
            <span className="inline-flex items-center gap-2">
              <LoaderCircle size={14} className="animate-spin" />
              استلمت «{fileIndexing.name}» — جاري فهرسة المحتوى. تقدر تكمل شات عادي، وهتعرف تسأل عن أي صفحة فيه بعد لحظات.
            </span>
          )}
          {(fileIndexStatus === "ready" || fileIndexStatus === "partial") && (
            <span>
              📎 «{fileIndexing.name}» جاهز — اسأل عن أي جزء أو صفحة منه وهيجيلك من الفهرس مباشرة
              {fileIndexStatus === "partial" ? " (فيه صفحات قليلة ما اتقريتش — الباقي كامل)" : ""}.
            </span>
          )}
          {fileIndexStatus === "failed" && (
            <span>📎 تعذّرت فهرسة «{fileIndexing.name}» — جرّب تعيد رفعه، ولو استمرت المشكلة احفظه بصيغة PDF.</span>
          )}
        </div>
      )}

      {/* 📚 شيب المصدر المفتوح — المحاضرة/الملف اللي الشات واخد سياقه دلوقتي */}
      {activeSource && (
        <div className="mb-2 flex items-center gap-2 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-3 py-2 text-xs">
          <span aria-hidden>{activeSource.family === "lecture" ? "📚" : "📄"}</span>
          <span className="text-ink font-medium truncate flex-1">
            {activeSource.family === "lecture" ? "محاضرة مفتوحة: " : "ملف مفتوح: "}
            <b>{sourceTitle || "مصدر مساحة العمل"}</b>
          </span>
          {activeSource.family === "lecture" && (
            <button
              type="button"
              onClick={() => void toggleLecturePanel()}
              aria-expanded={lecturePanelOpen}
              className="shrink-0 rounded-lg border border-[var(--accent)]/40 px-2 py-1 font-bold text-[var(--accent)] hover:bg-[var(--accent)]/15 transition"
            >
              {lecturePanelOpen ? "✕ إخفاء الفهرس" : "📖 فهرس المقاطع"}
            </button>
          )}
          <button
            type="button"
            onClick={() => { setActiveSource(null); setSourceTitle(null); setLecturePanelOpen(false); }}
            aria-label="إغلاق المصدر المفتوح"
            title="إغلاق المصدر — الشات يرجع عام"
            className="shrink-0 rounded-lg px-2 py-1 text-ink-soft hover:bg-paper-3 transition"
          >
            ✕
          </button>
        </div>
      )}

      {/* 📖 فهرس مقاطع المحاضرة — زي فهرس صفحة الدرس: دوس مقطع ⇒ ماجيك يشرحه */}
      {lecturePanelOpen && activeSource?.family === "lecture" && (
        <div className="mb-2 max-h-64 overflow-y-auto rounded-xl border border-rule bg-paper-2 p-2" role="list" aria-label="فهرس مقاطع المحاضرة">
          {lectureSegLoading && <p className="p-2 text-xs text-ink-soft">⏳ بيجيب مقاطع المحاضرة…</p>}
          {!lectureSegLoading && lectureSegments && lectureSegments.length === 0 && (
            <p className="p-2 text-xs text-ink-soft">المحاضرة دي مافيهاش مقاطع موقّتة — اسأل عنها بحرية والنص كامل متاح للشات.</p>
          )}
          {!lectureSegLoading && (lectureSegments?.length ?? 0) > 0 && (
            <ul className="space-y-1">
              {lectureSegments!.map((seg) => (
                <li key={seg.index}>
                  <button
                    type="button"
                    onClick={() => askAboutSegment(seg)}
                    className="w-full rounded-lg px-2 py-1.5 text-right text-xs text-ink hover:bg-paper-3 transition"
                  >
                    <span dir="ltr" className="font-mono font-bold text-[var(--accent)]">{segTime(seg.start)}</span>
                    <span className="text-ink-soft"> — مقطع {seg.index + 1}: </span>
                    <span>{seg.text.slice(0, 110)}{seg.text.length > 110 ? "…" : ""}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Input bar */}
      <div className="flex items-end gap-2 bg-paper border border-rule rounded-2xl px-3 py-2 shadow-sm">
        <button
          type="button"
          onClick={() => setWebSearchOn((v) => !v)}
          aria-pressed={webSearchOn}
          title="بحث في الإنترنت"
          aria-label="بحث في الإنترنت"
          className={`p-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl transition ${
            webSearchOn ? "bg-[var(--accent)]/15 text-[var(--accent)]" : "hover:bg-paper-3 text-ink-soft"
          }`}
        >
          <Globe size={20} />
        </button>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          aria-label="إرفاق ملف"
          className="p-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl hover:bg-paper-3 text-ink-soft transition"
        >
          <Paperclip size={20} />
        </button>
        {/* 🗂️ من ملفاتي — ربط ملف مفهرس سابقًا (متاح بعد أول رسالة) */}
        {conversationId && (
          <button
            type="button"
            onClick={() => { void openLibrary(); }}
            aria-label="اختر من ملفاتي السابقة"
            title="اختر من ملفاتك السابقة — بدون إعادة رفع"
            className="p-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl hover:bg-paper-3 text-ink-soft transition"
          >
            <FileText size={20} />
          </button>
        )}
        <button
          type="button"
          onClick={() => imageInputRef.current?.click()}
          aria-label="إرفاق صورة"
          className="p-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl hover:bg-paper-3 text-ink-soft transition"
        >
          <ImagePlus size={20} />
        </button>
        {/* 🎙️ تسجيل صوتي — اتكلم وبيتفهم وبيتبعت (Whisper، بيفهم العامية) */}
        {mediaSupported && (
          <button
            type="button"
            onClick={toggleRecording}
            disabled={transcribing || loading}
            aria-label={recording ? "إيقاف التسجيل وإرسال" : "تسجيل رسالة صوتية"}
            title={recording ? "دوس تاني عشان يبعت" : "سجل صوتك — بيفهم العامية المصرية"}
            className={`p-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl transition disabled:opacity-40 ${
              recording
                ? "bg-rose-500 text-white motion-safe:animate-pulse"
                : "hover:bg-paper-3 text-ink-soft"
            }`}
          >
            {transcribing ? <LoaderCircle size={20} className="animate-spin" /> : <Mic size={20} />}
          </button>
        )}
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.docx,.doc,.pptx,.ppt,.xlsx,.xls,.txt,.md,.csv,.json"
          className="hidden"
          onChange={(e) => handleFilePick(e, "file")}
        />
        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => handleFilePick(e, "image")}
        />
        <textarea
          dir="rtl"
          rows={1}
          /* ⚠️ الـ hook ده لسكربت الفحص (`npm run check:navbar`) — بيختار
             شريط الكتابة **بالاسم** مش «أول textarea في الصفحة». من غيره
             السكربت كان بيلقط textarea محرّر التفريغ في صفحة المحاضرات
             وبيحسب ارتفاع غلط. */
          data-navsmoke="chat-composer"
          className="flex-1 bg-transparent text-sm font-body resize-none outline-none py-2 min-h-[36px] max-h-[120px]"
          placeholder={inputPlaceholder ?? "اسأل أي حاجة.. أو ارفع ملف/صورة (PDF والصور بتتقري تلقائياً)"}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
        />
        {continuing && (
          <button
            onClick={() => { continueAbortRef.current = true; }}
            aria-label="إيقاف استكمال الشرح"
            title="إيقاف استكمال الشرح"
            className="p-2 rounded-full border border-[var(--border)] text-[var(--ink-soft)] hover:text-[var(--accent)] transition"
          >
            <Square size={16} />
          </button>
        )}
        <button
          onClick={() => void send()}
          disabled={loading || continuing || (!input.trim() && !attachment)}
           aria-label="Send message"
        >
          <Send size={18} />
        </button>
      </div>

      <div className="flex items-center justify-between mt-3 px-1">
         <p className="text-[11px] text-ink-soft">
          {`⚡ كريدتس النهارده: ${chatUsage?.daily.creditsConsumed ?? 0} — الطلب = ${CREDIT_COSTS["unified-ai"]} · الشرائح = ${CREDIT_COSTS["generate-slides"]} · الشرح الطويل يكمّل تلقائيًا على أجزاء (حتى ${MAX_CONTINUATION_PARTS})`}
          {chatUsage && (
            <>{" · "}💬 رسايل النهارده: {chatUsage.daily.messages} · متاح في النافذة: {chatUsage.rolling.remaining}/{chatUsage.rolling.limit} (5 ساعات)</>
          )}
          {/* 💾 مساحة ملفات مساحة العمل — حسب الباقة (server-authoritative). */}
          {chatUsage?.storage && chatUsage.storage.capBytes > 0 && (
            <>{" · "}💾 مساحة الملفات: {(chatUsage.storage.usedBytes / (1024 * 1024 * 1024)).toFixed(1)} من {(chatUsage.storage.capBytes / (1024 * 1024 * 1024)).toFixed(0)} جيجا</>
          )}
        </p>
        <div className="flex items-center gap-1 text-[11px] text-ink-soft">
          <Sparkles size={12} /> <span>Magicly</span>
        </div>
      </div>

      {rateLimitInfo && (
        <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50/80 dark:bg-amber-950/30 dark:border-amber-800 p-4 shadow-sm" role="alert" dir={isAr ? "rtl" : "ltr"}>
          <div className="flex items-start gap-3">
            <div className="shrink-0 mt-0.5 rounded-full bg-amber-100 dark:bg-amber-900 p-2">
              <Clock className="w-5 h-5 text-amber-600 dark:text-amber-400" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-bold text-amber-900 dark:text-amber-100 leading-relaxed">{rateLimitInfo.error}</p>
              {rateLimitInfo.message && (
                <p className="text-xs text-amber-800 dark:text-amber-200 mt-1.5 leading-relaxed">{rateLimitInfo.message}</p>
              )}
              {rateLimitInfo.retryAfterHours && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-2 flex items-center gap-1">
                  <Clock size={12} />
                                               تقدر تجرب تاني بعد {rateLimitInfo.retryAfterHours} ساعة تقريباً{rateLimitInfo.retryAfter ? ` (حوالي ${Math.ceil(rateLimitInfo.retryAfter / 60)} دقيقة)` : ""}
                </p>
              )}
              <div className="flex flex-wrap gap-2 mt-3">
                {(rateLimitInfo.actions || []).map((a) =>
                  a.external || a.href.startsWith("https://") ? (
                    <a
                      key={a.href + a.label}
                      href={a.href}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#25D366] text-white text-xs font-bold px-4 py-2 hover:brightness-110 transition"
                    >
                      <MessageCircle size={14} />
                      {a.label}
                    </a>
                  ) : (
                    <Link
                      key={a.href + a.label}
                      href={a.href}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] text-[var(--on-marker)] text-xs font-bold px-4 py-2 hover:brightness-110 transition"
                    >
                      {a.label.includes("ترقية") ? <Crown size={14} /> : <ShoppingBag size={14} />}
                      {a.label}
                    </Link>
                  )
                )}
              </div>
            </div>
            <button
              onClick={() => setRateLimitInfo(null)}
              className="shrink-0 p-1 rounded-lg hover:bg-[var(--panel-tint)] text-[var(--warning-ink)]"
              aria-label="إغلاق"
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}
        </div>{/* ← قفل inner composer (max-w-3xl) */}
      </div>{/* ← قفل شريط الكتابة */}
    </div>{/* ← قفل عمود grid (scroller + composer) */}
  </div>
  );
}
