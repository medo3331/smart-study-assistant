"use client";
/* eslint-disable react-hooks/set-state-in-effect -- Syncing with external systems (Supabase/URL) is intentional */

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  ChevronLeft,
  Clock,
  FileText,
  MessageCircle,
  MessageSquare,
  Mic,
  Plus,
  Presentation,
  Sparkles,
} from "lucide-react";
import { PageShell, EmptyState, DataNotice } from "../components/PageShell";
import { useAuthUser, formatArabicDate, formatFileSize } from "../components/use-page-data";
import { setAiSeed, railAccountFromUser } from "../components/nav-config";
import { FeatureGuide } from "@/components/FeatureGuide";
import { PathSystemBanner } from "@/components/PathSystemBanner";
import { guides } from "@/lib/guides";
import {
  fetchMaterials,
  insertMaterial,
  updateMaterial,
  deleteMaterial,
  type Material,
} from "@/lib/pages-data";
import { DOCUMENT_UPLOAD_ACCEPT, MAX_FILE_BYTES, fileCategory } from "@/lib/files/limits";
import { prepareFileForUpload, isImageFile } from "@/lib/image-compress";
import { DeckPanel } from "@/components/workspace/DeckPanel";
import {
  WorkspaceSourcesPanel,
  WorkspaceToolsPanel,
  type WorkspaceSource,
} from "@/components/workspace/StudioPanels";
import { useNoteRepository } from "@/hooks/useNoteRepository";
import { importArtifactToNotes } from "@/lib/notes/agent-import";
import type { StorageNotebook } from "@/lib/notes/types";
import { WorkspaceCardSkeletons } from "@/components/workspace/WorkspaceCardSkeletons";
import { MagiclyLoader } from "@/components/ui/MagiclyLoader";
import { DocumentActionSheet } from "@/components/workspace/DocumentActionSheet";
import { PodcastPlayer, type PodcastPlayerSegment } from "@/components/workspace/PodcastPlayer";
import { CitedAnswer } from "@/components/workspace/CitedAnswer";
import { StudioArtifactsList } from "@/components/workspace/StudioArtifactsList";
import { AddSourceDialog } from "@/components/workspace/AddSourceDialog";
import { NotebookMindMapView } from "@/components/workspace/NotebookMindMapView";
import { NotebookBoardPanel } from "@/components/workspace/NotebookBoardPanel";
import type { NotebookAction, NotebookCitation, NotebookCostEstimate, NotebookDialect, PodcastLength } from "@/lib/workspace/notebook-core";
import {
  clearNotebookChat,
  loadNotebookChat,
  loadStudioArtifacts,
  saveNotebookChat,
  saveStudioArtifacts,
  type StoredChatMessage,
  type StudioArtifact,
} from "@/lib/workspace/notebook-storage";
import DocumentPageExplorer from "@/components/DocumentPageExplorer";
import DocumentSelfQuiz from "@/components/DocumentSelfQuiz";
import { ExplanationSlidePager } from "@/components/lesson/ExplanationSlidePager";
import { CostConfirm } from "@/components/ui/CostConfirm";
import { selectedWorkspaceMaterials } from "@/lib/workspace/selection";
import {
  FileKindIcon,
  fileKindFor,
  fileKindSpine,
  fileKindTint,
  statusSpine,
  type FileKindUi,
} from "@/components/workspace/FileKindIcon";

/* ==========================================================================
   مساحة العمل — مركز القيادة

   تلات تابات: المحادثات، التسجيلات الصوتية، المستندات.
   - المستندات هي materials (النص المستخرج) — عارض المادة القديم محفوظ بالكامل.
   - التسجيلات الصوتية من lectures.
   - المحادثات من chat_conversations + آخر رسالة من chat_messages.
   - مفيش تغييرات في قاعدة البيانات ولا في APIs المحادثات.
   ========================================================================== */

type WorkspaceTab = "chats" | "lectures" | "files";

interface LectureItem {
  id: string;
  title: string;
  originalFilename: string | null;
  status: string;
  sourceType: string;
  createdAt: string;
  durationSeconds: number | null;
  subjectId: string | null;
}

interface ChatItem {
  id: string;
  title: string;
  updatedAt: string;
  lastMessage: string;
  messageCount: number;
}

const TEXT_FILE_TYPES = ["text/plain", "text/markdown", "text/csv", "application/json"];
// ⚠️ الحدود مصدرها lib/files/limits.ts (نفس حدود السيرفر) — مش 8MB ثابتة:
//    الرفع بيمر بتذكرة موقّعة مباشرة للتخزين، فمفيش حد Vercel (~4.5MB) ولا
//    سقف 8MB — PDF لحد 100MB وWord 50MB وصور 25MB.
const AR_CATEGORY: Record<string, string> = {
  pdf: "PDF",
  word: "Word",
  text: "النصوص",
  image: "الصور",
  video: "الفيديو",
  audio: "الصوت",
};
function sizeLimitFor(file: File): { max: number; category: string } | { error: string } {
  const category = fileCategory(file.name);
  if (!category) {
    return { error: "نوع الملف غير مدعوم. المسموح: PDF, Word, نص, صور, فيديو, صوت." };
  }
  return { max: MAX_FILE_BYTES[category], category };
}

const TAB_META: {
  id: WorkspaceTab;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>;
}[] = [
  { id: "chats", label: "المحادثات", icon: MessageSquare },
  { id: "lectures", label: "التسجيلات الصوتية", icon: Mic },
  { id: "files", label: "المستندات", icon: FileText },
];

const STATUS_LABEL: Record<string, string> = {
  processing: "جاري",
  completed: "جاهزة",
  failed: "فشلت",
};

const SOURCE_LABEL: Record<string, string> = {
  upload: "ملف مرفوع",
  live_recording: "تسجيل مباشر",
};

function isWorkspaceTab(value: string | null): value is WorkspaceTab {
  return value === "chats" || value === "lectures" || value === "files";
}

type GroupedItems<T> = { key: string; label: string; items: T[] };

/**
 * تجميع العناصر حسب المادة — عشان الـ Workspace **مش مبعث**: ملفات/محاضرات
 * مادة أ في مكان وب مادة ب في مكان. المادة بتتحدد من id مربوط
 * (`subject_id`) أو من الاسم (لو الربط نصي).
 *
 * لو مفيش مادة مسجّلة خالص ⇒ العناصر ترجع زي ما هي والعرض يفضل flat
 * (السلوك القديم بيفضل ثابت لحد ما الطالب يظبط مسارات المواد).
 */
function groupBySubject<T>(
  items: T[],
  keyOf: (item: T) => string | null,
  subjectNames: Map<string, string>,
): GroupedItems<T>[] {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item) ?? "";
    const bucket = map.get(key);
    if (bucket) bucket.push(item);
    else map.set(key, [item]);
  }

  const groups: GroupedItems<T>[] = [];
  for (const [key, groupItems] of map) {
    if (key === "") continue;
    groups.push({ key, label: subjectNames.get(key) ?? "مادة مسجّلة", items: groupItems });
  }
  const uncategorized = map.get("") ?? [];
  // مواد مالهاش اسم في القائمة (نادر) — تتجمع مع «من غير مادة» مش تضيع.
  const orphaned = [...map.entries()]
    .filter(([key, groupItems]) => key !== "" && !subjectNames.has(key) && groupItems.length > 0)
    .flatMap(([, groupItems]) => groupItems);
  const rest = [...orphaned, ...uncategorized];
  if (rest.length > 0) groups.push({ key: "", label: "من غير مادة", items: rest });
  return groups;
}

function formatRelativeTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const diffMinutes = Math.floor((Date.now() - date.getTime()) / 60_000);
  if (diffMinutes < 1) return "الآن";
  if (diffMinutes < 60) return `منذ ${diffMinutes} دقيقة`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `منذ ${diffHours} ساعة`;
  if (diffHours < 48) return "إمبارح";
  return formatArabicDate(iso);
}

/** 📽️ تقسيم الملخص على سلايدات — فقرات حوالي 500 حرف لكل سلايد،
 *  عشان ExplanationSlidePager يتنقل بينهم صفحة صفحة. */
function summarySlides(text: string, maxChars = 500): React.ReactNode[] {
  const paras = text.split(/\n{2,}|\n(?=\d+[.)]\s)/).map((p) => p.trim()).filter(Boolean);
  const groups: string[][] = [];
  let current: string[] = [];
  let len = 0;
  for (const p of paras) {
    if (len + p.length > maxChars && current.length > 0) {
      groups.push(current);
      current = [];
      len = 0;
    }
    current.push(p);
    len += p.length;
  }
  if (current.length > 0) groups.push(current);
  return groups.map((g, i) => (
    <p key={i} className="text-xs text-ink leading-relaxed whitespace-pre-wrap m-0">
      {g.join("\n\n")}
    </p>
  ));
}

