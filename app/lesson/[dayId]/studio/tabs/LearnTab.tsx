"use client";
/* eslint-disable @typescript-eslint/no-explicit-any -- نقل محايد من page.tsx (نفس إعدادات التايبينج) */

import React, { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import { createClient } from "@/lib/supabase/client";
import { ReadAloud } from "@/components/ReadAloud";
import { setSlidesSeed } from "@/app/dashboard/components/nav-config";
import { LessonModeTabs } from "../../components/LessonModeTabs";
import { SpecializationTools } from "@/components/lesson/SpecializationTools";
import type { SpecializationContext } from "@/lib/education/specialization";
import { LectureLinkModal, type LinkLectureOption, type LinkSuggestion } from "@/components/lesson/LectureLinkModal";
import { LessonCitedExplanationView } from "@/components/lesson/LessonCitations";
import type { LessonCitedExplanation, TimedSegment } from "@/lib/lesson/citations";
import { LectureCitationProvider, useLectureCitation } from "@/components/lectures/lecture-citation-context";
import { LectureAudioPlayer } from "@/components/lectures/LectureAudioPlayer";
import OpenNotesBeside from "@/components/notes/OpenNotesBeside";
import NotesSplitToggle from "@/components/notes/NotesSplitPanel";
import AddToNotebookMenu from "../tools/AddToNotebookMenu";
import { extractOutline, outlineSectionId } from "@/lib/lesson/outline";
import {
  EXPLANATION_MODES,
  EXPLANATION_MODE_LABELS,
  isExplanationMode,
  type ExplanationMode,
  type ExplanationVersion,
} from "@/lib/lesson/explanations";
import {
  EXPLANATION_LANGUAGE_CHOICES,
  EXPLANATION_LANGUAGE_LABELS,
  isContentLanguage,
  type ExplanationLanguageChoice,
} from "@/lib/lesson/language";
import { citedToText } from "@/lib/lesson/cited-derive";
import { splitMarkdownSections } from "@/lib/lesson/outline";
import type { LessonSourceMaterial } from "@/lib/lesson/source-material";
import type { UnitStatusMap } from "@/lib/lesson/unit-explanations";
import UnitSlideExplorer from "../tools/UnitSlideExplorer";
import type { StoredCheckpoint } from "@/lib/lesson/checkpoints";
import CheckpointCard from "../practice/CheckpointCard";
import AskSelection from "../tools/AskSelection";
import CompareCard from "../tools/CompareCard";
import LessonPrintExport from "@/components/lesson/LessonPrintExport";
import MindMapView from "../tools/MindMap";
import { SUMMARY_KINDS, SUMMARY_KIND_LABELS, type LessonSummaries, type SummaryKind } from "@/lib/lesson/summaries";
import { useLessonStudio, useStudioLanguage } from "../LessonStudioProvider";

/** 📚 ملف مساحة العمل مرشح كمصدر للدرس — مطابق لمادة الدرس. */
type WorkspaceFileOption = {
  id: string;
  originalName: string;
  fileType: string;
  createdAt: string;
};

/**
 * الشرح المربوط بالتسجيل — جوّه LectureCitationProvider: زر «استمع من هنا»
 * في أي مرجع بيشغّل التسجيل من اللحظة المرتبطة (لو مفيش صوت يبقى الزر مش بيظهر).
 */
function LinkedCitedView({
  cited,
  lectureId,
  summary,
}: {
  cited: LessonCitedExplanation;
  lectureId: string;
  summary: string | null;
}) {
  const { seekTo } = useLectureCitation();
  return <LessonCitedExplanationView cited={cited} lectureId={lectureId} summary={summary} onSeek={seekTo} />;
}

// ✅ عارض Markdown بسيط - بيحوّل **نص عريض** وقوائم النقاط (- / *) والعناوين (##)
// لعناصر HTML حقيقية بدل ما تظهر كرموز خام (** و * ظاهرة كنص) زي ما كان بيحصل قبل كده
// ✳️ P1-4: عنوان `##` بياخد نفس الـ id اللي `extractOutline` بيحسبه — عشان
// الـ Navigator يعمل scroll للقسم والـ IntersectionObserver يتتبعه.
function renderMarkdownLite(text: string, headingStartIndex = 0) {
  const lines = text.split("\n");
  const elements: React.ReactNode[] = [];
  let listBuffer: string[] = [];
  let headingIndex = headingStartIndex;

  const flushList = (key: string) => {
    if (listBuffer.length === 0) return;
    elements.push(
      <ul key={key} className="list-disc pr-5 space-y-1 my-1">
        {listBuffer.map((item, i) => (
          <li key={i}>{renderInline(item)}</li>
        ))}
      </ul>
    );
    listBuffer = [];
  };

  const renderInline = (line: string): React.ReactNode => {
    // يحوّل **bold** لـ <strong>، وباقي النص زي ما هو
    const parts = line.split(/(\*\*[^*]+\*\*)/g);
    return parts.map((part, i) => {
      if (part.startsWith("**") && part.endsWith("**")) {
        return (
          // المصطلح المهم بيتعلّم بالحبر التقيل مش بلون تاني — الأصفر محجوز للضربة الواحدة في الصفحة
          <strong key={i} className="font-bold text-ink">
            {part.slice(2, -2)}
          </strong>
        );
      }
      return <React.Fragment key={i}>{part}</React.Fragment>;
    });
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(`list-${idx}`);
      elements.push(<div key={`sp-${idx}`} className="h-2" />);
      return;
    }
    if (line.startsWith("## ")) {
      flushList(`list-${idx}`);
      const heading = line.replace(/^##\s*/, "");
      elements.push(
        <h4 key={idx} id={outlineSectionId(heading, headingIndex++)} className="h3 text-[13px] mt-3 mb-1.5 scroll-mt-4">
          {renderInline(heading)}
        </h4>
      );
      return;
    }
    if (line.startsWith("- ") || line.startsWith("* ")) {
      listBuffer.push(line.replace(/^[-*]\s*/, ""));
      return;
    }
    flushList(`list-${idx}`);
    elements.push(
      <p key={idx} className="leading-relaxed">
        {renderInline(line)}
      </p>
    );
  });
  flushList("list-end");

  return <div className="space-y-1">{elements}</div>;
}

