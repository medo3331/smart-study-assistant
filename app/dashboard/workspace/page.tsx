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

  /* 🔗 ربط الدرس بمركز المصادر: ?subject=<اسم المادة> — بيفتح من أداة
     «مصادري» في ستوديو الدرس، والقايمة بتتفلتر على مادة الدرس. */
  const [subjectFilter, setSubjectFilter] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    return new URLSearchParams(window.location.search).get("subject") ?? "";
  });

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
    if (typeof window !== "undefined" && window.localStorage.getItem("hint:path-closed") === "1") {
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
  const selectedMaterials = materials.filter((m) => selectedSourceIds.has(m.id));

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
  const visibleMaterials = filterSubjectId
    ? materials.filter((m) => materialSubjects.get(m.id) === filterSubjectId)
    : materials;
  const visibleLectures = filterSubjectId
    ? lectures.filter((l) => l.subjectId === filterSubjectId)
    : lectures;
  const unifiedSources: WorkspaceSource[] = [
    ...visibleMaterials.slice(0, 30).map((m) => ({
      id: `file:${m.id}`,
      kind: "file" as const,
      title: m.title,
      subtitle: formatArabicDate(m.createdAt),
    })),
    ...visibleLectures.slice(0, 30).map((l) => ({
      id: `lecture:${l.id}`,
      kind: "lecture" as const,
      title: l.title,
      subtitle: STATUS_LABEL[l.status] ?? l.status,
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
            مسارك: {pathHint} —{" "}
            <Link href="/dashboard/settings" className="underline hover:text-ink">
              غيّره من الإعدادات
            </Link>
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
      <div className="grid items-start gap-4 lg:grid-cols-[250px_minmax(0,1fr)_205px]">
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

        {/* الوسط — المحتوى الحالي زي ما هو */}
        <div className="min-w-0 space-y-4">
          {/* 🔗 فلتر مادة الدرس — جاي من أداة «مصادري» في ستوديو الدرس */}
          {subjectFilter ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="tag">
                📓 جوه دفتر: <span className="font-bold">{subjectFilter}</span>
              </span>
              <button type="button" onClick={clearSubjectFilter} className="btn btn-quiet text-xs">
                كل المصادر ✕
              </button>
            </div>
          ) : null}

          {/* ✦ أسئلة مقترحة من المصادر — ضغطة واحدة تفتح الشات عليها */}
          {suggestionChips.length > 0 && !openId ? (
            <div className="flex flex-wrap items-center gap-2" role="list" aria-label="أسئلة مقترحة">
              <span className="text-xs font-bold text-ink-soft">اسأل مصادرك:</span>
              {suggestionChips.map(({ q, m }) => (
                <button
                  key={`${m.id}:${q}`}
                  type="button"
                  role="listitem"
                  onClick={() => router.push(`/chat?subject=${encodeURIComponent(q)}&content=${encodeURIComponent(m.content.slice(0, 4000))}`)}
                  className="rounded-full border border-rule bg-paper px-3 py-1 text-xs font-bold text-ink transition hover:bg-paper-3"
                >
                  {q}
                </button>
              ))}
            </div>
          ) : null}


      {/* ملخص سريع */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-3" aria-label="ملخص مساحة العمل">
        {TAB_META.map(({ id, label, icon: Icon }) => {
          const count = id === "chats" ? chatCount : id === "lectures" ? lectureCount : totalFiles;
          return (
            <button
              key={id}
              type="button"
              onClick={() => changeTab(id)}
              aria-pressed={tab === id}
              className={`sheet-card p-4 text-right transition hover:bg-paper-3 ${
                tab === id ? "sheet-card-live" : ""
              }`}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-ink-soft">
                  <Icon size={17} aria-hidden />
                  <span className="text-xs font-bold">{label}</span>
                </span>
                <span className="font-display font-extrabold text-2xl text-ink ltr-num">
                  {count.toLocaleString("ar-EG")}
                </span>
              </span>
            </button>
          );
        })}
      </section>

      {/* لمحة سريعة بدون أي استدعاء AI */}
      {insight && (
        <section className="sheet-card p-4 flex flex-wrap items-center gap-3">
          <span className="w-9 h-9 shrink-0 rounded-full bg-paper-3 border border-rule flex items-center justify-center text-ink-soft">
            <Sparkles size={16} aria-hidden />
          </span>
          <p className="text-sm text-ink flex-1 min-w-0 m-0">{insight.text}</p>
          <button type="button" onClick={() => changeTab(insight.tab)} className="btn btn-quiet text-xs">
            افتح
          </button>
        </section>
      )}

      {/* التابات */}
      <div
        role="tablist"
        aria-label="أقسام مساحة العمل"
        className="flex flex-wrap items-center gap-1 bg-paper border border-rule p-1 rounded-[var(--r-sm)]"
      >
        {TAB_META.map(({ id, label, icon: Icon }) => {
          const count = id === "chats" ? chatCount : id === "lectures" ? lectureCount : totalFiles;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              id={`workspace-tab-${id}`}
              aria-selected={tab === id}
              aria-controls={tab === id ? `workspace-panel-${id}` : undefined}
              onClick={() => changeTab(id)}
              className={`flex-1 min-w-[7rem] inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-[6px] text-sm font-semibold transition ${
                tab === id ? "bg-ink text-paper-2" : "text-ink-soft hover:text-ink hover:bg-paper-3"
              }`}
            >
              <Icon size={15} aria-hidden />
              <span>{label}</span>
              <span className={`mono text-[10px] ${tab === id ? "text-paper-2/70" : "text-ink-soft/70"}`}>
                {count.toLocaleString("ar-EG")}
              </span>
            </button>
          );
        })}
      </div>

      {/* ================= المحادثات ================= */}
      {tab === "chats" && (
        <section
          id="workspace-panel-chats"
          role="tabpanel"
          aria-labelledby="workspace-tab-chats"
          className="space-y-3"
        >
          {chats.length === 0 ? (
            <EmptyState
              icon="💬"
              title="مفيش محادثات لسه"
              body="ابدأ محادثة مع المعلم الذكي، وهتلاقي كل محادثاتك محفوظة هنا."
              action={
                <Link href="/chat" className="btn btn-marker text-sm">
                  محادثة جديدة
                </Link>
              }
            />
          ) : (
            <div className="grid gap-3">
              {chats.map((chat) => (
                <Link
                  key={chat.id}
                  href={`/chat?conversation=${chat.id}`}
                  className="sheet-card p-4 block text-right transition hover:bg-paper-3 card-interactive"
                >
                  <div className="flex items-start gap-3">
                    <span className="w-9 h-9 shrink-0 rounded-full bg-paper-3 border border-rule flex items-center justify-center text-ink-soft">
                      <MessageCircle size={16} aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-bold text-ink truncate m-0">{chat.title}</h3>
                        <span className="text-[11px] text-ink-soft shrink-0 inline-flex items-center gap-1">
                          <Clock size={11} aria-hidden />
                          {formatRelativeTime(chat.updatedAt)}
                        </span>
                      </div>
                      <p className="text-xs text-ink-soft leading-relaxed mt-1 mb-0 line-clamp-2">
                        {chat.lastMessage || "محادثة جديدة"}
                      </p>
                      <span className="tag tag-quiet mt-2 inline-flex">
                        {chat.messageCount.toLocaleString("ar-EG")} رسالة
                      </span>
                    </div>
                    <ChevronLeft size={16} className="text-ink-soft shrink-0 mt-1" aria-hidden />
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>
      )}

      {/* ================= التسجيلات الصوتية ================= */}
      {tab === "lectures" && (
        <section
          id="workspace-panel-lectures"
          role="tabpanel"
          aria-labelledby="workspace-tab-lectures"
          className="space-y-3"
        >
          {lectures.length === 0 ? (
            <EmptyState
              icon="🎙️"
              title="مفيش تسجيلات صوتية لسه"
              body="ارفع تسجيل محاضرة أو ملف صوتي، وهتلاقي التفريغ وكل تسجيلاتك هنا."
              action={
                <Link href="/lecture-transcription" className="btn btn-marker text-sm">
                  تسجيل جديد
                </Link>
              }
            />
          ) : (
            <div className="space-y-6">
              {lectureGroups.map((group) => (
                <div key={group.key}>
                  {lecturesGrouped && (
                    <p className="eyebrow mb-3">
                      {group.label} · <span className="ltr-num">{group.items.length}</span>
                    </p>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {group.items.map((lecture) => (
                <div
                  key={lecture.id}
                  className="sheet-card p-4 space-y-3"
                >
                  {renamingId === lecture.id ? (
                    /* ✏️ وضع إعادة التسمية */
                    <div className="flex items-center gap-2">
                      <input
                        autoFocus
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void commitRename("lecture", lecture.id);
                          if (e.key === "Escape") cancelRename();
                        }}
                        aria-label="اسم المحاضرة"
                        className="field py-1.5 text-sm font-bold flex-1"
                        disabled={isRenaming}
                      />
                      <button
                        onClick={() => void commitRename("lecture", lecture.id)}
                        disabled={isRenaming}
                        className="btn btn-marker text-xs px-2.5 py-1.5 shrink-0"
                        title="حفظ الاسم"
                      >
                        ✓
                      </button>
                      <button onClick={cancelRename} className="btn btn-quiet text-xs px-2 py-1.5 shrink-0" title="إلغاء">
                        ✕
                      </button>
                    </div>
                  ) : (
                  <Link
                    href={`/workspace/lesson/${lecture.id}`}
                    className="block text-right"
                  >
                  <div className="flex items-start gap-3">
                    <span className="w-10 h-10 shrink-0 rounded-[var(--r-sm)] bg-paper-3 border border-rule flex items-center justify-center text-ink-soft">
                      <Mic size={17} aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-bold text-ink break-words m-0">{lecture.title}</h3>
                        <span className="tag tag-quiet shrink-0">
                          {STATUS_LABEL[lecture.status] ?? lecture.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-ink-soft mt-1 mb-0 flex flex-wrap items-center gap-2">
                        <span>{formatArabicDate(lecture.createdAt)}</span>
                        <span>·</span>
                        <span>{SOURCE_LABEL[lecture.sourceType] ?? lecture.sourceType}</span>
                        {lecture.durationSeconds ? (
                          <>
                            <span>·</span>
                            <span className="ltr-num">{formatDuration(lecture.durationSeconds)}</span>
                          </>
                        ) : null}
                      </p>
                      <span className="inline-flex items-center gap-1 text-[11px] text-ink-soft mt-2">
                        <CheckCircle2 size={12} aria-hidden />
                        افتح مساحة الدرس 🚀
                      </span>
                    </div>
                  </div>
                  </Link>
                  )}
                  <div className="flex flex-wrap items-center justify-end gap-2 border-t border-rule pt-2">
                    {/* 💬 اسأل عن المحاضرة — شات مربوط بالمحاضرة دي بس (المرحلة 3) */}
                    <Link
                      href={`/chat?lectureId=${lecture.id}&q=${encodeURIComponent(`اشرحلي المحاضرة «${lecture.title}» — ابدأ بأهم النقاط`)}`}
                      className="btn btn-quiet text-xs px-3 py-1.5"
                    >
                      💬 اسأل عنها
                    </Link>
                    {/* 🎧 أدوات التفريغ والمراجعة — ستوديو المحاضرة في صفحة التسجيلات */}
                    <Link
                      href={lecture.subjectId ? `/lectures?subject=${lecture.subjectId}` : "/lectures"}
                      className="btn btn-quiet text-xs px-3 py-1.5"
                    >
                      🎧 أدوات التفريغ
                    </Link>
                    <button
                      onClick={() => startRename(lecture.id, lecture.title)}
                      className="mono text-ink-soft hover:text-ink px-2 py-1.5 rounded-[6px] transition text-xs"
                      title="تعديل الاسم"
                    >
                      ✏️ اسم
                    </button>
                    <button
                      onClick={() => void handleDeleteLecture(lecture)}
                      className="mono text-ink-soft hover:text-redpen px-2 py-1.5 rounded-[6px] transition text-xs"
                      title="حذف المحاضرة"
                    >
                      🗑 حذف
                    </button>
                  </div>
                </div>
              ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* ================= المستندات ================= */}
      {tab === "files" && (
        <section
          id="workspace-panel-files"
          role="tabpanel"
          aria-labelledby="workspace-tab-files"
          className="space-y-3"
        >
          {openMaterial ? (
            /* ===== عارض مادة واحدة — نفس الوظائف القديمة ===== */
            <div className="space-y-4">
              <button onClick={closeFile} className="mono text-ink-soft hover:text-ink transition">
                → كل الملفات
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
                  <p className="text-xs text-ink leading-relaxed whitespace-pre-wrap">{openMaterial.summary}</p>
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
          ) : materials.length === 0 ? (
            <div className="space-y-3">
              {/* 🧪 ساحة التجربة (المرحلة 4) — أول 60 ثانية للطالب الجديد */}
              <div className="sheet-card p-5 space-y-3 border-2 border-dashed border-rule">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <p className="eyebrow eyebrow-flush">أول مرة؟ جرّب في 60 ثانية ⚡</p>
                    <p className="text-xs text-ink-soft leading-relaxed mt-1">
                      هنحطلك مصدر نموذجي جاهز — شوف الملخص والأسئلة المفتاحية بيتولدوا لوحدهم، واسأله أي حاجة.
                      كل ميزات مساحة العمل هتلاقيها عليه جاهزة للتجربة.
                    </p>
                  </div>
                  <button
                    onClick={handleSeedPlayground}
                    disabled={isSeedingPlayground}
                    className="btn btn-marker text-sm shrink-0"
                  >
                    {isSeedingPlayground ? "بيجهز…" : "🧪 جرّب بنفسك دلوقتي"}
                  </button>
                </div>
              </div>
              <EmptyState
                icon="🗂️"
                title="المكتبة لسه فاضية"
                body="ارفع أول مادة — محاضرة PDF، ملف Word، أو صورة صفحة من كتاب. النص بيتستخرج مرة واحدة ويفضل معاك."
                action={uploadButton}
              />
            </div>
          ) : (
            <div className="space-y-6">
              <p className="tag w-fit">
                <span className="ltr-num">{materials.length}</span> ملف في مكتبتك
              </p>

              {materialGroups.map((group) => (
                <div key={group.key}>
                  {filesGrouped && (
                    <p className="eyebrow mb-3">
                      {group.label} · <span className="ltr-num">{group.items.length}</span>
                    </p>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {group.items.map((material) => {
                // 📄 المستند المرتبط بالمادة (معاينة + حالة + عدد صفحات).
                const doc = documents.get(material.id);
                const kind = fileKindFor(material.fileType, material.title);
                const spine = doc
                  ? statusSpine(doc.status as "ready" | "partial" | "failed")
                  : fileKindSpine(kind);
                return (
                <div
                  key={material.id}
                  className="sheet-card p-4 space-y-3"
                  style={{ borderInlineStartColor: spine }}
                >
                  {/* 🚀 الفتح الأساسي = مساحة الدرس (ستوديو الدرس الموحد) —
                      العارض التفصيلي بقا زرار ثانوي. */}
                  {material.content.trim() ? (
                    <Link
                      href={`/workspace/lesson/${material.id}`}
                      className="w-full flex items-start gap-3 min-w-0 text-right"
                    >
                    {doc?.thumbnail ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={doc.thumbnail}
                        alt=""
                        className="h-14 w-11 shrink-0 rounded-md border border-rule object-cover object-top"
                      />
                    ) : (
                      <span
                        aria-hidden
                        className="grid h-12 w-12 shrink-0 place-items-center rounded-xl"
                        style={{
                          background: `color-mix(in srgb, ${fileKindTint(kind)} 14%, transparent)`,
                          color: fileKindTint(kind),
                        }}
                      >
                        <FileKindIcon kind={kind} size={20} />
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-ink truncate">{material.title}</span>
                      <span className="tag mt-1">
                        {doc ? (
                          <>
                            <span>{kindLabel(kind)}</span>
                            <span>
                              {doc.source_unit === "segment"
                                ? `${doc.page_count} مقطع`
                                : `${doc.page_count} ${kindUnitLabel(kind)}`}
                            </span>
                            {doc.unread_pages.length > 0 && (
                              <span className="text-amber-600 dark:text-amber-400">
                                {doc.unread_pages.length} متقراش
                              </span>
                            )}
                          </>
                        ) : (
                          <span>{formatArabicDate(material.createdAt)}</span>
                        )}
                        {material.summary && <span>ملخّصة</span>}
                        {material.keyQuestions && material.keyQuestions.length > 0 && <span>⚡ أسئلة مفتاحية</span>}
                        {material.note.trim() && <span>عليها ملاحظات</span>}
                      </span>
                      {material.summary && (
                        <span className="block text-[11px] text-ink-soft leading-relaxed mt-1.5 line-clamp-2">
                          {material.summary}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 text-[11px] text-ink-soft mt-2">
                        <CheckCircle2 size={12} aria-hidden />
                        افتح مساحة الدرس 🚀
                      </span>
                    </span>
                    </Link>
                  ) : (
                  <button
                    onClick={() => openFile(material.id)}
                    className="w-full flex items-start gap-3 min-w-0 text-right"
                  >
                    {/* 📄 المعاينة المصغّرة (ولّا أيقونة النوع) */}
                    {doc?.thumbnail ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={doc.thumbnail}
                        alt=""
                        className="h-14 w-11 shrink-0 rounded-md border border-rule object-cover object-top"
                      />
                    ) : (
                      <span
                        aria-hidden
                        className="grid h-12 w-12 shrink-0 place-items-center rounded-xl"
                        style={{
                          background: `color-mix(in srgb, ${fileKindTint(kind)} 14%, transparent)`,
                          color: fileKindTint(kind),
                        }}
                      >
                        <FileKindIcon kind={kind} size={20} />
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-ink truncate">{material.title}</span>
                      <span className="tag mt-1">
                        {doc ? (
                          <>
                            <span>{kindLabel(kind)}</span>
                            <span>
                              {doc.source_unit === "segment"
                                ? `${doc.page_count} مقطع`
                                : `${doc.page_count} ${kindUnitLabel(kind)}`}
                            </span>
                            {doc.unread_pages.length > 0 && (
                              <span className="text-amber-600 dark:text-amber-400">
                                {doc.unread_pages.length} متقراش
                              </span>
                            )}
                          </>
                        ) : (
                          <span>{formatArabicDate(material.createdAt)}</span>
                        )}
                        {material.summary && <span>ملخّصة</span>}
                        {material.note.trim() && <span>عليها ملاحظات</span>}
                      </span>
                    </span>
                  </button>
                  )}

                  {/* ✦ action sheet — بتظهر بعد الرفع مباشرة */}
                  {actionSheetId === material.id && (
                    <DocumentActionSheet
                      materialId={material.id}
                      title={material.title}
                      content={material.content}
                      fileType={material.fileType}
                      onDeck={() => setDeckMaterialId(material.id)}
                      onClose={() => setActionSheetId(null)}
                    />
                  )}

                  {/* 🎬 لوحة العرض التقديمي — بتنفتح تحت الكارت */}
                  {deckMaterialId === material.id && (
                    <DeckPanel
                      materialId={material.id}
                      onClose={() => setDeckMaterialId(null)}
                    />
                  )}

                  {/* ✏️ وضع إعادة التسمية */}
                  {renamingId === material.id && (
                    <div className="flex items-center gap-2">
                      <input
                        autoFocus
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void commitRename("material", material.id);
                          if (e.key === "Escape") cancelRename();
                        }}
                        aria-label="اسم الملف"
                        className="field py-1.5 text-sm font-bold flex-1"
                        disabled={isRenaming}
                      />
                      <button
                        onClick={() => void commitRename("material", material.id)}
                        disabled={isRenaming}
                        className="btn btn-marker text-xs px-2.5 py-1.5 shrink-0"
                        title="حفظ الاسم"
                      >
                        ✓
                      </button>
                      <button onClick={cancelRename} className="btn btn-quiet text-xs px-2 py-1.5 shrink-0" title="إلغاء">
                        ✕
                      </button>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2 border-t border-rule pt-2">
                    {/* 📄 العارض التفصيلي — الملخص والملاحظات ومستكشف الصفحات */}
                    <button
                      onClick={() => openFile(material.id)}
                      className="btn btn-quiet text-xs px-3 py-1.5"
                    >
                      📄 العارض
                    </button>
                    <button
                      onClick={() => startRename(material.id, material.title)}
                      className="mono text-ink-soft hover:text-ink px-2 py-1.5 rounded-[6px] transition text-xs"
                      title="تعديل الاسم"
                    >
                      ✏️ اسم
                    </button>
                    <button
                      onClick={() => handleAskAssistant(material)}
                      className="mono text-ink-soft hover:text-ink px-2 py-1.5 rounded-[6px] transition text-xs"
                    >
                      اسأل
                    </button>
                    {/* ⚠️ العرض متاح للملفات اللي ليها صفحات (PDF/PPTX/DOCX).
                        النص العادي والصور مالهمش صفحات ⇒ الزرار مش بيظهر. */}
                    {isDeckCapable(material.fileType) && (
                      <button
                        onClick={() =>
                          setDeckMaterialId(
                            deckMaterialId === material.id ? null : material.id,
                          )
                        }
                        aria-expanded={deckMaterialId === material.id}
                        className="mono text-ink-soft hover:text-ink px-2 py-1.5 rounded-[6px] transition text-xs inline-flex items-center gap-1"
                      >
                        <Presentation size={13} aria-hidden />
                        <span>عرض</span>
                      </button>
                    )}
                    {/* ✦ «ماذا تحب نعمل بيه؟» — تفتحها يدويًا كمان */}
                    <button
                      onClick={() =>
                        setActionSheetId(
                          actionSheetId === material.id ? null : material.id,
                        )
                      }
                      aria-expanded={actionSheetId === material.id}
                      className="mono text-ink-soft hover:text-ink px-2 py-1.5 rounded-[6px] transition text-xs inline-flex items-center gap-1"
                    >
                      <Sparkles size={13} aria-hidden />
                      <span>خيارات</span>
                    </button>
                  </div>
                </div>
                );
              })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
        </div>

        {/* 🛠️ عمود أدوات الاستوديو (شمال) */}
        <aside className="lg:sticky lg:top-4" aria-label="أدوات الاستوديو">
          <WorkspaceToolsPanel
            hasOpenFile={Boolean(openMaterial)}
            onAskAssistant={() => openMaterial && handleAskAssistant(openMaterial)}
            selectedCount={selectedMaterials.length}
            onSummarizeSelection={() => void handleSummarizeSelection()}
            onAskSelection={handleAskSelection}
            isSummarizingSelection={isSummarizingSelection}
            selectionResult={selectionResult}
            onSaveAsNote={() => void handleSaveSelectionAsNote()}
            isSavingNote={isSavingNote}
          />
        </aside>
      </div>
    </PageShell>
  );
}