function formatDuration(seconds: number | null): string {
  if (!seconds || seconds <= 0) return "";
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

function fileIcon(type: string | null, title: string): string {
  const name = title.toLowerCase();
  if (type === "application/pdf" || name.endsWith(".pdf")) return "📕";
  if (type?.startsWith("image/")) return "🖼️";
  if (/\.(docx?|odt)$/.test(name)) return "📘";
  if (/\.(csv|xlsx?)$/.test(name)) return "📊";
  if (/\.(js|ts|tsx|jsx|py|java|c|cpp|cs|go|rb|php|html|css|json)$/.test(name)) return "💻";
  return "📄";
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/**
 * ⚠️ **الملفات اللي ليها صفحات** (= اللي ينفع منها عرض تقديمي).
 *
 * PDF ⇒ صفحات · PPTX ⇒ شرائح · DOCX ⇒ فقرات.
 * النص العادي والصور مالهمش وحدات ⇒ الزرار مش بيظهر ليهم.
 */
function isDeckCapable(fileType: string | null): boolean {
  if (!fileType) return false;
  return (
    fileType === "application/pdf" ||
    fileType ===
      "application/vnd.openxmlformats-officedocument.presentationml.presentation" ||
    fileType ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    /\.(pdf|pptx|docx)$/i.test(fileType)
  );
}

/**
 * ⭐ **اسم النوع المعروض**.
 */
function kindLabel(kind: FileKindUi): string {
  if (kind === "pdf") return "PDF";
  if (kind === "pptx") return "PPTX";
  if (kind === "docx") return "DOCX";
  if (kind === "image") return "صورة";
  return "ملف";
}

/** وحدة العدّ (صفحة/شريحة/فقرة). */
function kindUnitLabel(kind: FileKindUi): string {
  if (kind === "pptx") return "شريحة";
  if (kind === "docx") return "فقرة";
  return "صفحة";
}

export default function WorkspacePage() {
  const router = useRouter();
  const { supabase, session } = useAuthUser();

  const [tab, setTab] = useState<WorkspaceTab>("files");
  const [materials, setMaterials] = useState<Material[]>([]);
  const [lectures, setLectures] = useState<LectureItem[]>([]);
  const [chats, setChats] = useState<ChatItem[]>([]);
  const [lectureCount, setLectureCount] = useState(0);
  // 🗂️ تجميع حسب المادة — أسماء المواد + مادة كل ملف (best-effort:
  //    جدول المواد ناقص ⇒ كل حاجة في «من غير مادة» والعرض يفضل flat).
  const [subjectNames, setSubjectNames] = useState<Map<string, string>>(new Map());
  const [materialSubjects, setMaterialSubjects] = useState<Map<string, string>>(new Map());
  const [chatCount, setChatCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  // 🔁 مفتاح إعادة التحميل — للزرع اليدوي (الديمو) من غير reload كامل.
  const [reloadKey, setReloadKey] = useState(0);
  const refreshMaterials = () => setReloadKey((k) => k + 1);
  const [notice, setNotice] = useState<string | null>(null);
  // المادة المفتوحة. null = عارض القايمة.
  const [openId, setOpenId] = useState<string | null>(null);
  const [citationJump, setCitationJump] = useState<{ sourceId: string; page: number; seq: number } | null>(null);

  // الرفع
  const [isUploading, setIsUploading] = useState(false);
  const [uploadStep, setUploadStep] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // 🎬 لوحة العرض التقديمي (من مستند). null = مقفولة.
  const [deckMaterialId, setDeckMaterialId] = useState<string | null>(null);

  // ✦ «ماذا تحب نعمل بيه؟» — بتظهر بعد الرفع (أو بتفتحها يدويًا).
  const [actionSheetId, setActionSheetId] = useState<string | null>(null);

  // ✏️ إعادة تسمية inline — id العنصر اللي بيتعدل + المسوّدة (ملفات ومحاضرات).
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [isRenaming, setIsRenaming] = useState(false);

  const startRename = (id: string, currentTitle: string) => {
    setRenamingId(id);
    setRenameDraft(currentTitle);
  };

  const cancelRename = () => {
    setRenamingId(null);
    setRenameDraft("");
  };

  const commitRename = async (kind: "material" | "lecture", id: string) => {
    if (isRenaming) return;
    setIsRenaming(true);
    const ok =
      kind === "material"
        ? await handleRenameMaterial(materials.find((m) => m.id === id) as Material, renameDraft)
        : await handleRenameLecture(lectures.find((l) => l.id === id) as LectureItem, renameDraft);
    setIsRenaming(false);
    if (ok) cancelRename();
  };

  // 📄 المستندات (معاينة + حالة) — بالـ material id.
  const [documents, setDocuments] = useState<
    Map<
      string,
      {
        id: string;
        material_id: string | null;
        page_count: number;
        status: string;
        unread_pages: number[];
        thumbnail: string | null;
        source_unit: string;
      }
    >
  >(new Map());

  // مسوّدة الملاحظة للمادة المفتوحة، وحالة الحفظ
  const [noteDraft, setNoteDraft] = useState("");
  const [noteState, setNoteState] = useState<"idle" | "saving" | "saved">("idle");

  // التلخيص بالمساعد
  const [isSummarizing, setIsSummarizing] = useState(false);

  /* ---- 🎧 بودكاست صوتي من المسار الموحد ---- */
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewSegments, setOverviewSegments] = useState<PodcastPlayerSegment[] | null>(null);
  const [overviewCost, setOverviewCost] = useState<{ ai: number; tts: number; total: number } | undefined>(undefined);

  const stopOverview = () => {
    setOverviewSegments(null);
    setOverviewCost(undefined);
  };

  const generateOverview = async (confirmed = false) => {
    if (!openMaterial || overviewLoading || estimatingTool) return;
    if (!confirmed) {
      setEstimatingTool(true);
      try {
        const estimate = await estimateNotebookAction("podcast", [openMaterial]);
        setConfirmRequest({
          title: "بودكاست صوتي من الملف",
          message: formatNotebookEstimate(estimate),
          onConfirm: () => {
            setConfirmRequest(null);
            void generateOverview(true);
          },
        });
        return;
      } catch (err) {
        setNotice(err instanceof Error ? err.message : "تعذّر تقييم تكلفة البودكاست.");
        return;
      } finally {
        setEstimatingTool(false);
      }
    }
    setOverviewLoading(true);
    setNotice(null);
    setOverviewSegments(null);
    setOverviewCost(undefined);
    try {
      const data = await requestNotebook("podcast", [openMaterial], {
        dialect: podcastDialect,
        customPrompt: customPrompt.trim(),
      });
      setOverviewSegments(Array.isArray(data.segments) ? data.segments as PodcastPlayerSegment[] : []);
      setOverviewCost(data.cost as { ai: number; tts: number; total: number } | undefined);
      void refreshUsage();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "تعذّر توليد البودكاست. حاول تاني.");
    } finally {
      setOverviewLoading(false);
    }
  };

  const [fileAnalysis, setFileAnalysis] = useState("");
  const [fileQuestion, setFileQuestion] = useState("");
  const [fileAction, setFileAction] = useState<"summarize" | "extract" | "analyze" | "question">("analyze");
  const [isGeminiAnalyzing, setIsGeminiAnalyzing] = useState(false);

  // 📚 نوتات الطالب (IndexedDB) — جزء قايمة المصادر الموحدة (نمط NotebookLM)
  const { boot: notesBoot } = useNoteRepository();
  const [notebooks, setNotebooks] = useState<StorageNotebook[]>([]);
  const notesLoadedRef = useRef(false);
  useEffect(() => {
    if (notesLoadedRef.current || notesBoot.phase !== "ready") return;
    notesLoadedRef.current = true;
    notesBoot.repo
      .listNotebooks()
      .then((all) => {
        const sorted = [...all].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 20);
        setNotebooks(sorted);
      })
      .catch(() => {});
  }, [notesBoot]);

  // ✦ التحديد المتعدد للمصادر (ملفات بس) — أدوات الاستوديو بتشتغل على المحدد
  const [selectedSourceIds, setSelectedSourceIds] = useState<ReadonlySet<string>>(new Set());
  const [isSummarizingSelection, setIsSummarizingSelection] = useState(false);
  const [selectionResult, setSelectionResult] = useState("");
  const [addSourceOpen, setAddSourceOpen] = useState(false);
  /* 📓 شات الدفتر (NotebookLM) — متعدد الأدوار ومحفوظ لكل دفتر مع استشهادات مرقّمة */
  const [messages, setMessages] = useState<StoredChatMessage[]>([]);
  const [studioArtifacts, setStudioArtifacts] = useState<StudioArtifact[]>([]);
  const [savingArtifactId, setSavingArtifactId] = useState<string | null>(null);
  const skipChatSaveRef = useRef(true);
  const skipArtifactsSaveRef = useRef(true);
  const [draft, setDraft] = useState("");
  const [asking, setAsking] = useState(false);
  /* ⚠️ تأكيد التكلفة قبل العمليات الثقيلة — بيتعرض قبل أي طلب على مصادر كبيرة */
  const [confirmRequest, setConfirmRequest] = useState<{
    title: string;
    message: string;
    onConfirm: () => void;
  } | null>(null);
  /* 💳 شريط الاستخدام — الرصيد والحد اليومي للشات (من /api/me/plan-quota) */
  const [usage, setUsage] = useState<{
    credits: number | null;
    rollingUsed: number;
    rollingLimit: number;
    tier: string;
  } | null>(null);
  /* 🛠️ أدوات المذاكرة على مستوى الدفتر — بتشتغل على كل مصادر الدفتر */
  const [toolLoading, setToolLoading] = useState(false);
  const [estimatingTool, setEstimatingTool] = useState(false);
  const [podcastDialect, setPodcastDialect] = useState<NotebookDialect>("eg");
  const [podcastLength, setPodcastLength] = useState<PodcastLength>("short");
  const [notebookResult, setNotebookResult] = useState<{
    kind: string;
    title: string;
    text: string;
    audio?: PodcastPlayerSegment[];
    cost?: { ai: number; tts: number; total: number };
  } | null>(null);
  /* 🖊️ سبورة الدفتر — الطالب يكتب عليها والموديل يكتب عليها من مصادره.
        بتتحفظ محليًا لكل دفتر على حدة. */
  const [boardOpen, setBoardOpen] = useState(false);
  const [boardText, setBoardText] = useState("");
  const [boardWriting, setBoardWriting] = useState(false);
  const skipBoardSaveRef = useRef(false);
  /* ✍️ تخصيص الأدوات — برومبت من الطالب أو اقتراح من الموديل قبل البودكاست/العرض */
  const [customPrompt, setCustomPrompt] = useState("");
  const [promptSuggesting, setPromptSuggesting] = useState(false);
  const refreshUsage = async () => {
    try {
      const res = await fetch("/api/me/plan-quota", { credentials: "include" });
      if (!res.ok) return;
      const q = await res.json();
      setUsage({
        credits: typeof q?.credits === "number" ? q.credits : null,
        rollingUsed: typeof q?.chat?.rolling?.used === "number" ? q.chat.rolling.used : 0,
        rollingLimit: typeof q?.chat?.rolling?.limit === "number" ? q.chat.rolling.limit : 100,
        tier: typeof q?.tier === "string" ? q.tier : "free",
      });
    } catch { /* الشريط best-effort */ }
  };
  /* تحميل شريط الاستخدام أول ما الصفحة تفتح */
  useEffect(() => { void refreshUsage(); }, []);

  /* كل أدوات النوت بوك بتكلم endpoint واحد، والسيرفر هو اللي بيجيب المصادر. */
  const requestNotebook = async (
    action: NotebookAction,
    materials: Material[],
    extra: Record<string, unknown> = {},
    estimateOnly = false,
  ) => {
    const res = await fetch("/api/workspace/notebook", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        sourceIds: materials.map((material) => material.id),
        ...(estimateOnly ? { estimateOnly: true } : {}),
        ...extra,
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      const apiError = data?.error;
      const message = typeof apiError === "string"
        ? apiError
        : apiError?.message || data?.message || "تعذّر تنفيذ طلب النوت بوك.";
      throw new Error(message);
    }
    return data;
  };

  const estimateNotebookAction = async (
    action: NotebookAction,
    materials: Material[],
    extra: Record<string, unknown> = {},
  ) => {
    const data = await requestNotebook(action, materials, extra, true);
    return data.estimate as NotebookCostEstimate;
  };

  const formatNotebookEstimate = (estimate: NotebookCostEstimate) => {
    const audio = estimate.ttsCredits > 0 ? ` + صوت ${estimate.ttsCredits.toLocaleString("ar-EG")}` : "";
    return `التكلفة المتوقعة: ${estimate.totalCredits.toLocaleString("ar-EG")} كريدت (AI ${estimate.aiCredits.toLocaleString("ar-EG")}${audio}). ${estimate.action === "podcast" ? "التكلفة الفعلية للصوت حسب طول السكريبت." : ""} ${estimate.truncated ? "بعض المصادر هتتقص بسبب سقف السياق؛ هظهرلك تنبيه بعد التنفيذ." : ""}`;
  };

  /* 🔗 ربط الدرس بمركز المصادر: ?subject=<اسم المادة> — بيفتح من أداة
     «مصادري» في ستوديو الدرس، والقايمة بتتفلتر على مادة الدرس. */
  const [subjectFilter, setSubjectFilter] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    return new URLSearchParams(window.location.search).get("subject") ?? "";
  });
  /* 🖊️ سبورة كل دفتر ليها مساحتها المحفوظة */
  const boardKey = `notebook-board:${subjectFilter || "all"}`;
  useEffect(() => {
    skipBoardSaveRef.current = true;
    try { setBoardText(window.localStorage.getItem(boardKey) ?? ""); } catch { /* التخزين مقفول */ }
  }, [boardKey]);
  useEffect(() => {
    if (skipBoardSaveRef.current) {
      skipBoardSaveRef.current = false;
      return;
    }
    try { window.localStorage.setItem(boardKey, boardText); } catch { /* التخزين مقفول */ }
  }, [boardKey, boardText]);

  /* 🗂️ حفظ الشات ومخرجات الاستوديو لكل (طالب × دفتر) */
  const storageUserId = session.status === "ready" ? session.user.id : "";
  useEffect(() => {
    if (!storageUserId) return;
    skipChatSaveRef.current = true;
    skipArtifactsSaveRef.current = true;
    setMessages(loadNotebookChat(storageUserId, subjectFilter));
    setStudioArtifacts(loadStudioArtifacts(storageUserId, subjectFilter));
  }, [storageUserId, subjectFilter]);

  useEffect(() => {
    if (!storageUserId) return;
    if (skipChatSaveRef.current) {
      skipChatSaveRef.current = false;
      return;
    }
    saveNotebookChat(storageUserId, subjectFilter, messages);
  }, [storageUserId, subjectFilter, messages]);

  useEffect(() => {
    if (!storageUserId) return;
    if (skipArtifactsSaveRef.current) {
      skipArtifactsSaveRef.current = false;
      return;
    }
    saveStudioArtifacts(storageUserId, subjectFilter, studioArtifacts);
  }, [storageUserId, subjectFilter, studioArtifacts]);

  const appendStudioArtifact = (artifact: Omit<StudioArtifact, "id" | "createdAt">) => {
    const entry: StudioArtifact = {
      ...artifact,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: new Date().toISOString(),
    };
    setStudioArtifacts((prev) => [entry, ...prev].slice(0, 20));
  };

  const clearSubjectFilter = () => {
    setSubjectFilter("");
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("subject");
      window.history.replaceState(null, "", url.toString());
    } catch {
      /* URL مش متاح — الفلتر اتشال من الحالة وبس */
    }
  };

  /* 📓 دفاتر مساحة العمل (نمط NotebookLM) — كل دفتر = مادة، والشات والأدوات جواه.
     إنشاء دفتر جديد = صف في workspace_subjects باسمه (من غير مرحلة دراسية). */
  const [newNotebookName, setNewNotebookName] = useState("");
  const [creatingNotebook, setCreatingNotebook] = useState(false);
  const [organizing, setOrganizing] = useState(false);

  /* 📁 تسمية الدفاتر أوتوماتيك من محتوى الملفات — من غير ما الطالب يكتب اسم */
  const autoOrganize = async (materialIds: string[]) => {
    if (!materialIds.length || organizing) return;
    setOrganizing(true);
    try {
      const res = await fetch("/api/workspace/auto-notebook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ materialIds }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error?.message || "تعذر التصنيف أوتوماتيك.");
      const names = [...new Set((data?.results ?? []).map((r: { notebookName?: string }) => r.notebookName).filter(Boolean))] as string[];
      setNotice(
        names.length > 0
          ? `📁 اترتبت ${data.results.length} مصادر في دفاتر: ${names.slice(0, 4).join("، ")}${names.length > 4 ? "…" : ""}`
          : "ملفاتك اترتبت.",
      );
      refreshMaterials();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "حصل خطأ — حاول تاني.");
    } finally {
      setOrganizing(false);
    }
  };

  const createNotebook = async () => {
    const name = newNotebookName.trim();
    if (!name || creatingNotebook) return;
    if (!supabase || session.status !== "ready") { setNotice("لازم تسجل دخول الأول."); return; }
    /* نفس الاسم؟ اختاره بدل ما يتكرر */
    const existing = [...subjectNames.values()].find((n) => n === name);
    if (existing) { setSubjectFilter(existing); setNewNotebookName(""); return; }
    setCreatingNotebook(true);
    try {
      const { data, error } = await supabase
        .from("workspace_subjects")
        .insert({ user_id: session.user.id, name })
        .select("id, name")
        .single();
      if (error) throw error;
      const row = data as { id: string; name: string };
      setSubjectNames((prev) => new Map(prev).set(row.id, row.name));
      setSubjectFilter(row.name);
      setNewNotebookName("");
    } catch (err) {
      console.error("create notebook failed:", err);
      setNotice(err instanceof Error ? err.message : "تعذر إنشاء الدفتر.");
    } finally {
      setCreatingNotebook(false);
    }
  };

  const toggleSourceSelection = (fileId: string) => {
    setSelectedSourceIds((prev) => {
      const next = new Set(prev);
      if (next.has(fileId)) next.delete(fileId);
      else next.add(fileId);
      return next;
    });
  };

  const openMaterial = materials.find((material) => material.id === openId) ?? null;
  const account = session.status === "ready" ? railAccountFromUser(session.user) : null;
  const displayName = account?.displayName ?? "بطل";
  const totalFiles = materials.length;

  /* ---- تحميل مساحة العمل كلها ---- */  useEffect(() => {
    if (session.status === "loading") return;

    if (session.status === "anonymous") {
      router.push("/dashboard");
      return;
    }
    if (session.status === "error") {
      setNotice(session.message);
      setIsLoading(false);
      return;
    }

    const userId = session.user.id;
    let cancelled = false;

    (async () => {
      setIsLoading(true);

      const [materialsResult, lecturesResult, chatsResult, documentsResult, subjectsResult, materialSubjectsResult] =
        await Promise.all([
          fetchMaterials(supabase, userId),
          supabase
            .from("lectures")
            .select(
              "id, title, original_filename, status, source_type, created_at, duration_seconds, subject_id",
              { count: "exact" }
            )
            .eq("user_id", userId)
            .order("created_at", { ascending: false })
            .limit(12),
          supabase
            .from("chat_conversations")
            .select("id, title, updated_at", { count: "exact" })
            .eq("user_id", userId)
            .order("updated_at", { ascending: false })
            .limit(10),
          // 📄 **المستندات** — منها المعاينة المصغّرة + حالة الملف
          //    (كعب ملوّن) + عدد الصفحات. ⚠️ **best-effort**: فشلها ما
          //    بيمنعش الملفات من الظهور.
          supabase
            .from("documents")
            .select(
              "id, material_id, page_count, status, unread_pages, thumbnail, source_unit",
            )
            .eq("user_id", userId)
            .not("material_id", "is", null),
          // 🗂️ أسماء المواد + مادة كل ملف — أساس التجميع في العرض.
          //    best-effort: الجدول غير موجود (migration ناقص) ⇒ flat.
          supabase.from("workspace_subjects").select("id, name").eq("user_id", userId).limit(200),
          supabase.from("materials").select("id, subject_id").eq("user_id", userId),
        ]);

      if (cancelled) return;

      const errors: string[] = [];

      if (materialsResult.error) {
        errors.push(materialsResult.error.message);
      } else {
        setMaterials(materialsResult.data);
      }

      if (!subjectsResult.error) {
        const map = new Map<string, string>();
        for (const row of (subjectsResult.data ?? []) as Array<{ id: string; name: string }>) {
          if (row.name) map.set(row.id, row.name);
        }
        setSubjectNames(map);
      }
      if (!materialSubjectsResult.error) {
        const map = new Map<string, string>();
        for (const row of (materialSubjectsResult.data ?? []) as Array<{
          id: string;
          subject_id: string | null;
        }>) {
          if (row.subject_id) map.set(row.id, row.subject_id);
        }
        setMaterialSubjects(map);
      }

      if (!documentsResult.error) {
        const rows = (documentsResult.data ?? []) as Array<{
          id: string;
          material_id: string | null;
          page_count: number;
          status: string;
          unread_pages: number[];
          thumbnail: string | null;
          source_unit: string;
        }>;
        const map = new Map<string, (typeof rows)[number]>();
        for (const row of rows) {
          if (row.material_id) map.set(row.material_id, row);
        }
        setDocuments(map);
      }

      if (lecturesResult.error) {
        errors.push("تعذّر تحميل المحاضرات.");
      } else {
        const rows = (lecturesResult.data ?? []) as Array<{
          id: string;
          title: string | null;
          original_filename: string | null;
          status: string | null;
          source_type: string | null;
          created_at: string;
          duration_seconds: number | null;
          subject_id: string | null;
        }>;
        setLectures(
          rows.map((lecture) => ({
            id: lecture.id,
            title: (lecture.title ?? lecture.original_filename ?? "محاضرة").trim() || "محاضرة",
            originalFilename: lecture.original_filename,
            status: lecture.status ?? "completed",
            sourceType: lecture.source_type ?? "upload",
            createdAt: lecture.created_at,
            durationSeconds: lecture.duration_seconds,
            subjectId: lecture.subject_id,
          }))
        );
        setLectureCount(lecturesResult.count ?? rows.length);
      }

      if (chatsResult.error) {
        errors.push("تعذّر تحميل المحادثات.");
      } else {
        const conversations = (chatsResult.data ?? []) as Array<{
          id: string;
          title: string | null;
          updated_at: string;
        }>;

        const chatItems = await Promise.all(
          conversations.map(async (conversation) => {
            // استعلام واحد لكل محادثة: آخر رسالة + العدد الإجمالي.
            const { data: lastRows, count } = await supabase
              .from("chat_messages")
              .select("content, created_at", { count: "exact" })
              .eq("conversation_id", conversation.id)
              .eq("user_id", userId)
              .order("created_at", { ascending: false })
              .limit(1);

            const last = lastRows?.[0] as { content?: string | null } | undefined;

            return {
              id: conversation.id,
              title: (conversation.title ?? "محادثة").trim() || "محادثة",
              updatedAt: conversation.updated_at,
              lastMessage: truncate(last?.content ?? "", 120),
              messageCount: count ?? 0,
            } satisfies ChatItem;
          })
        );

        if (!cancelled) {
          setChats(chatItems);
          setChatCount(chatsResult.count ?? conversations.length);
        }
      }

      if (cancelled) return;

      if (errors.length > 0) setNotice(errors[0]);

      // Deep links: ?file=<id> ثم ?tab=<tab>
      if (typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search);
        const fileId = params.get("file");
        const tabParam = params.get("tab");

        if (fileId && !materialsResult.error && materialsResult.data.some((m) => m.id === fileId)) {
          setOpenId(fileId);
          setTab("files");
        } else if (isWorkspaceTab(tabParam)) {
          setTab(tabParam);
        }
      }

      setIsLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [session, supabase, router, reloadKey]);

  /* ---- مزامنة التاب/الملف مع الرابط بدون reload ---- */
  function syncUrl(nextTab: WorkspaceTab, fileId: string | null) {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.searchParams.set("tab", nextTab);
    if (fileId) url.searchParams.set("file", fileId);
    else url.searchParams.delete("file");
    window.history.replaceState(null, "", url.toString());
  }

  function changeTab(nextTab: WorkspaceTab) {
    setTab(nextTab);
    if (nextTab !== "files") setOpenId(null);
    syncUrl(nextTab, nextTab === "files" ? openId : null);
  }

  function openFile(id: string) {
    setOpenId(id);
    setTab("files");
    syncUrl("files", id);
  }

  function closeFile() {
    setOpenId(null);
    syncUrl("files", null);
  }

  /* ---- لما تفتح مادة، املا المسوّدة بملاحظتها + اقفل النغطية الصوتية القديمة ---- */
  useEffect(() => {
    setNoteDraft(openMaterial?.note ?? "");
    setNoteState("idle");
    stopOverview();
  }, [openId, openMaterial?.note]);

  /* ---- رفع ملف ---- */
  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || session.status !== "ready") return;

    const isImage = isImageFile(file);
    const limit = sizeLimitFor(file);
    if ("error" in limit) {
      setNotice(limit.error);
      return;
    }
    if (file.size > limit.max) {
      const mb = Math.round(limit.max / (1024 * 1024));
      setNotice(`حجم الملف كبير أوي. أقصى مسموح ${mb} ميجا لملفات ${AR_CATEGORY[limit.category] ?? limit.category}.`);
      return;
    }
    if (file.size === 0) {
      setNotice("الملف فاضي.");
      return;
    }

    setNotice(null);
    setIsUploading(true);

    try {
      const isTextType = TEXT_FILE_TYPES.includes(file.type) || /\.(txt|md|csv|json)$/i.test(file.name);
      let text = "";

      if (isTextType) {
        setUploadStep("بيقرا الملف…");
        text = await file.text();
      } else {
        setUploadStep(isImage ? "بيجهّز الصورة…" : "بيستخرج النص…");

        const prepared = await prepareFileForUpload(file);
        if (prepared.error) {
          setNotice(prepared.error);
          return;
        }

        // 🚀 **الرفع مباشر للتخزين بتذكرة موقّعة** (تذكرة → PUT مباشر → إقرار):
        //    الملف عمره ما بيلمس الفانكشن — بيتجاوز حد Vercel (~4.5MB) اللي كان
        //    بيقطّع الرفع عبر /api/documents، و`complete` بي تحقّق الحجم
        //    الفعلي من التخزين قبل الاعتماد + فهرسة الصفحات بنفس الـ pipeline.
        setUploadStep("بيجهّز الرفع…");
        const ticketRes = await fetch("/api/files/upload-ticket", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filename: prepared.file.name, size: prepared.file.size }),
        });
        const ticket = await ticketRes.json().catch(() => null);
        if (!ticketRes.ok || !ticket?.ok) {
          setNotice(ticket?.error?.message || "فشل تجهيز الرفع. حاول تاني.");
          return;
        }

        setUploadStep("بيرفع الملف…");
        const put = await fetch(ticket.signedUrl as string, {
          method: "PUT",
          body: prepared.file,
          headers: { "content-type": prepared.file.type || "application/octet-stream" },
        });
        if (!put.ok) {
          setNotice("فشل رفع الملف للتخزين. جرّب تاني.");
          return;
        }

        setUploadStep("بيقرا الملف…");
        const completeRes = await fetch("/api/files/complete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fileId: ticket.fileId }),
        });
        const complete = await completeRes.json().catch(() => null);
        if (!completeRes.ok || !complete?.ok) {
          setNotice(complete?.error?.message || "الملف اترفع بس التأكيد فشل — جرّب تاني.");
          return;
        }

        const created = complete?.material as Material | undefined;
        if (created) {
          setMaterials((prev) => [created, ...prev]);
          openFile(created.id);
          setActionSheetId(created.id);
          if (filterSubjectId) {
            void supabase.from("materials").update({ subject_id: filterSubjectId }).eq("id", created.id).then(() => {
              setMaterialSubjects((prev) => new Map(prev).set(created.id, filterSubjectId));
            });
          } else {
            void autoOrganize([created.id]);
          }
          const unread = ((complete?.document?.unread_pages ?? []) as number[]) ?? [];
          const indexError = complete?.pageIndexing?.error as string | null | undefined;
          if (unread.length > 0) {
            setNotice(
              `${unread.length} صفحة في الملف ده مش متقراية (PDF مصوّر). العرض هيغطي الصفحات المقروءة بس.`,
            );
          } else if (indexError) {
            setNotice("الملف اترفع وحُفظ، بس فهرسة الصفحات فشلت — جرّب تعيد المعالجة بعدين.");
          }
        } else {
          // المادة متدمجة مع مادة موجودة أو الـ sync فشل best-effort — نحدّش القايمة.
          setNotice(complete?.materialSynced ? null : "الملف اترفع للمكتبة. حدّث الصفحة لتظهر مادته.");
        }
        return;
      }

      if (!text.trim()) {
        setNotice("الملف ده مفيهوش نص نقدر نقراه. لو صورة، تأكد إن الكلام فيها واضح.");
        return;
      }

      setUploadStep("بيحفظ");
      const { data: created, error } = await insertMaterial(supabase, session.user.id, {
        title: file.name,
        fileType: file.type || null,
        fileSize: file.size,
        content: text,
      });

      if (error) {
        setNotice(error.message);
        return;
      }

      setMaterials((prev) => [created, ...prev]);
      /* 📓 رفع جوه دفتر مفتوح؟ الملف بينسب للدفتر على طول */
      if (filterSubjectId) {
        try {
          await supabase.from("materials").update({ subject_id: filterSubjectId }).eq("id", created.id);
          setMaterialSubjects((prev) => new Map(prev).set(created.id, filterSubjectId));
        } catch { /* best-effort — الملف اترفع، التنظيم بعدين */ }
      } else {
        /* 📁 من غير دفتر مفتوح؟ السيرفر يستنتج اسم الدفتر من محتوى الملف
           ويصنّفه أوتوماتيك — من غير ما الطالب يكتب اسم. */
        void autoOrganize([created.id]);
      }
      openFile(created.id);
    } catch (err) {
      console.error("upload failed:", err);
      setNotice("حصل خطأ أثناء رفع الملف. حاول تاني.");
    } finally {
      setIsUploading(false);
      setUploadStep("");
    }
  };

  /* ---- حفظ الملاحظة ---- */
  const handleSaveNote = async () => {
    if (!openMaterial) return;
    setNoteState("saving");
    const { error } = await updateMaterial(supabase, openMaterial.id, { note: noteDraft });
    if (error) {
      setNotice(error.message);
      setNoteState("idle");
      return;
    }
    setMaterials((prev) => prev.map((m) => (m.id === openMaterial.id ? { ...m, note: noteDraft } : m)));
    setNoteState("saved");
  };

  /* ---- حذف مادة ---- */
  const handleDelete = async (material: Material) => {
    if (!confirm(`متأكد إنك عايز تشيل «${material.title}» من مكتبتك؟ الخطوة دي لا يمكن التراجع عنها.`)) return;

    const { error } = await deleteMaterial(supabase, material.id);
    if (error) {
      setNotice(error.message);
      return;
    }
    setMaterials((prev) => prev.filter((m) => m.id !== material.id));
    if (openId === material.id) {
      setOpenId(null);
      syncUrl("files", null);
    }
  };

  /* ---- ✏️ إعادة تسمية مادة (ملف) ---- */
  const handleRenameMaterial = async (material: Material, newTitle: string): Promise<boolean> => {
    const title = newTitle.trim().slice(0, 200);
    if (!title || title === material.title) return false;
    const { error } = await updateMaterial(supabase, material.id, { title });
    if (error) {
      setNotice(error.message);
      return false;
    }
    setMaterials((prev) => prev.map((m) => (m.id === material.id ? { ...m, title } : m)));
    return true;
  };

  /* ---- ✏️ إعادة تسمية محاضرة — lectures RLS owner full access (db/14) ---- */
  const handleRenameLecture = async (lecture: LectureItem, newTitle: string): Promise<boolean> => {
    const title = newTitle.trim().slice(0, 200);
    if (!title || title === lecture.title) return false;
    const { error } = await supabase.from("lectures").update({ title }).eq("id", lecture.id);
    if (error) {
      setNotice(error.message);
      return false;
    }
    setLectures((prev) => prev.map((l) => (l.id === lecture.id ? { ...l, title } : l)));
    return true;
  };

  /* ---- 🗑 حذف محاضرة — RLS owner full access؛ التخزين بيتنضف بbest-effort ---- */
  const handleDeleteLecture = async (lecture: LectureItem) => {
    if (!confirm(`متأكد إنك عايز تحذف «${lecture.title}»؟ الخطوة دي لا يمكن التراجع عنها.`)) return;
    const { error } = await supabase.from("lectures").delete().eq("id", lecture.id);
    if (error) {
      setNotice(error.message);
      return;
    }
    setLectures((prev) => prev.filter((l) => l.id !== lecture.id));
    setLectureCount((prev) => Math.max(0, prev - 1));
    setSelectedSourceIds((prev) => {
      if (!prev.has(lecture.id)) return prev;
      const next = new Set(prev);
      next.delete(lecture.id);
      return next;
    });
  };

  /* ---- تلخيص بالمساعد ---- */
  const handleSummarize = async () => {
    if (!openMaterial || isSummarizing) return;
    setIsSummarizing(true);
    setNotice(null);
    try {
      const data = await requestNotebook("summary", [openMaterial]);
      const summary = typeof data.text === "string" ? data.text.trim() : "";
      if (!summary) {
        setNotice("رجع ملخص فاضي. حاول تاني.");
        return;
      }
      const { error } = await updateMaterial(supabase, openMaterial.id, { summary });
      if (error) {
        setNotice(error.message);
        return;
      }
      setMaterials((prev) => prev.map((m) => (m.id === openMaterial.id ? { ...m, summary } : m)));
      if (data.truncated) setNotice("تم التلخيص على جزء من الملف بسبب سقف السياق.");
      void refreshUsage();
    } catch (err) {
      console.error("summarize failed:", err);
      setNotice(err instanceof Error ? err.message : "حصل خطأ أثناء التلخيص. حاول تاني.");
    } finally {
      setIsSummarizing(false);
    }
  };

  const handleGeminiAnalysis = async () => {
    if (!openMaterial || isGeminiAnalyzing || (fileAction === "question" && fileQuestion.trim().length < 3)) return;
    setIsGeminiAnalyzing(true);
    setNotice(null);
    try {
      const action = fileAction === "summarize" ? "summary" : fileAction;
      const data = await requestNotebook(action, [openMaterial], { question: fileQuestion.trim() });
      setFileAnalysis(typeof data.text === "string" ? data.text : "");
      if (data.truncated) setNotice("التحليل مبني على جزء من الملف بسبب سقف السياق.");
      void refreshUsage();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "تعذّر تحليل الملف.");
    } finally {
      setIsGeminiAnalyzing(false);
    }
  };

  /* ---- افتح المحادثة والمادة مرفوعة معاها ---- */
  /* ---- 🧪 ساحة التجربة (المرحلة 4) — زرع مصدر نموذجي للمكتبة الفاضية ---- */
  const [isSeedingPlayground, setIsSeedingPlayground] = useState(false);
  const handleSeedPlayground = async () => {
    if (isSeedingPlayground) return;
    setIsSeedingPlayground(true);
    setNotice(null);
    try {
      const res = await fetch("/api/workspace/playground", { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setNotice(data?.error?.message || "ماقدرناش نجهز المصدر التجريبي. حاول تاني.");
        return;
      }
      if (data.seeded) {
        // تحديث فوري للمكتبة من القاعدة — الكارت بيتلون بالملخص والأسئلة لما الموجز يخلص.
        setNotice("جهزنالك مصدر تجريبي 🧪 — اسأله أي حاجة أو افتح مساحة الدرس.");
        await refreshMaterials?.();
        if (data.materialId) openFile(data.materialId);
      } else {
        setNotice("مكتبتك فيها ملفات بالفعل — الديمو للمكتبة الفاضية بس.");
      }
    } catch {
      setNotice("حصل خطأ في الشبكة. حاول تاني.");
    } finally {
      setIsSeedingPlayground(false);
    }
  };

  const handleAskAssistant = (material: Material) => {
    // 💬 «اسأل الملف ده» (المرحلة 3) — الشات مربوط بالمصدر نفسه:
    //    كل رسالة بتتحقق ملكيتها سيرفرًا وتوصل للموديل بمحتوى الملف كامل
    //    + الإجابة بتطلع موثّقة بالاقتباسات (citations). بدل حشو الـ URL.
    const params = new URLSearchParams();
    params.set("fileId", material.id);
    params.set("q", `اشرحلي الملف «${material.title}» — ابدأ بأهم النقاط وأمثلة بسيطة`);
    router.push(`/chat?${params.toString()}`);
  };

  const uploadButton = (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept={DOCUMENT_UPLOAD_ACCEPT}
        onChange={handleFileSelect}
        className="hidden"
      />
      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        disabled={isUploading || session.status !== "ready"}
        className="btn btn-marker text-sm inline-flex items-center gap-1.5"
      >
        <Plus size={15} aria-hidden />
        {isUploading ? uploadStep || "بيرفع…" : "ارفع ملف"}
      </button>
    </>
  );

  const headerActions = (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {uploadButton}
      <Link href="/lecture-transcription" className="btn btn-quiet text-sm inline-flex items-center gap-1.5">
        <Mic size={15} aria-hidden />
        محاضرة جديدة
      </Link>
      <Link href="/chat" className="btn btn-quiet text-sm inline-flex items-center gap-1.5">
        <MessageCircle size={15} aria-hidden />
        محادثة جديدة
      </Link>
    </div>
  );

  const latestLecture = lectures[0];
  const latestMaterial = materials[0];
  const latestIsLecture =
    latestLecture &&
    (!latestMaterial || new Date(latestLecture.createdAt).getTime() > new Date(latestMaterial.createdAt).getTime());
  const insight = latestIsLecture
    ? {
        text: `لاحظت إنك رفعت محاضرة «${truncate(latestLecture!.title, 60)}». تحب تراجعها؟`,
        tab: "lectures" as const,
      }
    : latestMaterial
    ? {
        text: `آخر ملف في مكتبتك: «${truncate(latestMaterial.title, 60)}». تحب تكمّل منه؟`,
        tab: "files" as const,
      }
    : null;

  // 🗂️ التجميع حسب المادة — لو مفيش مادة مسجّة خالص ⇒ flat (سلوك ثابت).
  const materialGroups = groupBySubject(
    materials,
    (material) => materialSubjects.get(material.id) ?? null,
    subjectNames,
  );
  const lectureGroups = groupBySubject(
    lectures,
    (lecture) => lecture.subjectId,
    subjectNames,
  );
  const filesGrouped = materialGroups.some((group) => group.key !== "");
  const lecturesGrouped = lectureGroups.some((group) => group.key !== "");

  /* ✦ أدوات على المصادر المحددة (نمط NotebookLM):
     التلخيص والسؤال بيستخدمان endpoint النوت بوك الموحد مع IDs المملوكة. */
  const selectedMaterials = selectedWorkspaceMaterials(materials, selectedSourceIds);

  const handleSummarizeSelection = async () => {
    if (selectedMaterials.length === 0 || isSummarizingSelection) return;
    setIsSummarizingSelection(true);
    setSelectionResult("");
    setNotice(null);
    try {
      const data = await requestNotebook("summary", selectedMaterials);
      const text = typeof data.text === "string" && data.text.trim() ? data.text : "رجع ملخص فاضي. حاول تاني.";
      setSelectionResult(text);
      if (typeof data.text === "string" && data.text.trim()) {
        appendStudioArtifact({
          kind: "summary",
          title: `📄 ملخص ${selectedMaterials.length} مصدر`,
          text: data.text,
          sourceTitles: selectedMaterials.map((m) => m.title),
        });
      }
      if (data.truncated) setNotice("تم التلخيص على جزء من المصادر بسبب سقف السياق.");
      void refreshUsage();
    } catch (err) {
      console.error("summarize selection failed:", err);
      setNotice(err instanceof Error ? err.message : "حصل خطأ أثناء التلخيص. حاول تاني.");
    } finally {
      setIsSummarizingSelection(false);
    }
  };

  /* 📓 حفظ ناتج التلخيص كملاحظة في مفكرة الطالب — نمط NotebookLM */
  const [isSavingNote, setIsSavingNote] = useState(false);
  const handleSaveSelectionAsNote = async () => {
    if (!selectionResult.trim() || isSavingNote) return;
    setIsSavingNote(true);
    try {
      await importArtifactToNotes("ملخص مصادري", [{ heading: "", body: selectionResult }]);
      setNotice("اتحفظت كملاحظة 📓 — تلاقيها في صفحة النوتات.");
    } catch (err) {
      console.error("save-as-note failed:", err);
      setNotice("تعذر الحفظ كملاحظة. حاول تاني.");
    } finally {
      setIsSavingNote(false);
    }
  };

  const handleAskSelection = () => {
    if (selectedMaterials.length === 0) return;
    void sendWorkspaceMessage("اشرح لي المصادر المحددة");
  };

  /* 🧠 قايمة المصادر الموحدة (نمط NotebookLM): ملفات + تسجيلات + نوتات +
     محادثات — عمود المصادر على يمين مساحة العمل. ملف = يفتح في العارض،
     والباقي لينكات مباشرة. كل قايمة مقفولة على 30 مصدر للعرض.
     ?subject= بيفلتر الملفات والتسجيلات على مادة الدرس الجاي منه. */
  const filterSubjectId = subjectFilter
    ? ([...subjectNames.entries()].find(([, name]) => name === subjectFilter)?.[0] ?? null)
    : null;
  /* 📓 قايمة الدفاتر — مرتبة بالأكتر مصادر، والفراغ بيظهر كمان عشان يتنظف */
  const notebookList = [...subjectNames.entries()]
    .map(([id, name]) => ({
      id,
      name,
      count:
        materials.filter((m) => materialSubjects.get(m.id) === id).length +
        lectures.filter((l) => l.subjectId === id).length,
    }))
    .sort((a, b) => b.count - a.count);
  /* جوه دفتر؟ مفيش نوتات/محادثات عامة في القايمة — بس مصادر الدفتر (نمط NotebookLM) */
  const notebookScoped = Boolean(filterSubjectId);
  /* 📂 تصنيف المصادر حسب المادة — القايمة مرتبة بالدفتر، واسم الدفتر ظاهر
     جنب كل مصدر عشان يعرف ملف بتاع إيه من أول نظرة. */
  const subjectNameOf = (subjectId: string | null | undefined): string =>
    (subjectId ? subjectNames.get(subjectId) : undefined) ?? "";
  const bySubjectThenNewest = <T,>(a: T, b: T, subjectOf: (x: T) => string, dateOf: (x: T) => string): number =>
    subjectOf(a).localeCompare(subjectOf(b), "ar") || dateOf(b).localeCompare(dateOf(a));
  const visibleMaterials = (filterSubjectId
    ? materials.filter((m) => materialSubjects.get(m.id) === filterSubjectId)
    : materials
  )
    .slice()
    .sort((a, b) => bySubjectThenNewest(a, b, (m) => subjectNameOf(materialSubjects.get(m.id)), (m) => m.createdAt));
  const visibleLectures = (filterSubjectId
    ? lectures.filter((l) => l.subjectId === filterSubjectId)
    : lectures
  )
    .slice()
    .sort((a, b) => bySubjectThenNewest(a, b, (l) => subjectNameOf(l.subjectId), (l) => l.createdAt));
  const unifiedSources: WorkspaceSource[] = [
    ...visibleMaterials.slice(0, 30).map((m) => ({
      id: `file:${m.id}`,
      kind: "file" as const,
      title: m.title,
      subtitle: [subjectNameOf(materialSubjects.get(m.id)), formatArabicDate(m.createdAt)].filter(Boolean).join(" · "),
    })),
    ...visibleLectures.slice(0, 30).map((l) => ({
      id: `lecture:${l.id}`,
      kind: "lecture" as const,
      title: l.title,
      subtitle: [subjectNameOf(l.subjectId), STATUS_LABEL[l.status] ?? l.status].filter(Boolean).join(" · "),
      href: l.subjectId ? `/lectures?subject=${l.subjectId}` : "/lectures",
    })),
    ...(notebookScoped
      ? []
      : [
          ...notebooks.map((n) => ({
            id: `note:${n.id}`,
            kind: "note" as const,
            title: n.title,
            href: `/notes/${n.id}`,
          })),
          ...chats.slice(0, 30).map((c) => ({
            id: `chat:${c.id}`,
            kind: "chat" as const,
            title: c.title,
            href: `/chat?conversation=${c.id}`,
          })),
        ]),
  ];

  /* ✦ أسئلة مقترحة من مصادرك (نمط NotebookLM) — من الموجز التلقائي لكل ملف */
  const suggestionChips = visibleMaterials
    .flatMap((m) => (m.keyQuestions ?? []).slice(0, 2).map((q) => ({ q, m })))
    .slice(0, 4);

  /* 📓 شات الدفتر — السؤال بيتجاب من مصادر الدفتر (أو المحدد / المفتوح),
     وأسماء الملفات بتتكتب للموديل صراحة عشان ميقولش "مفيش ملف محدد". */
  const sendWorkspaceMessage = async (preset?: string, confirmed = false) => {
    const q = (preset ?? draft).trim();
    if (!q || asking || estimatingTool) return;
    const contextMaterials =
      selectedMaterials.length > 0
        ? selectedMaterials
        : openMaterial
          ? [openMaterial]
          : visibleMaterials;
    if (contextMaterials.length === 0) {
      setNotice("ارفع مصدر الأول من عمود المصادر، وبعدين اسأل عليه.");
      return;
    }
    if (!confirmed) {
      setEstimatingTool(true);
      try {
        const estimate = await estimateNotebookAction("ask", contextMaterials);
        if (estimate.truncated || estimate.sourceChars > 14_000) {
          setConfirmRequest({
            title: "سؤال على مصادر الدفتر الكبيرة",
            message: formatNotebookEstimate(estimate),
            onConfirm: () => {
              setConfirmRequest(null);
              void sendWorkspaceMessage(q, true);
            },
          });
          return;
        }
      } catch (err) {
        setNotice(err instanceof Error ? err.message : "تعذّر تقييم التكلفة.");
        return;
      } finally {
        setEstimatingTool(false);
      }
    }
    setDraft("");
    setAsking(true);
    const historyPayload = messages
      .slice(-8)
      .map((m) => ({ role: m.role, content: m.content }));
    setMessages((prev) => [...prev, { role: "user", content: q, createdAt: new Date().toISOString() }]);
    try {
      const data = await requestNotebook("ask", contextMaterials, {
        question: q,
        history: historyPayload,
      });
      const answer = typeof data.answer === "string" ? data.answer : "";
      if (!answer.trim()) throw new Error("رجع رد فاضي. حاول تاني.");
      const citations = Array.isArray(data.citations) ? data.citations as NotebookCitation[] : undefined;
      const usedCitationIndices = Array.isArray(data.usedCitationIndices)
        ? data.usedCitationIndices as number[]
        : undefined;
      const retrievalMode =
        data.retrievalMode === "semantic" ||
        data.retrievalMode === "hybrid" ||
        data.retrievalMode === "keyword" ||
        data.retrievalMode === "overview"
          ? data.retrievalMode
          : undefined;
      const totalChunksScanned =
        typeof data.totalChunksScanned === "number" ? data.totalChunksScanned : undefined;
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: answer,
          model: typeof data.model === "string" ? data.model : undefined,
          sources: contextMaterials.map((material) => material.title).slice(0, 3),
          citations,
          usedCitationIndices,
          retrievalMode,
          totalChunksScanned,
          createdAt: new Date().toISOString(),
        },
      ]);
      if (typeof data.truncatedSources === "number" && data.truncatedSources > 0) {
        setNotice("بعض أجزاء المصادر الكبيرة اتقصّت بسبب سقف الشرائح.");
      }
      void refreshUsage();
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: err instanceof Error ? err.message : "حصل خطأ — حاول تاني." },
      ]);
    } finally {
      setAsking(false);
    }
  };


  /* 🎯 نطاق العمليات: اللي الطالب **حدّده** أولًا، ولّا الملف المفتوح،
     ولّا كل مصادر الدفتر — عشان «لخّص الدفتر» متلخّصش كل حاجة لو هو
     اختار ملفات معينة بس. */
  const scopeMaterials = selectedMaterials.length > 0
    ? selectedMaterials
    : openMaterial
      ? [openMaterial]
      : visibleMaterials;

  /* 🛠️ أدوات المذاكرة على مستوى الدفتر — نفس مصادر الدفتر، نفس ميزانية Groq */
  const NOTEBOOK_TOOLS = [
    { kind: "summary", emoji: "📄", label: "لخّص الدفتر" },
    { kind: "study_guide", emoji: "📘", label: "دليل مذاكرة" },
    { kind: "mindmap", emoji: "🗺️", label: "خريطة ذهنية" },
    { kind: "flashcards", emoji: "🃏", label: "كروت مراجعة" },
    { kind: "quiz", emoji: "🧪", label: "امتحان سريع" },
    { kind: "faq", emoji: "❓", label: "أسئلة شائعة" },
    { kind: "timeline", emoji: "🕒", label: "تسلسل زمني" },
    { kind: "podcast", emoji: "🎧", label: "بودكاست صوتي" },
  ] as const;

  const runNotebookTool = async (kind: (typeof NOTEBOOK_TOOLS)[number]["kind"], confirmed = false) => {
    if (toolLoading || estimatingTool) return;
    if (scopeMaterials.length === 0) { setNotice("ارفع مصادر للدفتر الأول عشان الأدوات تشتغل."); return; }
    if (!confirmed) {
      setEstimatingTool(true);
      try {
        const estimate = await estimateNotebookAction(
          kind,
          scopeMaterials,
          kind === "podcast" ? { length: podcastLength } : {},
        );
        if (kind === "podcast" || estimate.truncated) {
          setConfirmRequest({
            title: `أداة «${NOTEBOOK_TOOLS.find((tool) => tool.kind === kind)?.label}»`,
            message: formatNotebookEstimate(estimate),
            onConfirm: () => {
              setConfirmRequest(null);
              void runNotebookTool(kind, true);
            },
          });
          return;
        }
      } catch (err) {
        setNotice(err instanceof Error ? err.message : "تعذّر تقييم التكلفة.");
        return;
      } finally {
        setEstimatingTool(false);
      }
    }
    const def = NOTEBOOK_TOOLS.find((tool) => tool.kind === kind);
    setToolLoading(true);
    setNotebookResult(null);
    try {
      const data = await requestNotebook(kind, scopeMaterials, {
        ...(kind === "podcast" ? { customPrompt: customPrompt.trim(), dialect: podcastDialect, length: podcastLength } : {}),
      });
      if (kind === "podcast") {
        const script = typeof data.script === "string" ? data.script : "";
        const audio = Array.isArray(data.segments) ? data.segments as PodcastPlayerSegment[] : [];
        const cost = data.cost as { ai: number; tts: number; total: number } | undefined;
        setNotebookResult({
          kind,
          title: "🎧 بودكاست صوتي",
          text: script,
          audio,
          cost,
        });
        appendStudioArtifact({
          kind,
          title: "🎧 بودكاست صوتي",
          text: script,
          audio,
          cost,
          sourceTitles: scopeMaterials.map((m) => m.title),
        });
      } else {
        const title = def ? def.emoji + " " + def.label : "نتيجة";
        const text = typeof data.text === "string" ? data.text : "";
        setNotebookResult({
          kind,
          title,
          text,
        });
        if (text.trim()) {
          appendStudioArtifact({
            kind,
            title,
            text,
            sourceTitles: scopeMaterials.map((m) => m.title),
          });
        }
      }
      if (data.truncated) setNotice("الناتج مبني على جزء من المصادر بسبب سقف السياق.");
      void refreshUsage();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "حصل خطأ — حاول تاني.");
    } finally {
      setToolLoading(false);
    }
  };

  const saveNotebookResultAsNote = async () => {
    if (!notebookResult || toolLoading) return;
    setToolLoading(true);
    try {
      await importArtifactToNotes(notebookResult.title, [{ heading: "", body: notebookResult.text }]);
      setNotice("اتحفظ كملاحظة 📓 — تلاقيها في صفحة النوتات.");
    } catch {
      setNotice("تعذر الحفظ كملاحظة.");
    } finally {
      setToolLoading(false);
    }
  };

  /* 🖊️ الموديل بيكتب شرح منظم على سبورة الدفتر من مصادره */
  const writeOnBoard = async (confirmed = false, focusTopic?: string) => {
    if (boardWriting || estimatingTool) return;
    if (scopeMaterials.length === 0) { setNotice("ارفع مصادر للدفتر الأول عشان السبورة تشتغل."); return; }
    if (!confirmed) {
      setEstimatingTool(true);
      try {
        const estimate = await estimateNotebookAction("board", scopeMaterials);
        if (estimate.truncated) {
          setConfirmRequest({
            title: "كتابة السبورة من مصادر كبيرة",
            message: formatNotebookEstimate(estimate),
            onConfirm: () => {
              setConfirmRequest(null);
              void writeOnBoard(true, focusTopic);
            },
          });
          return;
        }
      } catch (err) {
        setNotice(err instanceof Error ? err.message : "تعذّر تقييم التكلفة.");
        return;
      } finally {
        setEstimatingTool(false);
      }
    }
    setBoardWriting(true);
    setBoardOpen(true);
    try {
      const data = await requestNotebook("board", scopeMaterials, focusTopic ? { customPrompt: focusTopic } : {});
      const answer = typeof data.text === "string" ? data.text : "";
      if (!answer.trim()) throw new Error("ما قدرناش نكتب على السبورة.");
      setBoardText((prev) => (prev.trim() ? prev + "\n\n" : "") + answer);
      if (data.truncated) setNotice("السبورة اتكتبت من جزء من المصادر بسبب سقف السياق.");
      void refreshUsage();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "حصل خطأ — حاول تاني.");
    } finally {
      setBoardWriting(false);
    }
  };

  /* ✍️ الموديل بيقترح برومبت تخصيص للأدوات على أساس مصادره الدفتر */
  const suggestCustomPrompt = async () => {
    if (promptSuggesting) return;
    if (scopeMaterials.length === 0) { setNotice("ارفع مصادر للدفتر الأول عشان نقترح تخصيص."); return; }
    setPromptSuggesting(true);
    try {
      const data = await requestNotebook("prompt", scopeMaterials);
      const answer = typeof data.text === "string" ? data.text.trim() : "";
      if (!answer) throw new Error("ما قدرنا نقترح دلوقتي.");
      setCustomPrompt(answer);
      void refreshUsage();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "حصل خطأ — حاول تاني.");
    } finally {
      setPromptSuggesting(false);
    }
  };

  if (isLoading) {
    return (
      <PageShell
        eyebrow="Workspace"
        title="مركز القيادة"
        lede="بنحمّل ملفاتك ومحاضراتك ومحادثاتك…"
        action={headerActions}
        wide
      >
        {/* الدليل بيظهر في حالة التحميل كمان — عشان يظهر فورًا أول ما
            المستخدم يفتح الصفحة، مش بعد ما البيانات تخلص. */}
        <FeatureGuide {...guides.workspace} storageKey="guide:workspace" />
        <MagiclyLoader label="بنجهّز ملفاتك ومحاضراتك…" />
        <WorkspaceCardSkeletons count={4} />
      </PageShell>
    );
  }

  return (
    <PageShell
      eyebrow="Workspace"
      title="مركز القيادة"
      lede={`أهلاً يا ${displayName} — ملفاتك ومحاضراتك ومحادثاتك في مكان واحد.`}
      action={headerActions}
      feedbackPage="workspace"
      feedbackLabel="مساحة العمل"
      wide
    >
      <FeatureGuide {...guides.workspace} storageKey="guide:workspace" />

      {notice && <DataNotice message={notice} />}

      <PathSystemBanner />

      {/* 🧠 هيكل «مركز المصادر» — ٣ أعمدة بنمط NotebookLM:
          المصادر يمين، المحتوى في الوسط، أدوات الاستوديو شمال.
          على الموبايل الأعمدة بتترص فوق بعض. */}
      <div className="grid w-full min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-[280px_minmax(0,1fr)]">
        {/* 📚 عمود المصادر (يمين) */}
        <aside className="w-full min-w-0 xl:sticky xl:top-4 xl:w-auto" aria-label="مصادري">
          {/* 📓 دفاتري — شريط الدفاتر فوق المصادر (نمط NotebookLM) */}
          <div className="sheet-card mb-2 p-2" aria-label="دفاتري">
            <p className="mb-1.5 px-1 text-[10px] font-black text-ink-soft">📓 دفاتري</p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={clearSubjectFilter}
                aria-pressed={!subjectFilter}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${!subjectFilter ? "border-transparent bg-ink text-paper-2" : "border-rule bg-paper text-ink hover:bg-paper-3"}`}
              >
                كل المصادر
              </button>
              {notebookList.map((nb) => (
                <button
                  key={nb.id}
                  type="button"
                  onClick={() => setSubjectFilter(nb.name)}
                  aria-pressed={subjectFilter === nb.name}
                  title={nb.count ? `${nb.count} مصادر` : "دفتر فاضي — ارفع فيه مصادر"}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${subjectFilter === nb.name ? "border-transparent bg-ink text-paper-2" : nb.count ? "border-rule bg-paper text-ink hover:bg-paper-3" : "border-dashed border-rule bg-paper text-ink-soft hover:bg-paper-3"}`}
                >
                  {nb.name}
                  {nb.count ? <span className="ltr-num ms-1 text-[10px] opacity-70">{nb.count}</span> : null}
                </button>
              ))}
            </div>
            <div className="mt-1.5 flex gap-1.5">
              <input
                type="text"
                value={newNotebookName}
                onChange={(e) => setNewNotebookName(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void createNotebook(); } }}
                placeholder="دفتر جديد… (مثلاً: شبكات)"
                aria-label="اسم الدفتر الجديد"
                className="min-w-0 flex-1 rounded-lg border border-rule bg-paper px-2 py-1 text-[11px] text-ink outline-none focus:border-rule-strong"
              />
              <button
                type="button"
                onClick={() => void createNotebook()}
                disabled={creatingNotebook || !newNotebookName.trim()}
                className="rounded-lg border border-rule-strong bg-paper-3 px-2 py-1 text-[11px] font-bold text-ink transition hover:bg-paper disabled:cursor-not-allowed disabled:opacity-50"
              >
                {creatingNotebook ? "…" : "＋"}
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                const unassigned = materials.filter((m) => !materialSubjects.get(m.id)).map((m) => m.id);
                void autoOrganize(unassigned.length > 0 ? unassigned : materials.map((m) => m.id));
              }}
              disabled={organizing || materials.length === 0}
              className="mt-1.5 w-full rounded-lg border border-dashed border-rule px-2 py-1 text-[11px] font-bold text-ink-soft transition hover:bg-paper-3 hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
              title="الموديل يقرأ أسماء ومحتوى ملفاتك ويصنّفها في دفاتر بأسماء مناسبة — من غير كتابة"
            >
              {organizing ? "بيرتّب…" : "✨ رتّب مصادري أوتوماتيك"}
            </button>
          </div>
          <WorkspaceSourcesPanel
            sources={unifiedSources}
            activeId={openId ? `file:${openId}` : null}
            selectedIds={selectedSourceIds}
            onToggleSelect={toggleSourceSelection}
            onOpenFile={(s) => openFile(s.id.replace(/^file:/, ""))}
            onUploadClick={() => fileInputRef.current?.click()}
            onAddOtherSource={() => setAddSourceOpen(true)}
            isUploading={isUploading}
            uploadStep={uploadStep}
            canUpload={session.status === "ready"}
          />
        </aside>

        {/* الوسط — دفتر NotebookLM: شات على مصادر الدفتر */}
        <div className="w-full min-w-0 space-y-4">
          {/* هيدر الدفتر */}
          <div className="sheet-card p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="eyebrow eyebrow-flush m-0">📓 Notebook</p>
              <h1 className="font-display font-extrabold text-xl text-ink m-0 mt-0.5 break-words">
                {subjectFilter || "كل المصادر"}
              </h1>
              <p className="text-xs text-ink-soft m-0 mt-1">
                <span className="ltr-num">{visibleMaterials.length}</span> ملف ·{" "}
                <span className="ltr-num">{visibleLectures.length}</span> محاضرة — اسأل مصادرك وإجاباتك هتتبني عليها
              </p>
              {usage ? (
                <div className="mt-2 max-w-sm" aria-label="الاستخدام والرصيد">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-ink-soft">
                    <span>
                      💳 الرصيد: <b className="text-ink ltr-num">{usage.credits ?? "…"}</b> كريدت
                    </span>
                    <span>
                      شات ٥ ساعات: <span className="ltr-num">{usage.rollingUsed}</span>/<span className="ltr-num">{usage.rollingLimit}</span>
                    </span>
                  </div>
                  <div
                    className="mt-1 h-1.5 rounded-full bg-paper-3 overflow-hidden"
                    role="progressbar"
                    aria-valuenow={usage.rollingUsed}
                    aria-valuemax={usage.rollingLimit}
                    aria-label="الحد اليومي للشات"
                  >
                    <div
                      className="h-full bg-ink transition-all"
                      style={{ width: `${Math.min(100, (usage.rollingUsed / Math.max(1, usage.rollingLimit)) * 100)}%` }}
                    />
                  </div>
                  <p className="text-[10px] text-ink-soft m-0 mt-1">
                    كل عملية AI = 1 كريدت · الباقة: {usage.tier} ·{" "}
                    <Link href="/dashboard/usage" className="underline hover:text-ink">
                      تفاصيل الاستهلاك ←
                    </Link>
                  </p>
                </div>
              ) : null}
            </div>
            {subjectFilter ? (
              <button type="button" onClick={clearSubjectFilter} className="btn btn-quiet text-xs">
                كل المصادر ✕
              </button>
            ) : null}
          </div>

          {/* شريط الأدوات على المصادر المحددة */}
          {selectedMaterials.length > 0 && (
            <div className="sheet-card p-2 flex flex-wrap items-center gap-2" role="toolbar" aria-label="أدوات على المصادر المحددة">
              <span className="tag">المحدد · <span className="ltr-num">{selectedMaterials.length}</span></span>
              <button type="button" onClick={() => void handleSummarizeSelection()} disabled={isSummarizingSelection} className="btn btn-quiet text-xs">
                {isSummarizingSelection ? "بيلخّص…" : "لخّص المحدد"}
              </button>
              <button type="button" onClick={handleAskSelection} className="btn btn-quiet text-xs">
                اسأل عن المحدد
              </button>
              <button type="button" onClick={() => setSelectedSourceIds(new Set())} className="btn btn-quiet text-xs">
                مسح التحديد ✕
              </button>
            </div>
          )}

          {/* 🛠️ أدوات المذاكرة على الدفتر */}
          {!openMaterial && visibleMaterials.length > 0 && (
            <div className="flex flex-wrap items-center gap-2" aria-label="أدوات المذاكرة للدفتر">
              <span className="text-xs font-bold text-ink-soft">🛠️ أدوات الدفتر:</span>
              {NOTEBOOK_TOOLS.map((t) => (
                <button
                  key={t.kind}
                  type="button"
                  onClick={() => void runNotebookTool(t.kind)}
                  disabled={toolLoading || estimatingTool}
                  className="rounded-full border border-rule bg-paper px-3 py-1 text-xs font-bold text-ink transition hover:bg-paper-3 disabled:opacity-50"
                >
                  {toolLoading || estimatingTool ? "…" : `${t.emoji} ${t.label}`}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setBoardOpen((v) => !v)}
                aria-pressed={boardOpen}
                className="rounded-full border border-rule bg-paper px-3 py-1 text-xs font-bold text-ink transition hover:bg-paper-3"
              >
                🖊️ السبورة
              </button>
            </div>
          )}

          {/* ✍️ تخصيص الأدوات — برومبت من الطالب أو اقتراح من الموديل */}
          {!openMaterial && visibleMaterials.length > 0 && (
            <div className="flex flex-wrap items-center gap-2" aria-label="تخصيص الأدوات">
              <span className="text-xs font-bold text-ink-soft">✍️ قبل البودكاست/العرض:</span>
              <label className="flex items-center gap-1 text-[11px] text-ink-soft">
                اللهجة
                <select
                  value={podcastDialect}
                  onChange={(event) => setPodcastDialect(event.target.value as NotebookDialect)}
                  className="rounded-full border border-rule bg-paper px-2 py-1 text-[11px] text-ink outline-none"
                  aria-label="لهجة البودكاست"
                >
                  <option value="eg">مصري</option>
                  <option value="ar">عربي</option>
                </select>
              </label>
              <label className="flex items-center gap-1 text-[11px] text-ink-soft">
                الطول
                <select
                  value={podcastLength}
                  onChange={(event) => setPodcastLength(event.target.value as PodcastLength)}
                  className="rounded-full border border-rule bg-paper px-2 py-1 text-[11px] text-ink outline-none"
                  aria-label="طول البودكاست"
                >
                  <option value="short">قصير (~دقيقة)</option>
                  <option value="medium">مفصّل (~٢–٣ دقائق)</option>
                </select>
              </label>
              <input
                type="text"
                value={customPrompt}
                onChange={(e) => setCustomPrompt(e.target.value)}
                placeholder="اكتب تخصيصك… أو خلّي الموديل يقترحه"
                aria-label="تعليمات تخصيص الأدوات"
                className="min-w-0 w-full flex-1 rounded-full border border-rule bg-paper px-3 py-1 text-xs text-ink outline-none focus:border-rule-strong sm:w-auto sm:min-w-[180px]"
              />
              <button
                type="button"
                onClick={() => void suggestCustomPrompt()}
                disabled={promptSuggesting}
                className="w-full rounded-full border border-rule bg-paper px-3 py-1 text-xs font-bold text-ink transition hover:bg-paper-3 disabled:opacity-50 sm:w-auto"
              >
                {promptSuggesting ? "…" : "✨ اقترح من الموديل"}
              </button>
            </div>
          )}

          {/* ⚠️ تأكيد التكلفة قبل العمليات الثقيلة */}
          <CostConfirm
            open={confirmRequest !== null}
            title={confirmRequest?.title ?? ""}
            message={confirmRequest?.message ?? ""}
            busy={estimatingTool || toolLoading}
            onConfirm={() => confirmRequest?.onConfirm()}
            onCancel={() => setConfirmRequest(null)}
          />

          {/* 🖊️ سبورة الدفتر التفاعلية */}
          {boardOpen && visibleMaterials.length > 0 && (
            <NotebookBoardPanel
              title={subjectFilter || "الدفتر"}
              text={boardText}
              onChangeText={setBoardText}
              drawingKey={`notebook-board-draw:${storageUserId || "anon"}:${subjectFilter || "all"}`}
              writing={boardWriting || estimatingTool}
              onAiWrite={(topic) => void writeOnBoard(false, topic)}
              onSaveAsNote={(content) => {
                void importArtifactToNotes(`سبورة ${subjectFilter || "الدفتر"}`, [{ heading: "", body: content }])
                  .then(() => setNotice("اتحفظت السبورة كملاحظة 📓 — تلاقيها في صفحة النوتات."))
                  .catch(() => setNotice("تعذر حفظ السبورة كملاحظة."));
              }}
              onClose={() => setBoardOpen(false)}
            />
          )}

          {openMaterial ? (
            /* ===== عارض مادة واحدة — نفس الوظائف القديمة ===== */
            <div className="space-y-4">
              <button onClick={closeFile} className="mono text-ink-soft hover:text-ink transition">
                → رجوع للدفتر
              </button>

              <div className="sheet-card sheet-card-live p-5 space-y-4">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="flex items-start gap-3 min-w-0">
                    <span className="text-2xl leading-none shrink-0" aria-hidden>
                      {fileIcon(openMaterial.fileType, openMaterial.title)}
                    </span>
                    <div className="min-w-0">
                      <h2 className="font-display font-extrabold text-base text-ink leading-tight break-words">
                        {openMaterial.title}
                      </h2>
                      <p className="tag mt-1">
                        <span>{formatArabicDate(openMaterial.createdAt)}</span>
                        {formatFileSize(openMaterial.fileSize) && (
                          <span className="ltr-num">{formatFileSize(openMaterial.fileSize)}</span>
                        )}
                        <span className="ltr-num">
                          {openMaterial.content.length.toLocaleString("en")} حرف
                        </span>
                      </p>
                    </div>
                  </div>

                  <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto sm:shrink-0">
                    <button onClick={() => handleAskAssistant(openMaterial)} className="btn btn-quiet text-sm">
                      اسأل المساعد
                    </button>
                    <button
                      onClick={() => handleDelete(openMaterial)}
                      className="mono text-ink-soft hover:text-redpen px-2 py-1.5 rounded-[6px] transition"
                    >
                      شيلها
                    </button>
                  </div>
                </div>
              </div>

              {/* 🛠️ أدوات الدرس جوه العارض — نفس أدوات مساحة الدرس على الملف ده */}
              <div className="flex flex-wrap items-center gap-2" aria-label="أدوات الدرس للملف">
                <button
                  type="button"
                  onClick={() => setDeckMaterialId(deckMaterialId === openMaterial.id ? null : openMaterial.id)}
                  aria-expanded={deckMaterialId === openMaterial.id}
                  className="btn btn-quiet text-xs"
                >
                  🎬 عرض تقديمي
                </button>
                <button
                  type="button"
                  onClick={() => setActionSheetId(actionSheetId === openMaterial.id ? null : openMaterial.id)}
                  aria-expanded={actionSheetId === openMaterial.id}
                  className="btn btn-quiet text-xs"
                >
                  ✨ ماذا تحب نعمل بيه؟
                </button>
                <Link
                  href={`/workspace/lesson/${openMaterial.id}`}
                  className="btn btn-quiet text-xs"
                >
                  🚀 مساحة الدرس الكاملة
                </Link>
                {/* 🎨 ربط Workspace ⇒ السبورة التعليمية: يفتح درس الملف ويولّد السبورة أوتوماتيك من محتواه */}
                <Link
                  href={`/workspace/lesson/${openMaterial.id}?whiteboard=auto`}
                  className="btn btn-marker text-xs"
                  title="يفتح درس الملف في الستوديو — والسبورة التعليمية تولّد وتشرح من محتواه فورًا"
                >
                  🎨 اشرح على السبورة
                </Link>
              </div>

              {/* 🎬 العرض التقديمي من الملف */}
              {deckMaterialId === openMaterial.id && (
                <DeckPanel materialId={openMaterial.id} onClose={() => setDeckMaterialId(null)} />
              )}

              {/* ✨ «ماذا تحب نعمل بيه؟» */}
              {actionSheetId === openMaterial.id && (
                <DocumentActionSheet
                  materialId={openMaterial.id}
                  title={openMaterial.title}
                  content={openMaterial.content}
                  fileType={openMaterial.fileType}
                  onDeck={() => setDeckMaterialId(openMaterial.id)}
                  onClose={() => setActionSheetId(null)}
                />
              )}

              {/* ---- الملخص ---- */}
              <div className="sheet-card p-5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="eyebrow eyebrow-flush">الملخص</p>
                  {!openMaterial.summary && (
                    <button onClick={handleSummarize} disabled={isSummarizing} className="btn btn-quiet text-sm transition-colors">
                      {isSummarizing ? "بيلخّص…" : "لخّصها بالمساعد"}
                    </button>
                  )}
                </div>

                {openMaterial.summary ? (
                  /* 📽️ الملخص سلايد سلايد — نفس فكرة ExplanationSlidePager من مساحة الدرس */
                  <ExplanationSlidePager
                    ariaLabel="ملخص الملف — سلايد سلايد"
                    slides={summarySlides(openMaterial.summary)}
                  />
                ) : (
                  <p className="text-xs text-ink-soft leading-relaxed">
                    لسه مفيش ملخص. لما تعمله بيتحفظ مع المادة، فمش هتستنى تاني ولا هتاخد نسخة مختلفة كل مرة.
                  </p>
                )}

                {/* ⚡ الأسئلة المفتاحية — من الموجز التلقائي فور الرفع */}
                {openMaterial.keyQuestions && openMaterial.keyQuestions.length > 0 && (
                  <div className="pt-2 border-t border-ink/10 space-y-2">
                    <p className="eyebrow eyebrow-flush">أسئلة مفتاحية — لو قادر تجاوب عليهم يبقى فاهم</p>
                    <ul className="space-y-1.5">
                      {openMaterial.keyQuestions.map((q, i) => (
                        <li key={i} className="text-xs text-ink leading-relaxed flex gap-2">
                          <span className="text-ink-soft shrink-0">{i + 1}.</span>
                          <span>{q}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* 🎧 بودكاست صوتي حقيقي من نفس مسار أدوات الدفتر */}
                <div className="pt-2 border-t border-ink/10 space-y-2">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <p className="eyebrow eyebrow-flush">البودكاست الصوتي 🎧</p>
                    {overviewSegments ? (
                      <button onClick={stopOverview} className="btn btn-quiet text-xs">إيقاف</button>
                    ) : (
                      <button onClick={() => void generateOverview()} disabled={overviewLoading || estimatingTool} className="btn btn-quiet text-xs">
                        {overviewLoading || estimatingTool ? "بيجهّز…" : "اسمعه كبودكاست"}
                      </button>
                    )}
                  </div>
                  {overviewSegments ? (
                    <PodcastPlayer segments={overviewSegments} title={openMaterial.title} cost={overviewCost} />
                  ) : (
                    <p className="text-[11px] text-ink-soft leading-relaxed">
                      حوار صوتي بين مذيع ود. سارة باللهجة اللي اخترتها — التكلفة هتظهر قبل التشغيل.
                    </p>
                  )}
                </div>
              </div>

              <div className="sheet-card p-5 space-y-3">
                <div>
                  <p className="eyebrow eyebrow-flush">تحليل الملف</p>
                  <p className="text-xs text-ink-soft mt-1">
                    تحليل النص المستخرج من الملف. في الصور، النتيجة مبنية على OCR الحالي وليست رؤية للصورة الأصلية.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {([
                    ["summarize", "تلخيص"],
                    ["extract", "استخراج"],
                    ["analyze", "تحليل"],
                    ["question", "اسأل"],
                  ] as const).map(([id, label]) => (
                    <button
                      key={id}
                      onClick={() => setFileAction(id)}
                      className={`btn text-xs transition-colors ${fileAction === id ? "btn-marker" : "btn-quiet"}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {fileAction === "question" && (
                  <input
                    value={fileQuestion}
                    onChange={(e) => setFileQuestion(e.target.value)}
                    placeholder="اكتب سؤالك عن الملف"
                    className="w-full rounded-[var(--r-sm)] border border-rule bg-paper p-2.5 text-sm outline-none"
                  />
                )}
                <button
                  onClick={() => void handleGeminiAnalysis()}
                  disabled={isGeminiAnalyzing || (fileAction === "question" && fileQuestion.trim().length < 3)}
                  className="btn btn-quiet text-sm transition-colors disabled:opacity-40"
                >
                  {isGeminiAnalyzing ? "بيحلّل…" : "حلّل بالمساعد"}
                </button>
                {fileAnalysis && (
                  <p className="whitespace-pre-wrap text-sm leading-7 border-t border-rule pt-3">{fileAnalysis}</p>
                )}
              </div>

              {/* ---- ملاحظاتك ---- */}
              <div className="sheet-card p-5 space-y-3">
                <p className="eyebrow eyebrow-flush">ملاحظاتك</p>
                <textarea
                  value={noteDraft}
                  onChange={(e) => {
                    setNoteDraft(e.target.value);
                    setNoteState("idle");
                  }}
                  rows={5}
                  placeholder="اكتب اللي فهمته، أو الأسئلة اللي لسه محتاج ترجع لها…"
                  className="field text-sm"
                />
                <div className="flex items-center gap-3">
                  <button
                    onClick={handleSaveNote}
                    disabled={noteState === "saving" || noteDraft === openMaterial.note}
                    className="btn btn-marker text-sm"
                  >
                    {noteState === "saving" ? "بيحفظ" : "احفظ الملاحظة"}
                  </button>
                  {noteState === "saved" && <span className="tag">اتحفظت</span>}
                </div>
              </div>

              {/* ---- 📄 مستكشف الصفحات + شرح صفحة بأدلة (P4) ---- */}
              {(() => {
                // ⚠️ عارض الصفحات يحتاج **document id** — خريطة documents
                //    مفتاحها material_id لكن قيمة الصف تحمل id المستند نفسه.
                const docRow = documents.get(openMaterial.id);
                return docRow ? (
                  <div id="doc-page-explorer" className="space-y-3">
                    <DocumentPageExplorer
                      key={docRow.id}
                      documentId={docRow.id}
                      title={openMaterial.title}
                      initialPage={citationJump?.sourceId === openMaterial.id ? citationJump.page : null}
                      jumpSeq={citationJump?.sourceId === openMaterial.id ? citationJump.seq : undefined}
                    />
                    {/* 🧪 امتحان ذاتي من صفحات الملف — نفس أداة الدرس */}
                    <details className="sheet-card p-5">
                      <summary className="eyebrow eyebrow-flush cursor-pointer">
                        🧪 اختبر نفسك على الملف
                      </summary>
                      <div className="mt-3">
                        <DocumentSelfQuiz
                          documentId={docRow.id}
                          onJumpToPage={() => {
                            document
                              .getElementById("doc-page-explorer")
                              ?.scrollIntoView({ behavior: "smooth", block: "start" });
                          }}
                        />
                      </div>
                    </details>
                  </div>
                ) : null;
              })()}

              {/* ---- النص المستخرج ---- */}
              <details className="sheet-card p-5">
                <summary className="eyebrow eyebrow-flush cursor-pointer">النص المستخرج</summary>
                <p className="text-[11px] text-ink-soft leading-relaxed whitespace-pre-wrap mt-3 max-h-96 overflow-y-auto">
                  {openMaterial.content}
                </p>
              </details>
            </div>
          ) : (
            /* شات الدفتر — NotebookLM */
            <div className="sheet-card flex flex-col overflow-hidden" style={{ minHeight: "55vh" }}>
              {messages.length > 0 ? (
                <div className="flex items-center justify-between border-b border-rule bg-paper-3/40 px-3 py-1.5 text-[11px]">
                  <span className="font-bold text-ink-soft">
                    💬 سجل الدفتر محفوظ تلقائيًا · <span className="ltr-num">{messages.length.toLocaleString("ar-EG")}</span> رسالة
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setMessages([]);
                      if (storageUserId) clearNotebookChat(storageUserId, subjectFilter);
                    }}
                    className="font-bold text-ink-soft hover:text-redpen transition"
                  >
                    مسح المحادثة
                  </button>
                </div>
              ) : null}
              <div className="flex-1 overflow-y-auto p-4 space-y-4" aria-live="polite">
                {messages.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center gap-3 py-10">
                    <span className="text-3xl" aria-hidden>📓</span>
                    <p className="font-display font-bold text-ink m-0">اسأل مصادرك</p>
                    <p className="text-xs text-ink-soft m-0 max-w-sm leading-relaxed">
                      {visibleMaterials.length === 0
                        ? "ارفع ملف أو محاضرة من عمود المصادر، وبعدين اسأل أي حاجة عنها."
                        : "اكتب سؤالك تحت، أو اختار سؤال مقترح من مصادرك."}
                    </p>
                    {materials.length === 0 && (
                      <button
                        type="button"
                        onClick={() => void handleSeedPlayground()}
                        disabled={isSeedingPlayground}
                        className="btn btn-quiet text-xs"
                      >
                        {isSeedingPlayground ? "بيجهز…" : "🧪 جرّب بمصدر نموذجي"}
                      </button>
                    )}
                    {suggestionChips.length > 0 && (
                      <div className="flex flex-wrap justify-center gap-2 max-w-lg">
                        {suggestionChips.map(({ q }) => (
                          <button
                            key={q}
                            type="button"
                            onClick={() => void sendWorkspaceMessage(q)}
                            className="rounded-full border border-rule bg-paper px-3 py-1 text-xs font-bold text-ink transition hover:bg-paper-3"
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    {messages.map((m, i) => (
                      <div
                        key={i}
                        className={
                          "w-full min-w-0 max-w-full break-words rounded-2xl px-3 py-2 text-sm leading-relaxed sm:w-auto sm:max-w-[85%] " +
                          (m.role === "user"
                            ? "bg-ink text-paper-2 ms-auto whitespace-pre-wrap"
                            : "bg-paper-3 text-ink border border-rule")
                        }
                      >
                        {m.role === "assistant" ? (
                          <CitedAnswer
                            content={m.content}
                            citations={m.citations}
                            usedCitationIndices={m.usedCitationIndices}
                            fallbackSources={m.sources}
                            model={m.model}
                            retrievalMode={m.retrievalMode}
                            totalChunksScanned={m.totalChunksScanned}
                            onOpenSource={(sourceId, page) => {
                              openFile(sourceId);
                              if (typeof page === "number" && page >= 1) {
                                setCitationJump((prev) => ({
                                  sourceId,
                                  page,
                                  seq: (prev?.seq ?? 0) + 1,
                                }));
                                // Small delay to let the file open, then scroll smoothly
                                const scrollPromise = new Promise((resolve) => {
                                  const timeout = setTimeout(() => {
                                    const explorer = document.getElementById("doc-page-explorer");
                                    if (explorer) {
                                      explorer.scrollIntoView({ behavior: "smooth", block: "start" });
                                    }
                                    clearTimeout(timeout);
                                    resolve(true);
                                  }, 100);
                                });
                                setTimeout(() => {
                                  // Show brief status feedback
                                  setCitationJump(prev => prev ? { ...prev, scrollId: Date.now() } : prev);
                                  setTimeout(() => setCitationJump(prev => prev ? { ...prev, scrollId: undefined } : prev), 500);
                                }, 150);
                              } else if (page === 0) {
                                // Page 1 requested, ensure we're at the top
                                setTimeout(() => {
                                  const explorer = document.getElementById("doc-page-explorer");
                                  if (explorer) explorer.scrollTo({ top: 0, behavior: "smooth" });
                                }, 50);
                              }
                            }}
                          />
                        ) : (
                          m.content
                        )}
                      </div>
                    ))}
                    {asking ? <p className="text-xs text-ink-soft m-0">ماجيكلي بيكتب…</p> : null}
                  </>
                )}
              </div>

              {selectionResult ? (
                <div className="border-t border-rule p-3 space-y-2">
                  <p className="eyebrow eyebrow-flush m-0">ملخص المحدد</p>
                  <div className="max-h-40 overflow-y-auto text-xs leading-relaxed whitespace-pre-wrap text-ink">
                    {selectionResult}
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void handleSaveSelectionAsNote()}
                      disabled={isSavingNote}
                      className="btn btn-quiet text-xs"
                    >
                      {isSavingNote ? "بيحفظ…" : "احفظه كملاحظة 📓"}
                    </button>
                    <button type="button" onClick={() => setSelectionResult("")} className="btn btn-quiet text-xs">
                      إخفاء ✕
                    </button>
                  </div>
                </div>
              ) : null}

              {notebookResult ? (
                <div className="border-t border-rule p-3 space-y-2">
                  <p className="eyebrow eyebrow-flush m-0">{notebookResult.title}</p>
                  {notebookResult.audio && notebookResult.audio.length > 0 ? (
                    <PodcastPlayer
                      segments={notebookResult.audio}
                      title={notebookResult.title}
                      cost={notebookResult.cost}
                    />
                  ) : notebookResult.kind === "mindmap" ? (
                    <NotebookMindMapView title={notebookResult.title} markdown={notebookResult.text} />
                  ) : (
                    <div className="max-h-64 overflow-y-auto text-xs leading-relaxed whitespace-pre-wrap text-ink">
                      {notebookResult.text}
                    </div>
                  )}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void saveNotebookResultAsNote()}
                      disabled={toolLoading || estimatingTool}
                      className="btn btn-quiet text-xs"
                    >
                      احفظه كملاحظة 📓
                    </button>
                    <button type="button" onClick={() => setNotebookResult(null)} className="btn btn-quiet text-xs">
                      إخفاء ✕
                    </button>
                  </div>
                </div>
              ) : null}

              <StudioArtifactsList
                artifacts={studioArtifacts}
                savingId={savingArtifactId}
                onSaveAsNote={(artifact) => {
                  setSavingArtifactId(artifact.id);
                  void importArtifactToNotes(artifact.title, [{ heading: "", body: artifact.text }])
                    .then(() => setNotice("اتحفظ كملاحظة 📓 — تلاقيها في صفحة النوتات."))
                    .catch(() => setNotice("تعذر الحفظ كملاحظة."))
                    .finally(() => setSavingArtifactId(null));
                }}
                onDelete={(id) => setStudioArtifacts((prev) => prev.filter((item) => item.id !== id))}
              />

              <form
                onSubmit={(e) => { e.preventDefault(); void sendWorkspaceMessage(); }}
                className="border-t border-rule p-3 flex flex-wrap items-center gap-2"
              >
                <input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={visibleMaterials.length ? "اسأل عن مصادرك…" : "ارفع مصدر الأول…"}
                  aria-label="سؤالك عن المصادر"
                  className="min-w-0 w-full flex-1 rounded-xl border border-rule bg-paper px-3 py-2 text-sm text-ink outline-none focus:border-rule-strong sm:w-auto"
                />
                <button type="submit" disabled={asking || estimatingTool || !draft.trim()} className="btn btn-marker w-full text-sm shrink-0 sm:w-auto">
                  {asking ? "…" : "أرسل"}
                </button>
              </form>
            </div>
          )}
        </div>

      </div>
      {addSourceOpen ? (
        <AddSourceDialog
          subjectId={filterSubjectId}
          onClose={() => setAddSourceOpen(false)}
          onUploadFile={() => fileInputRef.current?.click()}
          onImported={(material) => {
            setMaterials((prev) => [material, ...prev]);
            if (filterSubjectId) {
              setMaterialSubjects((prev) => {
                const next = new Map(prev);
                next.set(material.id, filterSubjectId);
                return next;
              });
            }
            setNotice(`تمت إضافة المصدر «${material.title}» للدفتر.`);
          }}
        />
      ) : null}
    </PageShell>
  );
}
