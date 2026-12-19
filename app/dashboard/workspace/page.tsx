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
import DocumentPageExplorer from "@/components/DocumentPageExplorer";
import DocumentSelfQuiz from "@/components/DocumentSelfQuiz";
import { ExplanationSlidePager } from "@/components/lesson/ExplanationSlidePager";
import { CostConfirm } from "@/components/ui/CostConfirm";
import { estimateNotebookAsk, estimateNotebookTool, formatCostWarning } from "@/lib/workspace-cost";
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
  /* 🎯 شريط المسار — تذكير خفيف بالمسار المختار في الأونبوردنج + رابط تغييره */
  const [pathHint, setPathHint] = useState<string | null>(null);
  const [pathKind, setPathKind] = useState<string | null>(null);
  const [pathHintClosed, setPathHintClosed] = useState(false);

  // المادة المفتوحة. null = عارض القايمة.
  const [openId, setOpenId] = useState<string | null>(null);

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

  /* ---- 🎧 النغطية الصوتية الحوارية (المرحلة 6 — نمط NotebookLM) ---- */
  type OverviewLine = { speaker: string; text: string };
  const [overviewLines, setOverviewLines] = useState<OverviewLine[] | null>(null);
  const [overviewIdx, setOverviewIdx] = useState<number | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const overviewAudioRef = useRef<HTMLAudioElement | null>(null);
  const overviewTokenRef = useRef(0);

  const stopOverview = () => {
    overviewTokenRef.current++;
    overviewAudioRef.current?.pause();
    overviewAudioRef.current = null;
    setOverviewIdx(null);
  };

  const generateOverview = async () => {
    if (!openMaterial || overviewLoading) return;
    setOverviewLoading(true);
    setNotice(null);
    setOverviewLines(null);
    setOverviewIdx(null);
    try {
      const res = await fetch("/api/workspace/audio-overview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ materialId: openMaterial.id }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setNotice(data?.error?.message || "تعذّر توليد النغطية الصوتية. حاول تاني.");
        return;
      }
      setOverviewLines(data.lines as OverviewLine[]);
    } catch {
      setNotice("حصل خطأ في الشبكة. حاول تاني.");
    } finally {
      setOverviewLoading(false);
    }
  };

  const playOverviewFrom = async (lines: OverviewLine[], start: number) => {
    const token = ++overviewTokenRef.current;
    for (let i = start; i < lines.length; i++) {
      if (overviewTokenRef.current !== token) return;
      setOverviewIdx(i);
      try {
        const res = await fetch("/api/voice/speak", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: `${lines[i].speaker}: ${lines[i].text}` }),
        });
        if (!res.ok) throw new Error("tts");
        let src: string | Blob;
        const ct = res.headers.get("content-type") || "";
        if (ct.includes("application/json")) {
          const j = (await res.json()) as { segments?: string[] };
          // Groq segments — نشغّلهم ورا بعض جوه نفس السطر.
          for (const seg of j.segments ?? []) {
            if (overviewTokenRef.current !== token) return;
            const bytes = Uint8Array.from(atob(seg), (c) => c.charCodeAt(0));
            const url = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
            await new Promise<void>((resolve) => {
              const a = new Audio(url);
              overviewAudioRef.current = a;
              a.onended = () => resolve();
              a.onerror = () => resolve();
              a.onpause = () => resolve();
              void a.play().catch(() => resolve());
            });
            URL.revokeObjectURL(url);
          }
          continue;
        } else {
          src = await res.blob();
        }
        const url = typeof src === "string" ? src : URL.createObjectURL(src);
        await new Promise<void>((resolve) => {
          const a = new Audio(url);
          overviewAudioRef.current = a;
          a.onended = () => resolve();
          a.onerror = () => resolve();
          a.onpause = () => resolve();
          void a.play().catch(() => resolve());
        });
        if (typeof src !== "string") URL.revokeObjectURL(url);
      } catch {
        if (overviewTokenRef.current !== token) return;
        setNotice("خدمة الصوت مش متاحة دلوقتي — السكريبت قدامك نصيًا.");
        return;
      }
    }
    if (overviewTokenRef.current === token) setOverviewIdx(null);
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
  /* 📓 شات الدفتر (NotebookLM) — محلي للجلسة، الإجابات مبنية على مصادر الدفتر */
  const [messages, setMessages] = useState<
    { role: "user" | "assistant"; content: string; model?: string; sources?: string[] }[]
  >([]);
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
  const [notebookResult, setNotebookResult] = useState<{ kind: string; title: string; text: string } | null>(null);
  /* 🖊️ سبورة الدفتر — الطالب يكتب عليها والموديل يكتب عليها من مصادره.
        بتتحفظ محليًا لكل دفتر على حدة. */
  const [boardOpen, setBoardOpen] = useState(false);
  const [boardText, setBoardText] = useState("");
  const [boardWriting, setBoardWriting] = useState(false);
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

  /* 🔗 ربط الدرس بمركز المصادر: ?subject=<اسم المادة> — بيفتح من أداة
     «مصادري» في ستوديو الدرس، والقايمة بتتفلتر على مادة الدرس. */
  const [subjectFilter, setSubjectFilter] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    return new URLSearchParams(window.location.search).get("subject") ?? "";
  });
  /* 🖊️ سبورة كل دفتر ليها مساحتها المحفوظة */
  const boardKey = `notebook-board:${subjectFilter || "all"}`;
  useEffect(() => {
    try { setBoardText(window.localStorage.getItem(boardKey) ?? ""); } catch { /* التخزين مقفول */ }
  }, [boardKey]);
  useEffect(() => {
    try { window.localStorage.setItem(boardKey, boardText); } catch { /* التخزين مقفول */ }
  }, [boardKey, boardText]);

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

  /* 🎯 شريط المسار — نجيب المسار المختار مرة واحدة */
  useEffect(() => {
    if (!supabase || session.status !== "ready") return;
    /* لو جاي من تحويل الداشبورد (?system=notebook) — الرسالة تظهر حتى لو اتاخدت قبلين */
    const fromDashboard = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("system") === "notebook";
    if (!fromDashboard && typeof window !== "undefined" && window.localStorage.getItem("hint:path-closed") === "1") {
      setPathHintClosed(true);
      return;
    }
    void (async () => {
      try {
        const { data } = await supabase
          .from("profiles")
          .select("learning_path")
          .eq("id", session.user.id)
          .maybeSingle();
        const lp = (data as { learning_path?: string | null } | null)?.learning_path;
        setPathKind(lp ?? null);
        if (lp === "notebook") setPathHint("نظام النوت بوك — ارفع محاضراتك واشتغل عليها بالأدوات من هنا");
        else if (lp === "lessons") setPathHint("الدروس والخطة — دروسك وخطة مذاكرتك في المركز التعليمي");
        else if (lp === "social") setPathHint("التعلّم مع الأصدقاء — المجتمع وغرف المذاكرة");
      } catch { /* بروفايل ناقص — الشريط مبيظهرش، مش مشكلة */ }
    })();
  }, [supabase, session]);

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
    setOverviewLines(null);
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
      const res = await fetch("/api/ai/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction:
            "أنت معلم خبير. لخّص المادة المبعوتة في نقاط عربية واضحة ومرتّبة: الفكرة الأساسية الأول، بعدها أهم النقاط، وفي الآخر إيه اللي المفروض المتعلّم يعرفه بعد ما يقراها. من غير حشو ومن غير مقدمات.",
          messages: [
            {
              role: "user",
              content: `المادة: ${openMaterial.title}\n\n--- المحتوى ---\n${openMaterial.content.slice(0, 6000)}\n--- نهاية المحتوى ---`,
            },
          ],
        }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const msg =
          (data?.reasonAr as string | undefined) ||
          (data?.message as string | undefined) ||
          (data?.error?.message as string | undefined) ||
          (res.status === 429
            ? "وصلت للحد الأقصى للرسائل المسموح بها في خطتك الحالية. يرجى الانتظار أو ترقية خطتك."
            : "ما قدرناش نلخّص المادة دي دلوقتي. حاول تاني.");
        setNotice(msg);
        return;
      }

      const summary: string = data?.choices?.[0]?.message?.content || "";
      if (!summary.trim()) {
        setNotice("رجع ملخص فاضي. حاول تاني.");
        return;
      }

      const { error } = await updateMaterial(supabase, openMaterial.id, { summary });
      if (error) {
        setNotice(error.message);
        return;
      }
      setMaterials((prev) => prev.map((m) => (m.id === openMaterial.id ? { ...m, summary } : m)));
    } catch (err) {
      console.error("summarize failed:", err);
      setNotice("حصل خطأ أثناء التلخيص. حاول تاني.");
    } finally {
      setIsSummarizing(false);
    }
  };

  const handleGeminiAnalysis = async () => {
    if (!openMaterial || isGeminiAnalyzing || (fileAction === "question" && fileQuestion.trim().length < 3)) return;
    setIsGeminiAnalyzing(true);
    setNotice(null);
    try {
      const res = await fetch("/api/ai/file-analysis", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          materialId: openMaterial.id,
          action: fileAction,
          question: fileQuestion,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error?.message || "تعذّر تحليل الملف.");
      setFileAnalysis(data?.result || "");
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
    <div className="flex flex-wrap items-center gap-2">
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
     التلخيص بيمر على /api/ai/generate بمحتوى مدمج من المصادر،
     والسؤال بيبعت المحدد للشات الموحد بسياقه. */
  const selectedMaterials = selectedWorkspaceMaterials(materials, selectedSourceIds);

  const handleSummarizeSelection = async () => {
    if (selectedMaterials.length === 0 || isSummarizingSelection) return;
    setIsSummarizingSelection(true);
    setSelectionResult("");
    setNotice(null);
    try {
      const combined = selectedMaterials
        .map((m) => `### ${m.title}\n${m.content.slice(0, 3000)}`)
        .join("\n\n")
        .slice(0, 12000);
      const res = await fetch("/api/ai/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction:
            "أنت معلم خبير. لخّص المصادر المبعوتة مع بعض في نقاط عربية واضحة ومرتّبة: الفكرة الأساسية، أهم النقاط من كل مصدر، والروابط بينهم، وفي الآخر إيه المفروض المتعلّم يعرفه. من غير حشو ومن غير مقدمات.",
          messages: [
            {
              role: "user",
              content: `عدد المصادر: ${selectedMaterials.length}\n\n--- المصادر ---\n${combined}\n--- نهاية المصادر ---`,
            },
          ],
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const msg =
          (data?.reasonAr as string | undefined) ||
          (data?.message as string | undefined) ||
          (data?.error?.message as string | undefined) ||
          (res.status === 429
            ? "وصلت للحد الأقصى للرسائل في خطتك الحالية. جرّب بعدين."
            : "ما قدرناش نلخّص المحدد دلوقتي. حاول تاني.");
        setNotice(msg);
        return;
      }
      const summary: string = data?.choices?.[0]?.message?.content || "";
      setSelectionResult(summary.trim() || "رجع ملخص فاضي. حاول تاني.");
    } catch (err) {
      console.error("summarize selection failed:", err);
      setNotice("حصل خطأ أثناء التلخيص. حاول تاني.");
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
    const combined = selectedMaterials
      .map((m) => `### ${m.title}\n${m.content.slice(0, 1500)}`)
      .join("\n\n");
    const params = new URLSearchParams();
    params.set("subject", `أسئلة على: ${selectedMaterials.map((m) => m.title).join("، ")}`.slice(0, 120));
    params.set("content", combined.slice(0, 4000));
    router.push(`/chat?${params.toString()}`);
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
    if (!q || asking) return;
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
    /* ⚠️ ملف كبير؟ تقييم التكلفة + تأكيد الطالب قبل أي طلب */
    if (!confirmed) {
      const est = estimateNotebookAsk(contextMaterials);
      if (est.needsConfirmation) {
        setConfirmRequest({
          title: "سؤال على مصادر الدفتر الكبيرة",
          message: formatCostWarning(est),
          onConfirm: () => {
            setConfirmRequest(null);
            void sendWorkspaceMessage(q, true);
          },
        });
        return;
      }
    }
    setDraft("");
    setAsking(true);
    setMessages((prev) => [...prev, { role: "user", content: q }]);
    try {
      const names = contextMaterials.map((m) => m.title);
      const single = contextMaterials.length === 1;
      const totalChars = contextMaterials.reduce((s, m) => s + m.content.length, 0);
      /* 📄 الملفات الكبيرة (>14k حرف) بتروح لـ /api/ai/notebook-ask:
            السيرفر بيقطّعها شرائح آمنة ويجبّها عبر نظام الـ fallback،
            وكريدت واحد للعملية كلها. والصغيرة بتيجي على /api/ai/generate عادي. */
      const useChunked = totalChars > 14000;
      const res = await fetch(useChunked ? "/api/ai/notebook-ask" : "/api/ai/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: useChunked
          ? JSON.stringify({
              question: q,
              sources: contextMaterials.map((m) => ({ title: m.title, content: m.content })),
            })
          : JSON.stringify({
              systemInstruction:
                "أنت مساعد ماجيكلي جوه دفتر NotebookLM. " +
                "الملفات المتاحة للسؤال عنها **بالاسم**: " + names.join("، ") + ". " +
                (single
                  ? "الملف المحدد حاليًا هو «" + names[0] + "» — أجب على سؤاله منه بالتحديد. "
                  : "لو سؤال الطالب بيحدد ملف باسمه، أجب على الملف ده بالظبط. ") +
                "أجب من المحتوى المرفق فقط — من غير معلومات خارجية، واذكر اسم المصدر في الآخر.",
              messages: [
                {
                  role: "user",
                  content:
                    "سؤال الطالب: " + q + "\n\n--- مصادر الدفتر ---\n" +
                    contextMaterials.map((m) => "### " + m.title + "\n" + m.content.slice(0, single ? 12000 : 4000)).join("\n\n") +
                    "\n--- نهاية المصادر ---",
                },
              ],
            }),
      });
      const data = await res.json().catch(() => null);
      const answer = (useChunked
        ? data?.answer
        : data?.choices?.[0]?.message?.content || "") as string;
      if (!res.ok || !answer || !answer.trim()) {
        const status = data?.error?.providerStatus as number | undefined;
        throw new Error(
          (data?.error?.message as string | undefined) ||
            (status
              ? "المزود ردّ بـ " + status + " — كوتة أو حجم طلب، جرّب بعد شوية."
              : res.status === 429
                ? "وصلت للحد الأقصى في خطتك الحالية — جرّب بعدين."
                : "ما قدرناش نجاوبك دلوقتي."),
        );
      }
      const chunksNote =
        useChunked && typeof data?.chunks === "number" && data.chunks > 1
          ? "\n\n— تم التجاوب على " + data.chunks + " شرائح من ملفاتك عبر الموديلات البديلة —"
          : "";
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: answer + chunksNote,
          model: typeof data?.model === "string" ? data.model : undefined,
          sources: names.slice(0, 3),
        },
      ]);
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
    { kind: "flashcards", emoji: "🃏", label: "كروت مراجعة" },
    { kind: "quiz", emoji: "🧪", label: "امتحان سريع" },
    { kind: "podcast", emoji: "🎧", label: "سكريبت بودكاست" },
  ] as const;

  const runNotebookTool = async (kind: (typeof NOTEBOOK_TOOLS)[number]["kind"], confirmed = false) => {
    if (toolLoading) return;
    if (scopeMaterials.length === 0) { setNotice("ارفع مصادر للدفتر الأول عشان الأدوات تشتغل."); return; }
    /* ⚠️ تقييم التكلفة وتأكيد الطالب قبل التشغيل على مصادر كبيرة */
    if (!confirmed) {
      const est = estimateNotebookTool(scopeMaterials, kind === "podcast" ? { ttsScriptChars: 1500 } : undefined);
      if (est.needsConfirmation) {
        setConfirmRequest({
          title: `أداة «${NOTEBOOK_TOOLS.find((t) => t.kind === kind)?.label}» على مصادر كبيرة`,
          message:
            `مصادر الدفتر كبيرة (${est.totalChars.toLocaleString("ar-EG")} حرف) ⇒ الأداة هتبعت ~${est.approxPromptTokens.toLocaleString("ar-EG")} توكن برومبت، ` +
            `التكلفة ≈ ${est.credits} كريدت${est.ttsCredits ? ` (منها ${est.ttsCredits} كريدت لصوت البودكاست)` : ""}.`,
          onConfirm: () => {
            setConfirmRequest(null);
            void runNotebookTool(kind, true);
          },
        });
        return;
      }
    }
    const def = NOTEBOOK_TOOLS.find((t) => t.kind === kind);
    setToolLoading(true);
    setNotebookResult(null);
    try {
      const perFile = 4000;
      const totalCap = 16000;
      let used = 0;
      const sections = scopeMaterials.map((m) => {
        const take = Math.min(m.content.length, perFile, Math.max(0, totalCap - used));
        used += take;
        return "### " + m.title + "\n" + m.content.slice(0, take);
      });
      const INSTRUCTIONS: Record<string, string> = {
        summary: "لخّص مصادر الدفتر دي في نقاط عربية مرتبة: الفكرة الأساسية لكل مصدر، أهم النقاط، والروابط بينها. من غير حشو.",
        flashcards: "حوّل مصادر الدفتر دي لكروت مراجعة: سؤال على اليمين وإجابة قصيرة على الشمال. 10 كروت على الأقل، بصيغة: السؤال؟\nالإجابة.",
        quiz: "اعمل امتحان سريع من مصادر الدفتر: 5 أسئلة اختيار من متعدد (أ/ب/ج/د)، وكل سؤال تحته الإجابة الصحيحة مع explaining بسيط.",
        podcast: "اكتب سكريبت بودكاست قصير (حوار بين مذيع ود. سارة) بيلخّص مصادر الدفتر ويشرح أهم النقاط بأمثلة — 15 سطر تقريبًا.",
      };
      const res = await fetch("/api/ai/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction:
            INSTRUCTIONS[kind] +
            /* ✍️ تخصيص الطالب/الموديل — بيتطبق على البودكاست والعرض قبل التوليد */
            (kind === "podcast" && customPrompt.trim()
              ? " تعليمات التخصيص المطلوبة: " + customPrompt.trim()
              : "") +
            " أجب من المحتوى المرفق فقط.",
          messages: [
            { role: "user", content: "--- مصادر الدفتر ---\n" + sections.join("\n\n") + "\n--- نهاية المصادر ---" },
          ],
        }),
      });
      const data = await res.json().catch(() => null);
      const answer = (data?.choices?.[0]?.message?.content || "") as string;
      if (!res.ok || !answer.trim()) {
        const status = data?.error?.providerStatus as number | undefined;
        throw new Error(
          (data?.error?.message as string | undefined) ||
            (status ? "المزود ردّ بـ " + status + " — كوتة أو حجم طلب، جرّب بعد شوية." : "ما قدرناش نجهّز الأداة دلوقتي."),
        );
      }
      setNotebookResult({ kind, title: def ? def.emoji + " " + def.label : "نتيجة", text: answer });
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
  const writeOnBoard = async (confirmed = false) => {
    if (boardWriting) return;
    if (scopeMaterials.length === 0) { setNotice("ارفع مصادر للدفتر الأول عشان السبورة تشتغل."); return; }
    /* ⚠️ تقييم التكلفة وتأكيد الطالب قبل الكتابة على مصادر كبيرة */
    if (!confirmed) {
      const est = estimateNotebookTool(scopeMaterials);
      if (est.needsConfirmation) {
        setConfirmRequest({
          title: "كتابة السبورة من مصادر كبيرة",
          message:
            `مصادر الدفتر كبيرة (${est.totalChars.toLocaleString("ar-EG")} حرف) ⇒ الكتابة هتبعت ~${est.approxPromptTokens.toLocaleString("ar-EG")} توكن برومبت، ` +
            `التكلفة ≈ ${est.credits} كريدت.`,
          onConfirm: () => {
            setConfirmRequest(null);
            void writeOnBoard(true);
          },
        });
        return;
      }
    }
    setBoardWriting(true);
    try {
      const sections = scopeMaterials
        .map((m) => "### " + m.title + "\n" + m.content.slice(0, 4000))
        .join("\n\n")
        .slice(0, 16000);
      const res = await fetch("/api/ai/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction:
            "اكتب شرح منظم على سبورة الدفتر من مصادره: عناوين فرعية قصيرة ونقاط واضحة بالعربية. " +
            "اكتب مباشرة المحتوى اللي هيتحط على السبورة — من غير مقدمات أو «فيما يلي».",
          messages: [
            { role: "user", content: "--- مصادر الدفتر ---\n" + sections + "\n--- نهاية المصادر ---" },
          ],
        }),
      });
      const data = await res.json().catch(() => null);
      const answer = (data?.choices?.[0]?.message?.content || "") as string;
      if (!res.ok || !answer.trim()) {
        throw new Error((data?.error?.message as string | undefined) || "ما قدرناش نكتب على السبورة.");
      }
      setBoardText((prev) => (prev.trim() ? prev + "\n\n" : "") + answer);
      setBoardOpen(true);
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
      const sections = scopeMaterials
        .map((m) => "### " + m.title + "\n" + m.content.slice(0, 2000))
        .join("\n\n")
        .slice(0, 10000);
      const res = await fetch("/api/ai/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction:
            "بناءً على مصادر الدفتر دي، اقترح **جملة تعليمات قصيرة** لتخصيص بودكاست/فيديو منها " +
            "(مثال: «ركز على الأساسيات للي بيبدأ من الصفر» أو «اشرح بأمثلة عملية من الحياة»). " +
            "رد بالجملة المقترحة بس — من غير شرح.",
          messages: [
            { role: "user", content: "--- مصادر الدفتر ---\n" + sections + "\n--- نهاية المصادر ---" },
          ],
        }),
      });
      const data = await res.json().catch(() => null);
      const answer = (data?.choices?.[0]?.message?.content || "") as string;
      if (!res.ok || !answer.trim()) throw new Error("ما قدرنا نقترح دلوقتي.");
      setCustomPrompt(answer.trim());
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
    >
      <FeatureGuide {...guides.workspace} storageKey="guide:workspace" />

      {notice && <DataNotice message={notice} />}

      {pathHint && !pathHintClosed && (
        <div
          className="flex items-center gap-2 rounded-xl border px-3 py-2 text-xs"
          style={{ borderColor: "var(--line, rgba(255,255,255,.12))", background: "rgba(245,158,11,.06)" }}
          role="status"
        >
          <span aria-hidden>🎯</span>
          <span className="flex-1 text-ink-soft">
            {pathKind === "notebook" ? (
              <>
                إنت في <b className="text-ink">نظام النوت بوك 📓</b> — دي صفحتك الرئيسية. لو عايز **الدروس والمواد وباقي مميزات ماجيكلي**،{" "}
                <Link href="/onboarding?edit=1" className="underline hover:text-ink font-bold">
                  حوّل لنظام الدروس 📚
                </Link>
              </>
            ) : (
              <>
                مسارك: {pathHint} —{" "}
                <Link href="/dashboard/settings" className="underline hover:text-ink">
                  غيّره من الإعدادات
                </Link>
              </>
            )}
          </span>
          <button
            type="button"
            aria-label="إخفاء شريط المسار"
            className="text-ink-soft hover:text-ink"
            style={{ background: "none", border: 0, cursor: "pointer", font: "inherit", padding: "0 4px" }}
            onClick={() => {
              setPathHintClosed(true);
              try { window.localStorage.setItem("hint:path-closed", "1"); } catch {}
            }}
          >
            ✕
          </button>
        </div>
      )}

      {/* 🧠 هيكل «مركز المصادر» — ٣ أعمدة بنمط NotebookLM:
          المصادر يمين، المحتوى في الوسط، أدوات الاستوديو شمال.
          على الموبايل الأعمدة بتترص فوق بعض. */}
      <div className="grid items-start gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
        {/* 📚 عمود المصادر (يمين) */}
        <aside className="lg:sticky lg:top-4" aria-label="مصادري">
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
            isUploading={isUploading}
            uploadStep={uploadStep}
            canUpload={session.status === "ready"}
          />
        </aside>

        {/* الوسط — دفتر NotebookLM: شات على مصادر الدفتر */}
        <div className="min-w-0 space-y-4">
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
                  disabled={toolLoading}
                  className="rounded-full border border-rule bg-paper px-3 py-1 text-xs font-bold text-ink transition hover:bg-paper-3 disabled:opacity-50"
                >
                  {toolLoading ? "…" : `${t.emoji} ${t.label}`}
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
              <input
                type="text"
                value={customPrompt}
                onChange={(e) => setCustomPrompt(e.target.value)}
                placeholder="اكتب تخصيصك… أو خلّي الموديل يقترحه"
                aria-label="تعليمات تخصيص الأدوات"
                className="min-w-[180px] flex-1 rounded-full border border-rule bg-paper px-3 py-1 text-xs text-ink outline-none focus:border-rule-strong"
              />
              <button
                type="button"
                onClick={() => void suggestCustomPrompt()}
                disabled={promptSuggesting}
                className="rounded-full border border-rule bg-paper px-3 py-1 text-xs font-bold text-ink transition hover:bg-paper-3 disabled:opacity-50"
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
            onConfirm={() => confirmRequest?.onConfirm()}
            onCancel={() => setConfirmRequest(null)}
          />

          {/* 🖊️ سبورة الدفتر */}
          {boardOpen && !openMaterial && (
            <div className="sheet-card p-4 space-y-3" aria-label="سبورة الدفتر">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="eyebrow eyebrow-flush m-0">🖊️ سبورة {subjectFilter || "الدفتر"}</p>
                <div className="flex gap-2">
                  <button type="button" onClick={() => void writeOnBoard()} disabled={boardWriting} className="btn btn-quiet text-xs">
                    {boardWriting ? "بيكتب…" : "✨ اكتبها الموديل"}
                  </button>
                  <button type="button" onClick={() => setBoardText("")} className="btn btn-quiet text-xs">مسح</button>
                  <button type="button" onClick={() => setBoardOpen(false)} className="btn btn-quiet text-xs" aria-label="إقفال السبورة">✕</button>
                </div>
              </div>
              <textarea
                value={boardText}
                onChange={(e) => setBoardText(e.target.value)}
                rows={8}
                placeholder="اكتب ملاحظاتك هنا… أو دوس «اكتبها الموديل» وهيكتبلك شرح الدفتر على السبورة."
                aria-label="محتوى سبورة الدفتر"
                className="field text-sm w-full"
              />
              <p className="text-[10px] text-ink-soft m-0">السبورة بتتحفظ تلقائيًا على جهازك — كل دفتر ليها سبورة.</p>
            </div>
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

                  <div className="flex items-center gap-2 shrink-0">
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

                {/* 🎧 النغطية الصوتية الحوارية — بودكاست قصير من مذاكرك (المرحلة 6) */}
                <div className="pt-2 border-t border-ink/10 space-y-2">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <p className="eyebrow eyebrow-flush">النغطية الصوتية 🎧</p>
                    {overviewLines ? (
                      <button onClick={stopOverview} className="btn btn-quiet text-xs">
                        إيقاف
                      </button>
                    ) : (
                      <button onClick={generateOverview} disabled={overviewLoading} className="btn btn-quiet text-xs">
                        {overviewLoading ? "بيكتب السكريبت…" : "اسمعها كأنها بودكاست"}
                      </button>
                    )}
                  </div>

                  {overviewLines && (
                    <div className="rounded-xl border border-rule bg-paper-3/40 p-3 space-y-2 max-h-72 overflow-y-auto">
                      {overviewLines.map((line, i) => (
                        <div
                          key={i}
                          className={`text-xs leading-relaxed rounded-lg px-2.5 py-1.5 transition ${
                            overviewIdx === i
                              ? "bg-[var(--panel-tint)] font-semibold text-ink"
                              : "text-ink-soft"
                          }`}
                        >
                          <span className="font-bold">{line.speaker}:</span> {line.text}
                        </div>
                      ))}
                      {overviewIdx === null && (
                        <button onClick={() => void playOverviewFrom(overviewLines, 0)} className="btn btn-marker text-xs mt-1">
                          ▶️ شغّل من الأول
                        </button>
                      )}
                    </div>
                  )}
                  {!overviewLines && (
                    <p className="text-[11px] text-ink-soft leading-relaxed">
                      حوار قصير بين مذيع ود. سارة بيلخصو ملفك وبيشرحوه بأمثلة — اسمعه وأنت ماشي. (كريدت واحد)
                    </p>
                  )}
                </div>
              </div>

              <div className="sheet-card p-5 space-y-3">
                <div>
                  <p className="eyebrow eyebrow-flush">Gemini analysis</p>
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
                  {isGeminiAnalyzing ? "بيحلّل…" : "حلّل بـ Gemini"}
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
                          "max-w-[85%] rounded-2xl px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap " +
                          (m.role === "user"
                            ? "bg-ink text-paper-2 ms-auto"
                            : "bg-paper-3 text-ink border border-rule")
                        }
                      >
                        {m.content}
                        {m.role === "assistant" && (m.sources?.length || m.model) ? (
                          <p className="mt-1.5 pt-1.5 border-t border-rule/60 text-[10px] text-ink-soft m-0">
                            {m.sources?.length ? `من: ${m.sources.join("، ")}` : null}
                            {m.model ? ` · ⚡ ${m.model}` : null}
                          </p>
                        ) : null}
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
                  <div className="max-h-64 overflow-y-auto text-xs leading-relaxed whitespace-pre-wrap text-ink">
                    {notebookResult.text}
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void saveNotebookResultAsNote()}
                      disabled={toolLoading}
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

              <form
                onSubmit={(e) => { e.preventDefault(); void sendWorkspaceMessage(); }}
                className="border-t border-rule p-3 flex items-center gap-2"
              >
                <input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={visibleMaterials.length ? "اسأل عن مصادرك…" : "ارفع مصدر الأول…"}
                  aria-label="سؤالك عن المصادر"
                  className="min-w-0 flex-1 rounded-xl border border-rule bg-paper px-3 py-2 text-sm text-ink outline-none focus:border-rule-strong"
                />
                <button type="submit" disabled={asking || !draft.trim()} className="btn btn-marker text-sm shrink-0">
                  {asking ? "…" : "أرسل"}
                </button>
              </form>
            </div>
          )}
        </div>

      </div>
    </PageShell>
  );
}