function SmartContentViewer({ topic, subject, edu, dayId }: { topic: string; subject: string; edu?: { stage?: string; grade?: string; track?: string; faculty?: string }; dayId: string }) {
  const router = useRouter();
  const studio = useLessonStudio();
  // 🌐 لغة الشرح (مطلب «الشرح واعي بلغة المادة») — اختيار المستخدم + لغة المادة.
  const { explanationLangChoice, detectedLanguage, setLanguageState, setExplanationLangChoice } = useStudioLanguage();
  const [activeMode, setActiveMode] = useState<SmartViewMode>(null);
  const [loading, setLoading] = useState(false);
  // كاش الزيارة الحالية — الحفظ الدائم في `lesson_content` على السيرفر
  // (نفس الوضع بيتعاد عرضه فورًا من غير أي نداء).
  const [modeContent, setModeContent] = useState<Partial<Record<NonNullable<SmartViewMode>, string>>>({});
  const [contentError, setContentError] = useState<string | null>(null);
  // 🏷️ شفافية المصدر (P2): آخر شرح معروض — من المخزّن ولا توليد جديد؟ + رقم الإصدار.
  const [sourceMeta, setSourceMeta] = useState<{ cached: boolean | null; version: number | null }>({ cached: null, version: null });
  // ♻️ الإصدارات السابقة للأوضاع الثلاثة — من GET (البداية) ومن POST (بعد إعادة التوليد).
  const [allVersions, setAllVersions] = useState<Partial<Record<ExplanationMode, ExplanationVersion[]>>>({});
  const [showVersions, setShowVersions] = useState(false);
  // حماية من تشغيل مزدوج (StrictMode في dev) — التوليد لازم يحصل مرة واحدة.
  const bootRef = useRef(false);

  // 🔗 ربط المحاضرة بالدرس (الخطوة 3) — الحالة بتيجي من GET مباشرة.
  const [link, setLink] = useState<{ lectureId: string; lectureTitle: string } | null>(null);
  const [lectureOptions, setLectureOptions] = useState<LinkLectureOption[]>([]);
  const [otherLectures, setOtherLectures] = useState<LinkLectureOption[]>([]);
  const [suggestion, setSuggestion] = useState<LinkSuggestion | null>(null);
  // مشغّل التسجيل المرتبط — بنجيب مقاطعه لما الربط يتحدد (24ب).
  const [linkedAudio, setLinkedAudio] = useState<{ lectureId: string; hasAudio: boolean; segments: TimedSegment[] } | null>(null);
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  // الشرح المبني على التفريغ (citations) — جاهز من الكاش أو بييتولّد.
  const [cited, setCited] = useState<LessonCitedExplanation | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  // 🎚️ الأوضاع الثلاثة فوق التفريغ (P2): لما الدرس يكون مربوط، الوضع التلخيصي
  // derivation نصي والأوضاع التانية توليد AI محكم بالاقتباس — كلها فوق التفريغ.
  const [linkedModes, setLinkedModes] = useState<Partial<Record<ExplanationMode, LinkedModePayload>>>({});
  // 📚 مصادر الدرس (P2): ملفات مساحة العمل المرتبطة بمادة الدرس — من GET.
  const [workspaceFiles, setWorkspaceFiles] = useState<WorkspaceFileOption[]>([]);
  const [openingFileId, setOpeningFileId] = useState<string | null>(null);
  // 🎯 محاذاة الأقسام بتوقيت التفريغ (P3): heading → ثوانٍ الفيديو (null = مفيش محاذاة).
  const [videoTByHeading, setVideoTByHeading] = useState<Record<string, number | null>>({});
  // 📋 الملخصات بأشكالها الأربعة (P4) — تتولد مرة وتخزّن في الداتابيز.
  const [summaries, setSummaries] = useState<LessonSummaries | null>(null);
  const [activeSummaryKind, setActiveSummaryKind] = useState<SummaryKind>("quick");
  const [summariesLoading, setSummariesLoading] = useState(false);
  const [summariesError, setSummariesError] = useState<string | null>(null);
  // 📄 مادة الدرس المرفوعة (Content Pipeline) — المصدر الأساسي للشرح لما تكون موجودة.
  const [sourceMaterial, setSourceMaterial] = useState<LessonSourceMaterial | null>(null);
  // 🧩 حالات شرح الوحدات (✅/⚪ + stale لكل وحدة) — من GET (unit_explanations jsonb).
  const [unitStatuses, setUnitStatuses] = useState<UnitStatusMap | null>(null);
  // 🌐 عدّاد تغيير لغة الشرح — بيطلّب إعادة شرح الوحدة الحالية force.
  const [langNonce, setLangNonce] = useState(0);
  const [generatedAt, setGeneratedAt] = useState<string | null>(null);
  const [materialBusy, setMaterialBusy] = useState(false);
  const [materialError, setMaterialError] = useState<string | null>(null);
  const [pasteText, setPasteText] = useState("");
  const [showPasteInput, setShowPasteInput] = useState(false);
  // ✅ أسئلة الأقسام الاختيارية (Checkpoints).
  const [checkpoints, setCheckpoints] = useState<StoredCheckpoint[]>([]);
  const [checkpointsLoading, setCheckpointsLoading] = useState(false);

  // 🚪 بوابة مصدر الشرح (رحلة الدرس — محطة 1):
  //   • gateNoStoredExplanation — من الـ boot: مفيش شرح متولد ولا مادة مرفوعة
  //     ⇒ الجيت يظهر بدل التوليد التلقائي (اختيار الطالب هو اللي بيبدأ الرحلة).
  //   • sourceGateOpen — فتح يدوي بزر «تغيير مصدر الشرح» (بيحافظ على كل الحالة).
  //   • الاختيار بيتحفظ ضمنيًا (بدون عمود جديد): source_material موجود = مسار
  //     المادة/المحاضرة · شرح متولد بدون مادة = مسار AI.
  const [gateNoStoredExplanation, setGateNoStoredExplanation] = useState(false);
  const [sourceGateOpen, setSourceGateOpen] = useState(false);
  const [gateAiChosen, setGateAiChosen] = useState(false);
  // شاشة مسار «اشرح من محاضرة/مصدر» الجوّه الجيت (الرفع/اللصق/المكتبة/المحاضرة).
  const [gateMaterialView, setGateMaterialView] = useState(false);
  // ⚙️ شريط الخيارات المطوي (إعادة التنظيم: ثلاث مناطق) — مطوي افتراضيًا.
  const [optionsOpen, setOptionsOpen] = useState(false);
  // الفتح اليدوي بيتجاوز شرط «مفيش مادة» — عشان الطالب يغيّر مصدر قائم برضه.
  const showSourceGate =
    sourceGateOpen || (gateNoStoredExplanation && !sourceMaterial && !link && !gateAiChosen);

  /** تطبيق حالة الربط من رد الراوت (GET أو فعل الربط/الفصل). */
  const applyLinkState = (data: any) => {
    setLink(data?.link ?? null);
    setLectureOptions(Array.isArray(data?.lectures) ? data.lectures : []);
    setOtherLectures(Array.isArray(data?.otherLectures) ? data.otherLectures : []);
    setSuggestion(data?.suggestion ?? null);
  };

  // مقاطع التسجيل المرتبط — best-effort: لو فشل الدرس يشتغل من غير مشغّل.
  useEffect(() => {
    const lectureId = link?.lectureId;
    if (!lectureId) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/lectures/${lectureId}/segments`);
        const data = await res.json().catch(() => null);
        if (cancelled || !res.ok || !data?.ok) return;
        setLinkedAudio({
          lectureId,
          hasAudio: Boolean(data.hasAudio),
          segments: Array.isArray(data.segments) ? data.segments : [],
        });
      } catch {
        // الاستماع ميزة إضافية — مش بنعطل الدرس لو فشلت.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [link?.lectureId]);

  /** جلب وضع واحد — السيرفر بيرجعه من الكاش أو بيولّده ويحفظه في lesson_content.
   *  الأوضاع الثلاثة (P2): force=true = «أعد الشرح» — صياغة جديدة بإصدار جديد،
   *  والقديم بيتحفظ في الإصدارات السابقة (مش بيتمسح). */
  const fetchContent = async (mode: NonNullable<SmartViewMode>, opts?: { force?: boolean }) => {
    setActiveMode(mode);
    setContentError(null);
    setLoading(true);
    try {
      const response = await fetch("/api/lesson-content", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dayId, mode, force: opts?.force === true, edu }),
      });
      const data = await response.json().catch(() => null);
      const text = typeof data?.content === "string" && data.content.trim() ? data.content : null;
      if (!response.ok || !text) {
        throw new Error(data?.error?.message || "لم نتمكن من توليد المحتوى، حاول تاني.");
      }
      setModeContent((prev) => ({ ...prev, [mode]: text }));
      // شفافية المصدر + الإصدارات (للأوضاع الثلاثة).
      setSourceMeta({
        cached: typeof data?.cached === "boolean" ? data.cached : null,
        version: typeof data?.version === "number" ? data.version : null,
      });
      if (isExplanationMode(mode) && Array.isArray(data?.previousVersions)) {
        setAllVersions((prev) => ({ ...prev, [mode]: data.previousVersions as ExplanationVersion[] }));
        setShowVersions(false);
      }
    } catch (error) {
      setContentError(error instanceof Error ? error.message : "حصل خطأ أثناء توليد المحتوى، حاول تاني.");
    } finally {
      setLoading(false);
    }
  };

  /** توليد الشرح المبني على التفريغ + الملخص (لما الدرس يكون مربوط). */
  const generateCited = async (force = false) => {
    setContentError(null);
    setLoading(true);
    try {
      const response = await fetch("/api/lesson-content", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dayId, force }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) {
        throw new Error(data?.error?.message || "لم نتمكن من توليد الشرح، حاول تاني.");
      }
      if (data.linked && data.cited) {
        setCited(data.cited);
        setSummary(typeof data.summary === "string" ? data.summary : null);
      } else if (data.noTranscript) {
        setContentError("المحاضرة المرتبطة مالهاش تفريغ — افصلها أو فرّغها الأول.");
      } else {
        throw new Error("الرد جه بدون شرح مرتبط بالتفريغ. حاول تاني.");
      }
    } catch (error) {
      setContentError(error instanceof Error ? error.message : "حصل خطأ أثناء توليد الشرح، حاول تاني.");
    } finally {
      setLoading(false);
    }
  };

  /** وضع من الأوضاع الثلاثة فوق التفريغ (الدرس المربوط) — الراوت بيرجّع cited
   *  (عام/تفصيلي) أو نص م derivé من التفريغ (تلخيصي). force=true = «أعد الشرح». */
  const fetchLinkedMode = async (mode: ExplanationMode, opts?: { force?: boolean }) => {
    setActiveMode(mode);
    setContentError(null);
    setLoading(true);
    try {
      const response = await fetch("/api/lesson-content", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dayId, mode, force: opts?.force === true }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) {
        throw new Error(data?.error?.message || "لم نتمكن من توليد الشرح، حاول تاني.");
      }
      const version = typeof data?.version === "number" ? data.version : null;
      const previousVersions = Array.isArray(data?.previousVersions)
        ? (data.previousVersions as ExplanationVersion[])
        : [];
      if (data.cited) {
        setLinkedModes((prev) => ({
          ...prev,
          [mode]: { kind: "cited", cited: data.cited as LessonCitedExplanation, version, previousVersions },
        }));
      } else if (typeof data.content === "string" && data.content.trim()) {
        setLinkedModes((prev) => ({
          ...prev,
          [mode]: { kind: "text", text: data.content as string, version, previousVersions },
        }));
      } else {
        throw new Error("الرد جه بدون شرح. حاول تاني.");
      }
      setSourceMeta({ cached: typeof data?.cached === "boolean" ? data.cached : null, version });
      setAllVersions((prev) => ({ ...prev, [mode]: previousVersions }));
      setShowVersions(false);
    } catch (error) {
      setContentError(error instanceof Error ? error.message : "حصل خطأ أثناء توليد الشرح، حاول تاني.");
    } finally {
      setLoading(false);
    }
  };

  /** 🤖 اختيار مسار الذكاء الاصطناعي من الجيت — التوليد الحالي من الموضوع/الوصف،
   *  والجيت يختفي فورًا (التحفظ ضمني: شرح متولد بدون مادة = مسار AI). */
  const chooseAiSource = () => {
    setGateAiChosen(true);
    setSourceGateOpen(false);
    setGateNoStoredExplanation(false);
    setGateMaterialView(false);
    void fetchContent("simple");
  };

  /** ربط المحاضرة بالدرس — الراوت بيحفظ التفريغ وينفي أي محتوى قديم. */
  const handleLink = async (lectureId: string) => {
    setLinkBusy(true);
    setLinkError(null);
    try {
      const response = await fetch("/api/lesson-content", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dayId, action: "link", lectureId }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) {
        throw new Error(data?.error?.message || "مقدرنش نربط المحاضرة، حاول تاني.");
      }
      applyLinkState(data);
      setCited(null);
      setSummary(null);
      setLinkedModes({});
      setLinkModalOpen(false);
      // ربط محاضرة من الجيت ⇒ الجيت يقفل (التحفظ ضمني: source_lecture_id = مسار المحاضرة).
      setSourceGateOpen(false);
      setGateNoStoredExplanation(false);
      // توليد فوري للشرح الجديد من التفريغ المرتبط.
      void generateCited();
    } catch (error) {
      setLinkError(error instanceof Error ? error.message : "حصل خطأ أثناء الربط.");
    } finally {
      setLinkBusy(false);
    }
  };

  /** فصل المحاضرة — الدرس يرجع لمسار الأوضاع الأربعة القديم. */
  const handleUnlink = async () => {
    setLinkBusy(true);
    setLinkError(null);
    try {
      const response = await fetch("/api/lesson-content", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dayId, action: "link", lectureId: null }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) {
        throw new Error(data?.error?.message || "مقدرنش نفصل المحاضرة، حاول تاني.");
      }
      applyLinkState(data);
      setCited(null);
      setSummary(null);
      setLinkedModes({});
      setLinkModalOpen(false);
      // مادة الدرس موجودة؟ الشرح يتولّد منها — وإلا نرجع لمسار الأوضاع.
      if (sourceMaterial) {
        void generateCited();
      } else if (modeContent.simple) {
        setActiveMode("simple");
        setContentError(null);
      } else {
        void fetchContent("simple");
      }
    } catch (error) {
      setLinkError(error instanceof Error ? error.message : "حصل خطأ أثناء الفصل.");
    } finally {
      setLinkBusy(false);
    }
  };

  const handleModeClick = (mode: NonNullable<SmartViewMode>) => {
    // الدرس مربوط (أو فيه مادة مرفوعة): الأوضاع الثلاثة فوق المصدر الأساسي.
    if (link || sourceMaterial) {
      if (isExplanationMode(mode)) {
        if (linkedModes[mode]) {
          setActiveMode(mode);
          setContentError(null);
          return;
        }
        void fetchLinkedMode(mode);
        return;
      }
      setActiveMode(null);
      setContentError(null);
      return;
    }
    // اتحمّل قبل كده في نفس الزيارة → عرض فوري من الكاش المحلي.
    if (modeContent[mode]) {
      setActiveMode(mode);
      setContentError(null);
      return;
    }
    void fetchContent(mode);
  };

  /** ♻️ أعد الشرح — صياغة جديدة بنفس الوضع الحالي (مربوط/مادة: فوق المصدر، غير مربوط: المخزّن). */
  const regenerate = () => {
    if (!activeMode || !isExplanationMode(activeMode)) return;
    if (link || sourceMaterial) void fetchLinkedMode(activeMode, { force: true });
    else void fetchContent(activeMode, { force: true });
  };

  /** 🌐 تغيير لغة الشرح (مطلب اللغة): الاختيار بيتحفظ لكل درس، والشرح المعروض
   *  بيتولّد من جديد بلغة الاختيار — الكاش القديم بلغة تانية بينمسح محليًا. */
  const handleLanguageChange = (choice: ExplanationLanguageChoice) => {
    if (choice === explanationLangChoice) return;
    setExplanationLangChoice(choice);
    setLangNonce((n) => n + 1); // 🧩 إعادة شرح الوحدة الحالية في مستكشف الشرائح force.
    setModeContent({});
    setLinkedModes({});
    if (link) {
      if (activeMode && isExplanationMode(activeMode)) void fetchLinkedMode(activeMode, { force: true });
      else void generateCited(true);
    } else {
      void fetchContent(activeMode && isExplanationMode(activeMode) ? activeMode : "simple", { force: true });
    }
  };

  /** 📚 فتح ملف مصدر — رابط قراءة موقّع من /api/files (نفس عقود مساحة العمل). */
  const openWorkspaceFile = async (fileId: string) => {
    setOpeningFileId(fileId);
    try {
      const res = await fetch("/api/files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileId }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && typeof data?.url === "string") {
        window.open(data.url, "_blank", "noopener,noreferrer");
      }
    } catch {
      // الفتح ميزة إضافية — الفشل صامت.
    } finally {
      setOpeningFileId(null);
    }
  };

  /** 📋 الملخصات (P4): نداء AI واحد مجمّع — تتولد مرة وتخزّن (force = إعادة توليد). */
  const loadSummaries = async (force = false) => {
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
      setSummaries(data.summaries as LessonSummaries);
      setActiveSummaryKind((prev) => (data.summaries[prev] ? prev : "quick"));
    } catch (error) {
      setSummariesError(error instanceof Error ? error.message : "التلخيص فشل — جرّب تاني.");
    } finally {
      setSummariesLoading(false);
    }
  };

  const retryFetch = () => {
    void fetchContent(activeMode ?? "simple");
  };

  /* ── 📄 مادة الدرس (Content Pipeline): رفع/لصق/إزالة — المصدر الأساسي للشرح ── */

  /** اعتماد ملف من مكتبة الطالب (مرفوع قبل كده) كمادة الدرس. */
  const setMaterialFromFileId = async (fileId: string) => {
    const response = await fetch("/api/lesson-content", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dayId, action: "set_source_material", fileId }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.ok) {
      throw new Error(data?.error?.message || "مقدرنش نعتمد الملف كمادة للدرس. جرّب تاني.");
    }
    setSourceMaterial(data.sourceMaterial as LessonSourceMaterial);
    // اعتماد مصدر من الجيت ⇒ الجيت يقفل (التحفظ ضمني: source_material = مسار المادة).
    setSourceGateOpen(false);
    setGateNoStoredExplanation(false);
    // أول اعتماد: توليد فوري للشرح من المادة (زي الربط بمحاضرة).
    void generateCited();
  };

  /** رفع ملف (تذكرة → PUT مباشر → إقرار — نفس مسار /api/files) ثم اعتماده كمادة الدرس. */
  const uploadSourceMaterial = async (file: File) => {
    setMaterialBusy(true);
    setMaterialError(null);
    try {
      const ticketRes = await fetch("/api/files/upload-ticket", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, size: file.size }),
      });
      const ticketData = await ticketRes.json().catch(() => null);
      if (!ticketRes.ok || !ticketData?.ok) {
        throw new Error(ticketData?.error?.message || "فشل تجهيز الرفع. حاول تاني.");
      }
      const put = await fetch(ticketData.signedUrl as string, {
        method: "PUT",
        body: file,
        headers: { "content-type": file.type || "application/octet-stream" },
      });
      if (!put.ok) throw new Error("فشل رفع الملف للتخزين. جرّب تاني.");
      const completeRes = await fetch("/api/files/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileId: ticketData.fileId }),
      });
      const completeData = await completeRes.json().catch(() => null);
      if (!completeRes.ok || !completeData?.ok) {
        throw new Error(completeData?.error?.message || "الملف اترفع بس التأكيد فشل — جرّب تاني.");
      }
      await setMaterialFromFileId(ticketData.fileId as string);
    } catch (error) {
      setMaterialError(error instanceof Error ? error.message : "حصل خطأ أثناء رفع المادة. حاول تاني.");
    } finally {
      setMaterialBusy(false);
    }
  };

  /** اعتماد نص ملصوق كمادة الدرس. */
  const setMaterialFromPaste = async () => {
    if (!pasteText.trim()) return;
    setMaterialBusy(true);
    setMaterialError(null);
    try {
      const response = await fetch("/api/lesson-content", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dayId, action: "set_source_material", text: pasteText, fileName: "نص ملصوق" }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) {
        throw new Error(data?.error?.message || "مقدرنش نعتمد النص. جرّب تاني.");
      }
      setPasteText("");
      setShowPasteInput(false);
      setSourceMaterial(data.sourceMaterial as LessonSourceMaterial);
      setSourceGateOpen(false);
      setGateNoStoredExplanation(false);
      void generateCited();
    } catch (error) {
      setMaterialError(error instanceof Error ? error.message : "حصل خطأ أثناء اعتماد النص. حاول تاني.");
    } finally {
      setMaterialBusy(false);
    }
  };

  /** إزالة المادة — الشرح المبني عليها يتنفض (الدرس يرجع للمصدر التاني). */
  const removeSourceMaterial = async () => {
    setMaterialBusy(true);
    setMaterialError(null);
    try {
      const response = await fetch("/api/lesson-content", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dayId, action: "remove_source_material" }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) {
        throw new Error(data?.error?.message || "مقدرنش نشيل المادة. جرّب تاني.");
      }
      setSourceMaterial(null);
      setCited(null);
      setSummary(null);
      setLinkedModes({});
      setCheckpoints([]);
      if (modeContent.simple) {
        setActiveMode("simple");
      } else {
        void fetchContent("simple");
      }
    } catch (error) {
      setMaterialError(error instanceof Error ? error.message : "حصل خطأ أثناء إزالة المادة. حاول تاني.");
    } finally {
      setMaterialBusy(false);
    }
  };

  /** ✅ أسئلة الأقسام (Checkpoints) — نداء واحد مجمّع، تخزين مرة (force = إعادة توليد). */
  const loadCheckpoints = async (force = false) => {
    if (checkpointsLoading) return;
    setCheckpointsLoading(true);
    try {
      const response = await fetch("/api/lesson-content", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dayId, action: "checkpoints", force }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) {
        throw new Error(data?.error?.message || "توليد الأسئلة فشل — جرّب تاني.");
      }
      setCheckpoints(Array.isArray(data.checkpoints) ? (data.checkpoints as StoredCheckpoint[]) : []);
    } catch (error) {
      setContentError(error instanceof Error ? error.message : "توليد الأسئلة فشل — جرّب تاني.");
    } finally {
      setCheckpointsLoading(false);
    }
  };

  /** سؤال القسم — بالعنوان (العرض بعد كل قسم في الشرح). */
  const checkpointForHeading = (heading: string | null): StoredCheckpoint | null => {
    if (!heading || checkpoints.length === 0) return null;
    return checkpoints.find((cp) => cp.sectionHeading === heading) ?? null;
  };

  /** تحقن بعد كل قسم في العرض الم citied — سؤال القسم (لو متولّد). */
  const renderCheckpointAfterSection = (_sectionIndex: number, heading: string): React.ReactNode => {
    const cp = checkpointForHeading(heading);
    if (!cp) return null;
    return (
      <CheckpointCard
        dayId={dayId}
        checkpoint={cp}
        onAnswered={(updated) =>
          setCheckpoints((prev) => prev.map((item) => (item.id === updated.id ? updated : item)))
        }
      />
    );
  };

  /**
   * عرض markdown مقسوم بالأقسام — سؤال القسم يتحقن **بعد كل قسم**.
   * نفس معرّفات العناوين (`sec-<index>-`) لأن العدّاد بيكمّل عبر الأجزاء.
   */
  const renderMarkdownWithCheckpoints = (text: string): React.ReactNode => {
    const chunks = splitMarkdownSections(text);
    if (chunks.length === 0) return null;
    let offset = 0;
    return chunks.map((chunk, i) => {
      const startIndex = offset;
      offset += (chunk.text.match(/^##\s/gm) || []).length;
      const cp = checkpointForHeading(chunk.heading);
      return (
        <div key={i}>
          {renderMarkdownLite(chunk.text, startIndex)}
          {cp && (
            <CheckpointCard
              dayId={dayId}
              checkpoint={cp}
              onAnswered={(updated) =>
                setCheckpoints((prev) => prev.map((item) => (item.id === updated.id ? updated : item)))
              }
            />
          )}
        </div>
      );
    });
  };

  // أول فتح للدرس: نجيب حالة الربط + المحتوى المحفوظ (مرة واحدة)، وبعدها
  // نقرر: مربوط ⇒ الشرح المبني على التفريغ، غير مربوط ⇒ «الشرح» الأساسي.
  useEffect(() => {
    if (!dayId || bootRef.current) return;
    bootRef.current = true;
    void (async () => {
      try {
        const response = await fetch(`/api/lesson-content?dayId=${encodeURIComponent(dayId)}`);
        const data = await response.json().catch(() => null);
        if (!response.ok || !data?.ok) throw new Error("READ_FAILED");
        applyLinkState(data);
        // 🌐 لغة الشرح — اختيار المستخدم المخزَّن + لغة المادة المكتشفة (مطلب اللغة).
        if (data.explanationLang !== undefined || data.detectedLanguage !== undefined) {
          setLanguageState({
            stored: isContentLanguage(data.explanationLang) ? data.explanationLang : null,
            detected: isContentLanguage(data.detectedLanguage) ? data.detectedLanguage : null,
          });
        }
        // مصادر الدرس — ملفات مساحة العمل المرتبطة بالمادة (best-effort).
        if (Array.isArray(data.workspaceFiles)) setWorkspaceFiles(data.workspaceFiles as WorkspaceFileOption[]);
        // محاذاة الأقسام بتوقيت التفريغ (P3) + الفيديو المحفوظ.
        if (data.videoTByHeading && typeof data.videoTByHeading === "object") {
          setVideoTByHeading(data.videoTByHeading as Record<string, number | null>);
        }
        if (data.savedVideo) studio.setSavedVideo(data.savedVideo);
        // آخر نوتة مربوطة بالدرس — من الداتابيز (P4، بدل localStorage).
        if (data.notes && typeof data.notes === "object" && data.notes.last) {
          studio.restoreNoteFromDb(data.notes.last);
        }
        // مادة الدرس المرفوعة + أسئلة الأقسام + توقيت آخر توليد (للكشف عن stale).
        if (data.sourceMaterial && typeof data.sourceMaterial === "object") {
          // 📄 fallback سيرفري (بند «المحاضرة مش بتظهر»): المواد المرفوعة قبل تحديث
          //    fileId بترجع من السيرفر بـ materialFileId (بحث في جدول files) —
          //    بندمجه في نسخة المادة هنا قبل أي استخدام.
          const mat = data.sourceMaterial as LessonSourceMaterial;
          const serverFileId = typeof data.materialFileId === "string" && data.materialFileId ? data.materialFileId : null;
          const effective = serverFileId && !mat.fileId ? { ...mat, fileId: serverFileId } : mat;
          setSourceMaterial(effective);
          // 🧩 كتالوج الوحدات للـ Provider — أزرار «اشرح Slide» في الـ Tutor.
          studio.setStudioSourceMaterial(effective);
        }
        if (data.unitStatuses && typeof data.unitStatuses === "object") {
          setUnitStatuses(data.unitStatuses as UnitStatusMap);
        }
        if (Array.isArray(data.checkpoints)) setCheckpoints(data.checkpoints as StoredCheckpoint[]);
        if (typeof data.generatedAt === "string") setGeneratedAt(data.generatedAt);
        // 🏁 إكمال الدرس المخزَّن سيرفريًا — مصدر شارة «درس مكتمل 🎉» في تاب Learn.
        if (data.completion && typeof data.completion === "object") {
          studio.setLessonCompletion(data.completion);
        }
        // الملخصات المخزّنة (P4).
        if (data.summaries && typeof data.summaries === "object") {
          setSummaries(data.summaries as LessonSummaries);
        }
        // إصدارات الأوضاع الثلاثة من الصف المخزّن (best-effort).
        if (data.explanationVersions && typeof data.explanationVersions === "object") {
          setAllVersions(data.explanationVersions as Partial<Record<ExplanationMode, ExplanationVersion[]>>);
        }
        const stored = data.content ?? {};
        if (data.sourceMaterial) {
          // 🧩 شرح الوحدات لوحدها (lazy per-unit) — مفيش توليد كلي للمادة
          //    (النداء الواحد الضخم هو اللي كان بيجيب الـ 500/504).
          // الشرح الكلي القديم لو موجود بيفضل للـ outline/الطباعة بس.
          if (stored.cited) {
            setCited(stored.cited);
            setSummary(typeof stored.summary === "string" ? stored.summary : null);
          }
          setActiveMode("general");
        } else if (data.link) {
          if (stored.cited) {
            setCited(stored.cited);
            setSummary(typeof stored.summary === "string" ? stored.summary : null);
            // بذر الأوضاع الثلاثة المخزّنة فوق التفريغ — التبديل فوري من غير نداء.
            const seeded: Partial<Record<ExplanationMode, LinkedModePayload>> = {};
            if (typeof stored.modes.summary === "string" && stored.modes.summary.trim()) {
              seeded.summary = { kind: "text", text: stored.modes.summary, version: null, previousVersions: [] };
            }
            const citedVersionsMap = data.citedVersions ?? {};
            for (const m of ["general", "detailed"] as const) {
              const storedCitedMode = data.citedModes?.[m];
              if (storedCitedMode) {
                const prev = Array.isArray(citedVersionsMap[m]) ? citedVersionsMap[m] : [];
                seeded[m] = {
                  kind: "cited",
                  cited: storedCitedMode as LessonCitedExplanation,
                  version: prev.length + 1,
                  previousVersions: prev as ExplanationVersion[],
                };
              }
            }
            if (Object.keys(seeded).length > 0) {
              setLinkedModes(seeded);
              setAllVersions((prev) => ({
                ...prev,
                ...Object.fromEntries(Object.entries(seeded).map(([m, p]) => [m, p.previousVersions])),
              }));
            }
          } else {
            void generateCited();
          }
        } else {
          // نرصّ كل الأوضاع المخزّنة (القديمة + الثلاثة الجديدة) — التبديل فوري من غير نداء.
          const storedModeKeys = ["simple", "academic", "visual", "practical", "general", "summary", "detailed"] as const;
          const storedModes: Partial<Record<NonNullable<SmartViewMode>, string>> = {};
          for (const key of storedModeKeys) {
            const value = stored.modes?.[key];
            if (typeof value === "string" && value.trim()) storedModes[key] = value;
          }
          if (storedModes.simple) {
            setModeContent(storedModes);
            setActiveMode("simple");
            setSourceMeta({ cached: true, version: null });
          } else if (storedModes.general) {
            setModeContent(storedModes);
            setActiveMode("general");
            setSourceMeta({ cached: true, version: null });
          } else {
            // 🚪 بوابة مصدر الشرح: مفيش شرح متولد ولا مادة — نسأل الطالب الأول
            //    بدل التوليد التلقائي (رحلة الدرس — محطة 1).
            setGateNoStoredExplanation(true);
          }
        }
      } catch {
        // فشل قراءة الحالة — نرجع لسلوك المحتوى العادي (كاش محلي/توليد).
        void fetchContent("simple");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- كل الدوال بتتغير هوية كل رندر؛ التشغيل المقصود مرة واحدة عند فتح الدرس.
  }, [dayId]);

  const content = activeMode ? (modeContent[activeMode] ?? null) : null;

  // 🎚️ العرض الفعلي في مسار المصدر الأساسي (مربوط أو مادة مرفوعة): وضع من الثلاثة أو العرض الأساسي.
  const linkedPayload = activeMode && isExplanationMode(activeMode) ? linkedModes[activeMode] ?? null : null;
  const displayCited = linkedPayload?.kind === "cited" ? linkedPayload.cited : cited;
  // 📄 مسار المصدر الأساسي: مادة الطالب المرفوعة (أولوية) أو المحاضرة المرتبطة.
  const hasCitedSource = Boolean(link || sourceMaterial);
  const displayText = hasCitedSource
    ? linkedPayload
      ? linkedPayload.kind === "cited"
        ? citedToText(linkedPayload.cited)
        : linkedPayload.text
      : displayCited
        ? citedToText(displayCited)
        : null
    : content;

  // ⚠️ الشرح قديم؟ (المادة اتغيرت بعد آخر توليد — تنبيه + إعادة توليد، مش مسح).
  const materialStale = Boolean(
    sourceMaterial && generatedAt && new Date(generatedAt).getTime() < new Date(sourceMaterial.uploadedAt).getTime()
  );

  // 📄 ملف المادة لعارض المحاضرة (split view) — سلسلة الاشتقاق:
  //    1) source_material.fileId المخزَّن (المواد الجديدة + دمج الـ fallback
  //    السيرفري في الـ boot) · 2) مطابقة اسم الملف مع ملفات مساحة العمل
  //    (الكلاينتية — آخر طبقة أمان). مفيش تطابق ⇒ null (اللوحة تختفي).
  const materialFileId =
    sourceMaterial?.fileId ??
    (sourceMaterial
      ? (workspaceFiles.find((f) => f.originalName === sourceMaterial.fileName)?.id ?? null)
      : null);

  // 🗺️ P1-4 — تغذية الـ Navigator: الأقسام من الشرح المخزّن (cited أو markdown)
  // + توقيت الفيديو المحاذاة من التفريغ (P3).
  useEffect(() => {
    const sections = extractOutline({ cited: displayCited, modes: modeContent }).map((section) => ({
      ...section,
      videoT: videoTByHeading[section.heading] ?? null,
    }));
    studio.setOutline(sections);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- بنحدّث الـ outline لما المحتوى نفسه يتغير بس.
  }, [displayCited, modeContent, videoTByHeading]);

  // 🧭 تتبّع القسم الحالي — أعلى heading ظاهر في الشرح (للـ Navigator والـ Resume).
  const sectionTrackRef = useRef<HTMLDivElement | null>(null);  useEffect(() => {
    const root = sectionTrackRef.current;
    if (!root || typeof IntersectionObserver === "undefined") return;
    const headings = Array.from(root.querySelectorAll<HTMLElement>("h4[id^='sec-']"));
    if (headings.length === 0) return;
    const visible = new Map<string, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.set(entry.target.id, entry.intersectionRatio);
          else visible.delete(entry.target.id);
        }
        if (visible.size > 0) {
          const top = Array.from(visible.entries()).sort((a, b) => b[1] - a[1])[0][0];
          studio.setCurrentSectionId(top);
        }
      },
      { rootMargin: "-10% 0px -60% 0px", threshold: [0, 0.25, 0.5] }
    );
    headings.forEach((h) => observer.observe(h));
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- إعادة الربط لما المحتوى يتغير بس.
  }, [displayText, displayCited]);

  // 🎚️ مستوى الشرح + طريقة الشرح — P2: الأوضاع الثلاثة بتحدد الوضع ومستواه.
  useEffect(() => {
    if (activeMode && isExplanationMode(activeMode)) {
      studio.setExplanationMode(activeMode);
      studio.setExplanationLevel(activeMode === "general" ? "simplified" : activeMode === "summary" ? "standard" : "deep_dive");
    } else {
      const level = activeMode === "simple" ? "simplified" : activeMode === "practical" ? "practical" : "standard";
      studio.setExplanationLevel(level);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- التزامن مع الوضع النشط فقط.
  }, [activeMode]);

  // 🧠 snapshot الشرح المخزّن — الـ Tutor بيبقى واعي بالشرح المعروض (مطلب P2).
  useEffect(() => {
    studio.setExplanationSnapshot(displayText);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- بنحدّث الـ snapshot لما المحتوى نفسه يتغير بس.
  }, [displayText]);

  // أربع طرق لشرح نفس الحاجة — مش تسلسل، فمفيش أرقام ولا أيقونات، الاسم لوحده كفاية
  const tabs: { id: NonNullable<SmartViewMode>; label: string }[] = [
    { id: "simple", label: "شرح" },
    { id: "practical", label: "عملي" },
    { id: "visual", label: "مرئي" },
    { id: "academic", label: "أكاديمي" },
  ];

  const panelVisible = hasCitedSource
    ? Boolean(cited || displayCited || linkedPayload || contentError || loading)
    : Boolean(activeMode);

  // ── P2: طريقة الشرح — الأوضاع الثلاثة مصدر واحد للمحرك (Learn والـ Tutor) ──
  const activeIsExplanationMode = Boolean(activeMode && isExplanationMode(activeMode));
  const activeVersions = activeMode && isExplanationMode(activeMode) ? allVersions[activeMode] ?? [] : [];
  const sourceLabel = sourceMaterial
    ? "من مادة الطالب"
    : link
      ? linkedPayload
        ? "من التفريغ المرتبط"
        : "المحاضرة المرتبطة"
      : sourceMeta.cached === false
        ? "توليد جديد"
        : "الشرح المخزّن";
  const hasActiveExplanationContent =
    activeIsExplanationMode &&
    Boolean(activeMode && (modeContent[activeMode] ?? (isExplanationMode(activeMode) ? linkedModes[activeMode] : undefined)));

  /** صف «طريقة الشرح» — نفس الأزرار في المسار المربوط وغير المربوط (نفس المحرك). */
  const explanationModeControls = (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-bold text-ink-soft shrink-0">طريقة الشرح:</span>
        {EXPLANATION_MODES.map((mode) => (
          <button
            key={mode}
            onClick={() => handleModeClick(mode)}
            aria-pressed={activeMode === mode}
            className={`text-[11.5px] font-bold px-3 py-1.5 rounded-[6px] border transition ${
              activeMode === mode
                ? "bg-ink text-paper-2 border-ink"
                : "bg-paper border-rule text-ink-soft hover:text-ink hover:bg-paper-3"
            }`}
          >
            {EXPLANATION_MODE_LABELS[mode]}
          </button>
        ))}
        {hasActiveExplanationContent && (
          <button
            onClick={regenerate}
            disabled={loading}
            className="btn btn-quiet text-[11px] px-2.5 py-1.5 shrink-0"
            title="توليد صياغة جديدة — الإصدار القديم بيتحفظ في الإصدارات السابقة"
          >
            ♻️ أعد الشرح
          </button>
        )}
      </div>
      {/* 🌐 لغة الشرح (مطلب «الشرح واعي بلغة المادة»): نفس المادة / العربية / English —
          الاختيار بيتحفظ لكل درس في lesson_content.explanation_lang */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-bold text-ink-soft shrink-0">لغة الشرح:</span>
        {EXPLANATION_LANGUAGE_CHOICES.map((choice) => (
          <button
            key={choice}
            onClick={() => handleLanguageChange(choice)}
            aria-pressed={explanationLangChoice === choice}
            className={`text-[11px] font-bold px-2.5 py-1 rounded-[6px] border transition ${
              explanationLangChoice === choice
                ? "bg-ink text-paper-2 border-ink"
                : "bg-paper border-rule text-ink-soft hover:text-ink hover:bg-paper-3"
            }`}
          >
            {EXPLANATION_LANGUAGE_LABELS[choice]}
          </button>
        ))}
        {explanationLangChoice === "auto" && detectedLanguage && (
          <span className="tag tag-quiet">
            لغة المادة: {detectedLanguage === "en" ? "English" : "العربية"} — الشرح هيتولّد بنفس لغتها
          </span>
        )}
      </div>
      {/* ❓ سؤال اللغة — أول ما نكتشف مادة غير عربية والمستخدم مختارش حاجة */}
      {detectedLanguage === "en" && explanationLangChoice === "auto" && (
        <div className="rounded-xl border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--accent)_8%,transparent)] p-3 space-y-2">
          <p className="text-[12px] font-bold text-ink">المادة دي بالإنجليزي — تحب الشرح إزاي؟</p>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={() => handleLanguageChange("en")}
              disabled={loading}
              className="btn btn-marker text-[11px] px-3 py-1.5"
              title="الشرح بيتولّد بالإنجليزي — نفس لغة المادة"
            >
              English — نفس المادة
            </button>
            <button
              onClick={() => handleLanguageChange("ar")}
              disabled={loading}
              className="btn btn-quiet text-[11px] px-3 py-1.5"
              title="الشرح بيتولّد بالعربي مع المصطلحات التقنية بالإنجليزية"
            >
              بالعربي
            </button>
          </div>
        </div>
      )}
      {/* 🏷️ شفافية المصدر — الطالب عارف الشرح جاي منين دايمًا */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="tag tag-quiet">المصدر: {sourceLabel}</span>
        {/* 🏁 رحلة الدرس: شارة الإكمال السيرفري + زر إعادة فتح بوابة المصدر (بدون مسح حالة). */}
        {studio.lessonCompletion && <span className="tag tag-quiet">درس مكتمل 🎉</span>}
        <button
          onClick={() => {
            setSourceGateOpen(true);
            setGateMaterialView(false);
          }}
          disabled={loading || materialBusy}
          className="btn btn-quiet text-[10.5px] px-2 py-1 ms-auto"
          title="إعادة فتح بوابة مصدر الشرح — كل الحالة القديمة بتفضل محفوظة"
        >
          تغيير مصدر الشرح
        </button>
        {activeIsExplanationMode && sourceMeta.version != null && (
          <span className="tag tag-quiet">إصدار {sourceMeta.version}</span>
        )}
        {activeVersions.length > 0 && (
          <button
            onClick={() => setShowVersions((v) => !v)}
            aria-expanded={showVersions}
            className="btn btn-quiet text-[10.5px] px-2 py-1"
          >
            {showVersions ? "إخفاء الإصدارات السابقة" : `الإصدارات السابقة (${activeVersions.length})`}
          </button>
        )}
      </div>
      {activeIsExplanationMode && showVersions && activeVersions.length > 0 && (
        <div className="space-y-1.5 rounded-xl border border-rule bg-paper-2 p-2.5">
          <p className="text-[10.5px] text-ink-soft">صياغات سابقة لنفس الوضع — محفوظة، مش بتتمسح:</p>
          {activeVersions.map((v, i) => (
            <details key={i} className="rounded-lg border border-rule bg-paper px-2.5 py-1.5">
              <summary className="text-[11px] font-bold text-ink cursor-pointer">
                إصدار سابق{v.generatedAt ? ` — ${new Date(v.generatedAt).toLocaleDateString("ar-EG")}` : ""}
              </summary>
              <p className="mt-1.5 text-[11px] text-ink-soft leading-relaxed whitespace-pre-wrap line-clamp-8">{v.text}</p>
            </details>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div dir="rtl">
      <div className="flex justify-end mb-1 gap-1.5 flex-wrap items-center">
        <LessonPrintExport
          title={topic}
          subject={subject}
          sourceLabel={sourceLabel}
          explanation={displayText}
          explanationCited={displayCited}
          summary={summaries?.[activeSummaryKind] ?? null}
          summaryLabel={summaries?.[activeSummaryKind] ? SUMMARY_KIND_LABELS[activeSummaryKind] : null}
        />
        <NotesSplitToggle
          className="btn btn-quiet text-xs px-2.5 py-1.5"
          label="🖥️ نوت جانبية — تقسيم الشاشة"
        />
        <OpenNotesBeside
          className="btn btn-quiet text-xs px-2.5 py-1.5"
          label="📝 نوت في نافذة"
        />
      </div>

      {/* 🚪 بوابة مصدر الشرح (رحلة الدرس — محطة 1) — تظهر أول فتح بدون شرح متولد
          ولا مادة، أو يدويًا من زر «تغيير مصدر الشرح» (بيحافظ على كل الحالة). */}
      {showSourceGate && (
        <div className="mb-3 rounded-[var(--r-sm)] border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[color-mix(in_srgb,var(--accent)_8%,transparent)] p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="eyebrow eyebrow-flush mb-1">مصدر الشرح</p>
              <p className="text-[13px] font-bold text-ink">منين عايز نشرح لك الدرس ده؟</p>
            </div>
            {/* إغلاق يدوي — الحالة القديمة بتفضل زي ما هي (مفيش مسح). */}
            {sourceGateOpen && (
              <button
                onClick={() => {
                  setSourceGateOpen(false);
                  setGateMaterialView(false);
                }}
                className="btn btn-quiet text-[11px] px-2.5 py-1 shrink-0"
              >
                إلغاء
              </button>
            )}
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <button
              onClick={chooseAiSource}
              disabled={loading || materialBusy}
              className="btn btn-marker text-xs px-4 py-2.5 flex-1"
              title="شرح من الموضوع والوصف — يبدأ فورًا"
            >
              🤖 اشرحني بالذكاء الاصطناعي
            </button>
            <button
              onClick={() => setGateMaterialView((v) => !v)}
              disabled={loading || materialBusy}
              aria-expanded={gateMaterialView}
              className="btn btn-quiet text-xs px-4 py-2.5 flex-1"
            >
              📚 اشرح من محاضرة/مصدر
            </button>
          </div>
          {/* 📚 مسار المصدر: رفع/لصق · مكتبة مساحة العمل · المحاضرة المرتبطة */}
          {gateMaterialView && (
            <div className="space-y-2.5 rounded-[var(--r-sm)] border border-rule bg-paper p-3">
              <p className="text-[11.5px] font-bold text-ink">١) ارفع ملف PDF نصي أو الصق نص المادة</p>
              <div className="flex flex-wrap items-center gap-2">
                <label className="btn btn-marker text-xs px-3.5 py-2 cursor-pointer">
                  {materialBusy ? "بيشتغل…" : "📄 ارفع ملف"}
                  <input
                    type="file"
                    accept=".pdf,.txt,.md,.docx,.pptx,application/pdf,text/plain,text/markdown"
                    className="hidden"
                    disabled={materialBusy}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void uploadSourceMaterial(file);
                      e.target.value = "";
                    }}
                  />
                </label>
                <button
                  onClick={() => setShowPasteInput((v) => !v)}
                  disabled={materialBusy}
                  className="btn btn-quiet text-xs px-3 py-2"
                >
                  {showPasteInput ? "إخفاء اللصق" : "📋 الصق نص"}
                </button>
              </div>
              {showPasteInput && (
                <div className="space-y-2">
                  <textarea
                    value={pasteText}
                    onChange={(e) => setPasteText(e.target.value)}
                    rows={5}
                    placeholder="الصق نص المادة هنا (فاصل بين الفقرات = سطر فاضي)…"
                    className="w-full rounded-[var(--r-sm)] border border-rule bg-paper-2 p-2.5 text-[12px] text-ink leading-relaxed"
                  />
                  <button
                    onClick={() => void setMaterialFromPaste()}
                    disabled={materialBusy || !pasteText.trim()}
                    className="btn btn-marker text-xs px-3.5 py-2"
                  >
                    اعتمد النص كمادة الدرس
                  </button>
                </div>
              )}
              {materialError && <p className="text-[11.5px] text-ink-soft">{materialError}</p>}

              {workspaceFiles.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11.5px] font-bold text-ink">٢) أو اختار من مكتبة مساحة العمل</p>
                  <ul className="space-y-1">
                    {workspaceFiles.map((file) => (
                      <li
                        key={file.id}
                        className="flex flex-wrap items-center gap-2 rounded-[var(--r-sm)] border border-rule bg-paper px-3 py-1.5"
                      >
                        <span className="tag tag-quiet shrink-0">{file.fileType}</span>
                        <span className="text-[11.5px] font-bold text-ink truncate flex-1 min-w-[8rem]">{file.originalName}</span>
                        <button
                          onClick={() => {
                            setMaterialBusy(true);
                            setMaterialError(null);
                            setMaterialFromFileId(file.id)
                              .catch((error: unknown) =>
                                setMaterialError(error instanceof Error ? error.message : "مقدرنش نعتمد الملف. جرّب تاني.")
                              )
                              .finally(() => setMaterialBusy(false));
                          }}
                          disabled={materialBusy}
                          className="btn btn-quiet text-[11px] px-2.5 py-1 shrink-0"
                          title="اعتماد الملف كمادة الدرس — بنفس مسار الرفع/الاستخراج"
                        >
                          استخدم كمصدر
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="space-y-1.5">
                <p className="text-[11.5px] font-bold text-ink">
                  {workspaceFiles.length > 0 ? "٣) أو اربط محاضرة" : "٢) أو اربط محاضرة"}
                </p>
                <button
                  onClick={() => setLinkModalOpen(true)}
                  disabled={loading || linkBusy}
                  className="btn btn-quiet text-xs px-3.5 py-2"
                  title="اربط محاضرة عندها تفريغ — الشرح هيبني على التفريغ"
                >
                  🔗 اربط بمحاضرة
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ─── زون أ — بانر المادة/المصدر: سطر واحد صغير (مش كارت كبير) ─── */}
      {(sourceMaterial || link) && (
        <div className="flex flex-wrap items-center gap-1.5 bg-paper border border-rule px-3 py-1.5 rounded-[var(--r-sm)] text-[11.5px]">
          {sourceMaterial && (
            <span className="inline-flex items-center gap-1.5 min-w-0" title={sourceMaterial.fileName}>
              <span aria-hidden>📄</span>
              <span className="truncate max-w-[16rem] font-bold text-ink">
                {sourceMaterial.fileName} ({sourceMaterial.pageCount}{" "}
                {sourceMaterial.kind === "pptx" ? "شريحة" : sourceMaterial.kind === "docx" ? "فقرة" : "صفحة"})
              </span>
            </span>
          )}
          {sourceMaterial && sourceMaterial.unread.length > 0 && (
            <span className="tag tag-quiet" title="صفحات PDF ممسوحة ضوئيًا ومتقراتش">
              صفحات متقراتش: {sourceMaterial.unread.join("، ")}
            </span>
          )}
          {link && (
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <span aria-hidden>🎙️</span>
              <span className="truncate max-w-[14rem] font-bold text-ink">{link.lectureTitle}</span>
            </span>
          )}
          {materialStale && (
            <span className="text-ink" title="أعد التوليد عشان يلتزم بالنسخة الجديدة">
              ⚠️ الشرح من نسخة قديمة من المادة
            </span>
          )}
          <div className="flex flex-wrap items-center gap-1.5 ms-auto">
            {sourceMaterial && (
              <>
                <button
                  onClick={() => void generateCited(true)}
                  disabled={loading || materialBusy}
                  className="btn btn-quiet text-[11px] px-2.5 py-1 shrink-0"
                >
                  أعد التوليد من المادة
                </button>
                <button
                  onClick={() => void removeSourceMaterial()}
                  disabled={loading || materialBusy}
                  className="btn btn-quiet text-[11px] px-2.5 py-1 shrink-0"
                >
                  أزل المادة
                </button>
              </>
            )}
            {link && (
              <>
                <button
                  onClick={() => setLinkModalOpen(true)}
                  disabled={loading || linkBusy}
                  className="btn btn-quiet text-[11px] px-2.5 py-1 shrink-0"
                >
                  غيّر المحاضرة
                </button>
                <button
                  onClick={() => void handleUnlink()}
                  disabled={loading || linkBusy}
                  className="btn btn-quiet text-[11px] px-2.5 py-1 shrink-0"
                >
                  افصل
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* ─── زون 1 — شريط خيارات واحد مطوي («خيارات العرض ▾»): وضع الشرح + اللغة +
          الطريقة + تغيير مصدر الشرح — صف واحد صغير بدل 5 صفوف دايمًا ظاهرة.
          🚪 الجيت مفتوح ⇒ مخفي عشان ما تتعدّيش البوابة. ─── */}
      {!showSourceGate && (
        <div className="rounded-[var(--r-sm)] border border-rule bg-paper">
          <button
            onClick={() => setOptionsOpen((v) => !v)}
            aria-expanded={optionsOpen}
            className="w-full flex items-center justify-between gap-2 px-3 py-2 text-[11.5px] font-bold text-ink"
          >
            <span>⚙️ خيارات العرض</span>
            <span aria-hidden className="text-ink-soft">{optionsOpen ? "▴" : "▾"}</span>
          </button>
          {optionsOpen && (
            <div className="px-3 pb-3 pt-2.5 border-t border-rule space-y-2.5">
              {explanationModeControls}
              {/* الطريقة (الأوضاع الأربعة) — في مسار غير المربوط/المادة بس */}
              {!hasCitedSource && (
                <div className="flex items-center gap-1.5">
                  {/* التاب المفتوح بيتعلّم بالحبر: bg-ink — الأصفر مش لون "المختار" */}
                  <div className="flex items-center gap-1 bg-paper-2 border border-rule p-1 rounded-[var(--r-sm)] flex-1">
                    {tabs.map((tab) => (
                      <button
                        key={tab.id}
                        onClick={() => handleModeClick(tab.id)}
                        aria-pressed={activeMode === tab.id}
                        className={`mono flex-1 px-2 py-2 rounded-[6px] transition ${
                          activeMode === tab.id ? "bg-ink text-paper-2" : "text-ink-soft hover:text-ink hover:bg-paper-3"
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                  <button
                    onClick={() => setLinkModalOpen(true)}
                    disabled={loading}
                    className="btn btn-quiet text-xs px-3 py-2 shrink-0"
                    title="اربط المحاضرة بالدرس"
                  >
                    🔗 اربط بمحاضرة
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <AnimatePresence mode="wait">
        {panelVisible && (
          <motion.div
            key={hasCitedSource ? "cited" : activeMode}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2 }}
            className="mt-3 bg-paper border border-rule p-4 rounded-[var(--r-sm)]"
          >
            {/* 🏷️ شفافية المصدر — كل شرح معروض عليه badge مصدره (مطلب P2) */}
            <div className="mb-2.5">
              <span className="tag tag-quiet">المصدر: {sourceLabel}</span>
            </div>
            <AskSelection>
            {loading ? (
              <div className="py-8 text-center flex flex-col items-center gap-2.5">
                <span className="w-4 h-4 border-2 border-rule border-t-redpen rounded-full animate-spin" />
                <p className="tag justify-center">{hasCitedSource ? "بيجهّز الشرح من المصدر الأساسي" : "بيجهّز الشرح"}</p>
              </div>
            ) : hasCitedSource ? (
              linkedPayload ? (
                /* 🎚️ وضع من الأوضاع الثلاثة فوق المصدر الأساسي — المراجع متحقَّقة منه برضه */
                linkedPayload.kind === "cited" ? (
                  link && linkedAudio?.lectureId === link.lectureId && linkedAudio.hasAudio ? (
                    <LectureCitationProvider>
                      <div className="space-y-3">
                        <LectureAudioPlayer
                          lectureId={link.lectureId}
                          durationSeconds={null}
                          segments={linkedAudio.segments}
                        />
                        <LinkedCitedView cited={linkedPayload.cited} lectureId={link.lectureId} summary={null} />
                      </div>
                    </LectureCitationProvider>
                  ) : (
                    <LessonCitedExplanationView
                      cited={linkedPayload.cited}
                      lectureId={link?.lectureId ?? null}
                      summary={null}
                      renderAfterSection={renderCheckpointAfterSection}
                    />
                  )
                ) : (
                  <div ref={sectionTrackRef} className="text-[12.5px] text-ink leading-relaxed">
                    {renderMarkdownWithCheckpoints(linkedPayload.text)}
                  </div>
                )
              ) : displayCited ? (
                link && linkedAudio?.lectureId === link.lectureId && linkedAudio.hasAudio ? (
                  <LectureCitationProvider>
                    <div className="space-y-3">
                      <LectureAudioPlayer
                        lectureId={link.lectureId}
                        durationSeconds={null}
                        segments={linkedAudio.segments}
                      />
                      <LinkedCitedView cited={displayCited} lectureId={link.lectureId} summary={summary} />
                    </div>
                  </LectureCitationProvider>
                ) : (
                  <LessonCitedExplanationView
                    cited={displayCited}
                    lectureId={link?.lectureId ?? null}
                    summary={summary}
                    renderAfterSection={renderCheckpointAfterSection}
                  />
                )
              ) : contentError ? (
                <div className="py-6 text-center space-y-3">
                  <p className="text-[12.5px] text-ink-soft">{contentError}</p>
                  <div className="flex items-center justify-center gap-2">
                    <button onClick={() => void generateCited()} className="btn btn-quiet text-xs px-3.5 py-2">
                      جرّب تاني
                    </button>
                    <button onClick={() => setLinkModalOpen(true)} className="btn btn-quiet text-xs px-3.5 py-2">
                      غيّر المحاضرة
                    </button>
                  </div>
                </div>
              ) : null
            ) : contentError && !content ? (
              <div className="py-6 text-center space-y-3">
                <p className="text-[12.5px] text-ink-soft">{contentError}</p>
                <button onClick={retryFetch} className="btn btn-quiet text-xs px-3.5 py-2">
                  جرّب تاني
                </button>
              </div>
            ) : (
              <>
                <div ref={sectionTrackRef} className="text-[12.5px] text-ink-soft leading-relaxed">{content && renderMarkdownWithCheckpoints(content)}</div>
                {/* القراءة بصوت عالي: مفيدة وإنت بتكتب كود وعينك على الإيديتور.
                    resetKey = التاب، فلو بدّلت النمط القراءة القديمة تقف. */}
                {content && (
                  <div className="mt-4 pt-3.5 border-t border-rule space-y-2.5">
                    <ReadAloud text={content} resetKey={activeMode ?? ""} />
                    {/* الشرح ده يبقى عرض شرائح — الشرح نفسه بيتبعت كمصدر
                        عشان الشرائح تطلع من كلام الدرس مش من معرفة عامة. */}
                    <button
                      onClick={() => {
                        setSlidesSeed(`${topic}${subject ? ` — ${subject}` : ""}`, content);
                        router.push("/dashboard/slides");
                      }}
                      className="btn btn-quiet text-xs px-3.5 py-2"
                    >
                      <span aria-hidden>🖥️</span>
                      اعمل عرض من الشرح ده
                    </button>
                  </div>
                )}
                {/* 📝 أضف للنوتة (P1-6) — المعاينة قبل الإضافة جوه NotebookPanel
                    + 🃏/❓ التحويل (P4): فلاش كارد/MCQ من الشرح المعروض */}
                <div className="mt-3">
                  <AddToNotebookMenu
                    dayId={dayId}
                    convertSource={() => displayText}
                    buildDraft={() => {
                      const text = displayText ?? summary ?? "";
                      if (!text.trim()) return null;
                      return {
                        title: topic,
                        body: text,
                        source: "الشرح",
                      };
                    }}
                  />
                </div>
              </>
            )}
            </AskSelection>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ─── زون 3 — شريط الشرائح أسفل: اشرح جنب كل شريحة · فهمتها · اشرح الكل · تقدم
          + لوحة PDF الـ split جنب الشرح (لما ملف المادة يتبقى موجود — fileId). ─── */}
      {sourceMaterial && (
        <UnitSlideExplorer
          dayId={dayId}
          material={sourceMaterial}
          mode={(isExplanationMode(activeMode) ? activeMode : "general") as ExplanationMode}
          onModeChange={(m) => void handleModeClick(m)}
          initialStatuses={unitStatuses}
          reloadNonce={langNonce}
          fileId={materialFileId}
        />
      )}

      {/* 🧰 أدوات إضافية — مطوية: خريطة المفاهيم · تحقق الأقسام · الملخصات · المقارنة · مصادر الدرس */}
      <details className="sheet-card p-5 sm:p-6">
        <summary className="text-[12.5px] font-bold text-ink cursor-pointer select-none">
          🧰 أدوات إضافية — خريطة مفاهيم · تحقق سريع · ملخصات · مقارنة · مصادر
        </summary>
        <div className="mt-4 space-y-4">
      {/* 🗺️ خريطة المفاهيم (Mind Map) — من الشرح المعروض، بدون AI */}
      <div className="sheet-card p-5 sm:p-6">
        <MindMapView topic={topic} markdown={displayText} />
      </div>

      {/* ✅ أسئلة الأقسام (Checkpoints) — سؤال تحقق اختياري بعد كل قسم (مش بوابة) */}
      <div className="sheet-card p-5 sm:p-6 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <p className="eyebrow eyebrow-flush mb-0">تحقق سريع من الأقسام</p>
          <button
            onClick={() => void loadCheckpoints(checkpoints.length > 0)}
            disabled={checkpointsLoading}
            className="btn btn-quiet text-[11px] px-2.5 py-1 ms-auto"
            title="سؤال واحد لكل قسم — يتولّد في نداء واحد ويخزّن مرة"
          >
            {checkpointsLoading ? "بيجهّز الأسئلة…" : checkpoints.length > 0 ? "♻️ أسئلة جديدة" : "جهّز أسئلة الأقسام"}
          </button>
        </div>
        <p className="text-[11.5px] text-ink-soft leading-relaxed">
          سؤال قصير بعد كل قسم في الشرح — اختياري مش بوابة إكمال، وإجاباتك الغلط بتظهر كنقاط تحسين في الـ Navigator.
        </p>
        {checkpoints.length > 0 && (
          <p className="text-[11.5px] text-ink-soft">
            {checkpoints.length} سؤال جاهزين — موجودين بعد كل قسم جوّه الشرح فوق.
          </p>
        )}
      </div>

      {/* 📋 الملخصات بأشكالها الأربعة (P4) — تتولد مرة واحدة وتخزّن في الداتابيز */}
      <div className="sheet-card p-5 sm:p-6 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <p className="eyebrow eyebrow-flush mb-0">الملخصات</p>
          {summaries && (
            <button
              onClick={() => void loadSummaries(true)}
              disabled={summariesLoading}
              className="btn btn-quiet text-[11px] px-2.5 py-1 ms-auto"
              title="توليد صياغات جديدة — القديمة بتتفوق لحد التوليد الجديد"
            >
              ♻️ أعد التوليد
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {SUMMARY_KINDS.map((kind) => (
            <button
              key={kind}
              onClick={() => setActiveSummaryKind(kind)}
              aria-pressed={activeSummaryKind === kind}
              disabled={!summaries?.[kind]}
              className={`text-[11.5px] font-bold px-3 py-1.5 rounded-[6px] border transition disabled:opacity-40 disabled:cursor-not-allowed ${
                activeSummaryKind === kind && summaries?.[kind]
                  ? "bg-ink text-paper-2 border-ink"
                  : "bg-paper border-rule text-ink-soft hover:text-ink hover:bg-paper-3"
              }`}
            >
              {SUMMARY_KIND_LABELS[kind]}
            </button>
          ))}
          {!summaries && (
            <button
              onClick={() => void loadSummaries()}
              disabled={summariesLoading}
              className="btn btn-marker text-xs px-3.5 py-2"
            >
              {summariesLoading ? "بيجهّز الملخصات…" : "جهّز الملخصات"}
            </button>
          )}
        </div>
        {summariesError && <p className="text-[11.5px] text-ink-soft">{summariesError}</p>}
        {summaries?.[activeSummaryKind] && (
          <div className="rounded-[var(--r-sm)] border border-rule bg-paper-2 p-3.5">
            <span className="tag tag-quiet mb-2 inline-block">الملخص المخزّن — متولّد مرة وخزّن</span>
            <AskSelection>
              <div className="text-[12.5px] text-ink leading-relaxed">{renderMarkdownLite(summaries[activeSummaryKind] as string)}</div>
            </AskSelection>
            <div className="mt-3">
              <AddToNotebookMenu
                dayId={dayId}
                label="حوّل الملخص"
                convertSource={() => summaries[activeSummaryKind] ?? null}
                buildDraft={() => {
                  const text = summaries[activeSummaryKind] ?? "";
                  if (!text.trim()) return null;
                  return { title: topic, body: text, source: `الملخص (${SUMMARY_KIND_LABELS[activeSummaryKind]})` };
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* ⚖️ Compare Mode — «قارن بين X وY» (توليد مخزّن + تحويل للنوتة) */}
      <div className="sheet-card p-5 sm:p-6">
        <CompareCard dayId={dayId} topic={topic} subject={subject} />
      </div>

      {/* 📚 مصادر الدرس (P2 + Content Pipeline) — مادة الدرس المرفوعة + المحاضرة المرتبطة + ملفات المادة */}
      <div className="sheet-card p-5 sm:p-6 space-y-3">
        <p className="eyebrow eyebrow-flush mb-0">مصادر الدرس</p>

        {/* 📄 مادة الدرس المرفوعة — المصدر الأساسي للشرح (Content Pipeline) */}
        <div className="space-y-2">
          {sourceMaterial ? (
            <div className="flex flex-wrap items-center gap-2 rounded-[var(--r-sm)] border border-rule bg-paper px-3.5 py-2.5">
              <span className="tag tag-quiet shrink-0">{sourceMaterial.kind}</span>
              <span className="text-[12px] font-bold text-ink truncate flex-1 min-w-[8rem]">
                {sourceMaterial.fileName} — {sourceMaterial.pageCount} وحدة
              </span>
              {materialStale && <span className="tag tag-quiet">الشرح من نسخة قديمة</span>}
              <button
                onClick={() => void removeSourceMaterial()}
                disabled={materialBusy}
                className="btn btn-quiet text-[11px] px-2.5 py-1 shrink-0"
              >
                إزالة
              </button>
            </div>
          ) : (
            <div className="rounded-[var(--r-sm)] border border-rule bg-paper p-3.5 space-y-2">
              <p className="text-[12px] text-ink leading-relaxed">
                ارفع مادة الدرس (PDF نصي / Word / عرض تقديمي) أو الصق النص — والشرح هيلتزم بمحتواها كمصدر أساسي بمراجع «صفحة/شريحة».
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <label className="btn btn-marker text-xs px-3.5 py-2 cursor-pointer">
                  {materialBusy ? "بيشتغل…" : "📄 ارفع ملف"}
                  <input
                    type="file"
                    accept=".pdf,.txt,.md,.docx,.pptx,application/pdf,text/plain,text/markdown"
                    className="hidden"
                    disabled={materialBusy}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void uploadSourceMaterial(file);
                      e.target.value = "";
                    }}
                  />
                </label>
                <button
                  onClick={() => setShowPasteInput((v) => !v)}
                  disabled={materialBusy}
                  className="btn btn-quiet text-xs px-3 py-2"
                >
                  {showPasteInput ? "إخفاء اللصق" : "📋 الصق نص"}
                </button>
              </div>
              {showPasteInput && (
                <div className="space-y-2">
                  <textarea
                    value={pasteText}
                    onChange={(e) => setPasteText(e.target.value)}
                    rows={5}
                    placeholder="الصق نص المادة هنا (فاصل بين الفقرات = سطر فاضي)…"
                    className="w-full rounded-[var(--r-sm)] border border-rule bg-paper-2 p-2.5 text-[12px] text-ink leading-relaxed"
                  />
                  <button
                    onClick={() => void setMaterialFromPaste()}
                    disabled={materialBusy || !pasteText.trim()}
                    className="btn btn-marker text-xs px-3.5 py-2"
                  >
                    اعتمد النص كمادة الدرس
                  </button>
                </div>
              )}
              {materialError && <p className="text-[11.5px] text-ink-soft">{materialError}</p>}
            </div>
          )}
        </div>

        {link && (
          <div className="flex flex-wrap items-center gap-2 rounded-[var(--r-sm)] border border-rule bg-paper px-3.5 py-2.5">
            <span aria-hidden>🎙️</span>
            <span className="text-[12px] font-bold text-ink truncate">المحاضرة المرتبطة: {link.lectureTitle}</span>
            <button onClick={() => setLinkModalOpen(true)} className="btn btn-quiet text-[11px] px-2.5 py-1 ms-auto shrink-0">
              تغيير
            </button>
          </div>
        )}
        {workspaceFiles.length === 0 ? (
          <p className="text-[11.5px] text-ink-soft leading-relaxed">
            مفيش ملفات مرتبطة بمادة الدرس في مساحة العمل — لما ترفع ملفات المادة دي هتظهر هنا كمصادر مقترحة.
          </p>
        ) : (
          <ul className="space-y-1">
            {workspaceFiles.map((file) => (
              <li
                key={file.id}
                className="flex flex-wrap items-center gap-2 rounded-[var(--r-sm)] border border-rule bg-paper px-3.5 py-2.5"
              >
                <span className="tag tag-quiet shrink-0">{file.fileType}</span>
                <span className="text-[12px] font-bold text-ink truncate flex-1 min-w-[8rem]">{file.originalName}</span>
                <button
                  onClick={() => void openWorkspaceFile(file.id)}
                  disabled={openingFileId === file.id}
                  className="btn btn-quiet text-[11px] px-2.5 py-1 shrink-0"
                >
                  {openingFileId === file.id ? "بيفتح…" : "فتح"}
                </button>
                {!sourceMaterial && (
                  <button
                    onClick={() => {
                      setMaterialBusy(true);
                      setMaterialError(null);
                      setMaterialFromFileId(file.id).catch((error: unknown) =>
                        setMaterialError(error instanceof Error ? error.message : "مقدرنش نعتمد الملف. جرّب تاني.")
                      ).finally(() => setMaterialBusy(false));
                    }}
                    disabled={materialBusy}
                    className="btn btn-quiet text-[11px] px-2.5 py-1 shrink-0"
                    title="اعتماد الملف ده كمادة الدرس — الشرح هيتبنى عليه"
                  >
                    استخدم كمصدر
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

        {/* نهاية الأدوات الإضافية المطوية */}
        </div>
      </details>

      <LectureLinkModal
        open={linkModalOpen}
        onClose={() => {
          setLinkModalOpen(false);
          setLinkError(null);
        }}
        subjectName={subject}
        lectures={lectureOptions}
        otherLectures={otherLectures}
        suggestion={suggestion}
        currentLectureId={link?.lectureId ?? null}
        onLink={(lectureId) => void handleLink(lectureId)}
        onUnlink={() => void handleUnlink()}
        busy={linkBusy}
        error={linkError}
      />
    </div>
  );
}

// --- Types المنقولة من page.tsx (تستخدمها المكوّنات هنا) ---
export type LearningStyle = "practical" | "visual" | "academic";
/** الأوضاع الأربعة القديمة + أوضاع الشرح الثلاثة (P2: شرح عام/تلخيصي/تفصيلي) — نفس المحرك. */
type SmartViewMode = "simple" | "academic" | "visual" | "practical" | ExplanationMode | null;

/**
 * 🎚️ وضع من الأوضاع الثلاثة فوق التفريغ (الدرس المربوط):
 *   cited — توليد AI محكم بالاقتباس (عام/تفصيلي) · text — derivation نصي (تلخيصي).
 */
type LinkedModePayload =
  | { kind: "cited"; cited: LessonCitedExplanation; version: number | null; previousVersions: ExplanationVersion[] }
  | { kind: "text"; text: string; version: number | null; previousVersions: ExplanationVersion[] };

interface ResourceLink {
  title: string;
  url: string;
}

/** 📚 روابط مقترحة تلقائيًا حسب النمط (خارجية، للقراءة فقط) — من page.tsx كما هي. */
function getSuggestedResources(topic: string, subject: string, style: LearningStyle) {
  const query = encodeURIComponent(`${topic} ${subject}`);
  if (style === "visual") {
    return [
      { title: "خرائط ذهنية", icon: "🖼️", url: `https://www.google.com/search?tbm=isch&q=${query}+diagram` },
    ];
  } else if (style === "academic") {
    return [
      { title: "ملخصات PDF", icon: "📄", url: `https://www.google.com/search?q=${query}+filetype:pdf` },
      { title: "مراجع علمية", icon: "🏛️", url: `https://scholar.google.com/scholar?q=${query}` },
    ];
  }
  return [
    { title: "تمارين وتطبيقات", icon: "🖥️", url: `https://www.google.com/search?q=${query}+practical+exercises` },
  ];
}

/**
 * P1-2 — تاب Learn: الشرح (SmartContentViewer المنقول) + أدوات التخصص
 * + الموارد (resource_links + المقترحة + إضافة/حذف) — نفس ترتيب الصفحة القديمة.
 */
export default function LearnTab({
  dayId,
  topic,
  subject,
  edu,
  learningStyle,
  onLearningStyleChange,
  resourceLinks,
  onResourceLinksChange,
  specToolsCtx,
}: {
  dayId: string;
  topic: string;
  subject: string;
  edu: { stage?: string; grade?: string; track?: string; faculty?: string };
  learningStyle: LearningStyle;
  onLearningStyleChange: (style: LearningStyle) => void;
  resourceLinks: ResourceLink[];
  onResourceLinksChange: (links: ResourceLink[]) => void;
  specToolsCtx: SpecializationContext;
}) {
  const [supabase] = useState(() => createClient());
  const [newLinkTitle, setNewLinkTitle] = useState("");
  const [newLinkUrl, setNewLinkUrl] = useState("");
  const [savingLink, setSavingLink] = useState(false);
  const [showAddResourceForm, setShowAddResourceForm] = useState(false);

  // 🗃️ إضافة رابط جديد للمستودع — نفس منطق page.tsx
  const handleAddLink = async () => {
    if (!newLinkTitle.trim() || !newLinkUrl.trim()) return;
    setSavingLink(true);
    let cleanUrl = newLinkUrl.trim();
    if (!/^https?:\/\//i.test(cleanUrl)) cleanUrl = `https://${cleanUrl}`;

    const updatedLinks = [...resourceLinks, { title: newLinkTitle.trim(), url: cleanUrl }];
    const { error } = await supabase.from("study_days").update({ resource_links: updatedLinks }).eq("id", dayId);
    if (!error) {
      onResourceLinksChange(updatedLinks);
      setNewLinkTitle("");
      setNewLinkUrl("");
      setShowAddResourceForm(false);
    }
    setSavingLink(false);
  };

  // 🗃️ حذف رابط من المستودع
  const handleRemoveLink = async (index: number) => {
    const updatedLinks = resourceLinks.filter((_, i) => i !== index);
    onResourceLinksChange(updatedLinks);
    await supabase.from("study_days").update({ resource_links: updatedLinks }).eq("id", dayId);
  };

  const suggestedResources = getSuggestedResources(topic, subject, learningStyle);

  return (
    <div className="space-y-5">
      {/* Wave 1 — Lesson Specialization Tools Extension Slot */}
      <SpecializationTools ctx={specToolsCtx} />

      {/* ─── التبويبات الموحّدة: نفس learning_style الموجود ─── */}
      <div className="flex justify-center sm:justify-start">
        <LessonModeTabs
          modes={[
            { id: "academic", label: "أكاديمي" },
            { id: "visual", label: "بصري" },
            { id: "practical", label: "تطبيقي" },
          ]}
          active={learningStyle}
          onChange={(id) => onLearningStyleChange(id as LearningStyle)}
        />
      </div>

      {/* العارض الذكي */}
      <div className="sheet-card p-5 sm:p-6 space-y-4">
        <div>
          <p className="eyebrow eyebrow-flush mb-1.5">الشرح</p>
          <h2 className="h3">اقرا الدرس بالطريقة اللي تعجبك</h2>
        </div>
        <SmartContentViewer topic={topic} subject={subject} edu={edu} dayId={dayId} />
      </div>

      {/* الموارد: ليستة روابط في ورقة، مش كروت أيقونات */}
      <div className="sheet-card p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="eyebrow eyebrow-flush mb-1.5">مراجع</p>
            <h2 className="h3">موارد الدرس</h2>
          </div>
          <button
            onClick={() => setShowAddResourceForm((v) => !v)}
            aria-expanded={showAddResourceForm}
            className="btn btn-quiet text-xs px-3.5 py-2 shrink-0"
          >
            {showAddResourceForm ? "إلغاء" : "أضف رابط"}
          </button>
        </div>

        <div className="grid sm:grid-cols-2 gap-2">
          {suggestedResources.map((res, i) => (
            <a
              key={`suggested-${i}`}
              href={res.url}
              target="_blank"
              rel="noopener noreferrer"
              className="bg-paper border border-rule hover:border-rule-strong rounded-[var(--r-sm)] px-3.5 py-3 flex flex-col gap-1 transition"
            >
              <span className="tag">مقترح</span>
              <span className="text-[11.5px] font-bold text-ink truncate">{res.title}</span>
            </a>
          ))}

          {resourceLinks.map((link, i) => (
            <div
              key={`user-${i}`}
              className="relative bg-paper border border-rule hover:border-rule-strong rounded-[var(--r-sm)] px-3.5 py-3 transition"
            >
              <button
                onClick={() => void handleRemoveLink(i)}
                aria-label={`شيل ${link.title}`}
                className="mono absolute top-2 left-2 text-ink-soft hover:text-redpen w-5 h-5 flex items-center justify-center rounded-[6px] hover:bg-paper-3 transition"
              >
                ✕
              </button>
              <a href={link.url} target="_blank" rel="noopener noreferrer" className="flex flex-col gap-1">
                <span className="tag">بتاعك</span>
                <span className="text-[11.5px] font-bold text-ink truncate pe-6">{link.title}</span>
              </a>
            </div>
          ))}
        </div>

        <AnimatePresence>
          {showAddResourceForm && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              className="overflow-hidden"
            >
              <div className="flex flex-col sm:flex-row gap-2 pt-1">
                <input
                  type="text"
                  value={newLinkTitle}
                  onChange={(e) => setNewLinkTitle(e.target.value)}
                  placeholder="اسم الرابط (مثال: GitHub Repo)"
                  className="field flex-1 py-2.5 text-xs"
                />
                <input
                  type="text"
                  value={newLinkUrl}
                  onChange={(e) => setNewLinkUrl(e.target.value)}
                  placeholder="الرابط"
                  className="field flex-1 py-2.5 text-xs"
                />
                <button
                  onClick={() => void handleAddLink()}
                  disabled={savingLink || !newLinkTitle.trim() || !newLinkUrl.trim()}
                  className="btn btn-marker text-xs px-4 py-2.5 shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {savingLink ? "بيضيف" : "إضافة"}
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

export type { ResourceLink };
