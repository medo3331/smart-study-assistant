import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireUser, checkRateLimit, clampText } from "@/lib/api-guard";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { getCreditCost } from "@/lib/ai/credit-pricing";
import { aiRouter } from "@/lib/ai/router";
import { AiRouteError } from "@/lib/ai/routing";
import { AiProviderError, type AiChatMessage } from "@/lib/ai/types";
import { alertOwnerOfError, type OwnerErrorAlertInput } from "@/lib/owner/error-alerts";
import { recordAiOperation } from "@/lib/ai/operations";
import { resolveUsageRequestContext, type AiUsageContext } from "@/lib/ai/usage-context";
import {
  buildCitedMessages,
  CITED_MODE_HINTS,
  citedChunkHint,
  extractSegments,
  normalizeForMatch,
  parseCitedExplanation,
  planCitedChunks,
  type LessonCitedExplanation,
  type TimedSegment,
} from "@/lib/lesson/citations";
import {
  citedModeKey,
  citedToText,
  citedVersionsKey,
  collectCitedVersions,
  deriveSummaryFromCited,
  readCitedMode,
  readCitedVersions,
} from "@/lib/lesson/cited-derive";
import { parseJsonPayload } from "@/lib/ai/lecture-intensive";
import { SUMMARY_KINDS, type LessonSummaries } from "@/lib/lesson/summaries";
import { parseFlashcards, readFlashcards } from "@/lib/lesson/flashcards";
import {
  parseMatchingPairs,
  readMatchingPairs,
} from "@/lib/lesson/matching";
import {
  MAX_LAB_ATTEMPT_CHARS,
  MAX_LAB_PROBLEM_CHARS,
  parseLabPlan,
  parseLabVerdict,
  readLabs,
  readLatestLab,
  upsertLabSession,
  isLabKind,
  GUIDED_LAB_INSTRUCTION,
  type LabKind,
  type LabSession,
} from "@/lib/lesson/lab";
import { subjectMatches } from "@/lib/academics/subject-match";
import {
  buildComparePrompt,
  comparePairKey,
  MAX_COMPARISON_CHARS,
  MAX_CONCEPT_CHARS,
  parseComparison,
  validateCompareInput,
} from "@/lib/lesson/compare";
import { extractOutline } from "@/lib/lesson/outline";
import { alignHeadingsToTranscript } from "@/lib/lesson/video-align";
import {
  buildPlainCompletion,
  buildQuizCompletion,
  readLessonCompletion,
  type LessonCompletion,
} from "@/lib/lesson/completion";
import type { SavedLessonVideo } from "@/lib/lesson/video-server";
import {
  buildSourceMaterial,
  materialWithFileId,
  readSourceMaterial,
  type SourceMaterialUnit,
} from "@/lib/lesson/source-material";
import {
  attachSingleUnitLabel,
  buildUnitMessages,
  buildUnitTextMessages,
  firstLinesSummary,
  isUnitEntryStale,
  isUnitExplanationStyle,
  previousUnitSummaryLine,
  readUnitExplanations,
  unitCitedCorrectionMessage,
  unitEntry,
  unitStatusesForClient,
  unitToSegment,
  withUnitExplanation,
  type StoredUnitExplanation,
  type UnitExplanationStyle,
} from "@/lib/lesson/unit-explanations";
import {
  parseCheckpoints,
  readCheckpoints,
  type StoredCheckpoint,
} from "@/lib/lesson/checkpoints";
import {
  cardKey,
  readSrsState,
  reviewCard,
} from "@/lib/lesson/srs";
import {
  addBookmark,
  readBookmarks,
  removeBookmark,
} from "@/lib/lesson/bookmarks";
import { extractDocument, ExtractError } from "@/lib/extract-text";
import { readFileUrl } from "@/lib/files/storage";
import {
  detectContentLanguage,
  explanationLanguageInstruction,
  isContentLanguage,
  resolveExplanationLanguage,
  type ContentLanguage,
} from "@/lib/lesson/language";
import {
  detectContentType,
  detectTeachingProfile,
  teachingSystemPrompt,
  type ContentType,
  type TeachingProfile,
} from "@/lib/lesson/teaching-profile";
import { professorStyleDirective } from "@/lib/ai/professor-style";
import { fetchProfessorStyleForSubject } from "@/lib/ai/professor-style-server";
import {
  isExplanationMode,
  withExplanationVersion,
  readExplanationVersions,
  collectExplanationVersions,
  EXPLANATION_MODE_LABELS,
  MAX_EXPLANATION_VERSIONS,
  type ExplanationMode,
} from "@/lib/lesson/explanations";

/* ==========================================================================
   محتوى الدرس — توليد مرة واحدة + Citations (Phase 1.2 + 1.3)

   قبل هذا الراوت: كل فتحة للدرس وكل ضغطة تاب شرح كانت بتستهلك نداء AI
   جديد وتنزل من الذاكرة — نفس المحتوى بييتولّد كل مرة ويضاع.

   النموذج:
     1) GET  ?dayId= → حالة الربط (محاضرة الدرس) + قائمة محاضرات **نفس
        المادة** + اقتراح ذكي (عنوان ≈ اسم الدرس) + المحتوى المحفوظ.
     2) POST { dayId, action: "link", lectureId } → ربط/فصل المحاضرة
        بالدرس (`source_lecture_id`) + حفظ التفريغ في `transcript`
        (عشان ميتطلبش كل مرة).
     3) POST { dayId, mode, force, edu } →
        • الدرس **مربوط** ومقاطعه محفوظة: توليد الشرح **المبني على
          التفريغ** + ملخص، وكل claim بيتحقق منه السيرفر (اقتباس حرفي
          ≥ 0.6 من المقطع المشار إليه) قبل الحفظ.
        • غير مربوط: نفس تدفّق الأوضاع الأربعة (كاش → توليد → حفظ).

   الفلترة حسب المادة: `study_configs.subject` (اسم حرفي) بيتمطّط مع
   `workspace_subjects.name` + `university_subjects.name` + `lectures.subject`
   بعد التطبيع العربي — لأن ربط الدرس بالمنهج عندنا **اسم مش مفتاح**.

   الفشل أوقات كتير best-effort: migration ناقصة ما تكسرش الشاشة،
   وجدول مادة ناقص (مش مُنفَّذ) بيرجع قائمة فاضية مش خطأ.
   ========================================================================== */

export const maxDuration = 300;

/** أوضاع الشرح القديمة الأربعة — نفس تبويبات SmartContentViewer بالظبط (P1). */
const LEGACY_CONTENT_MODES = ["simple", "academic", "visual", "practical"] as const;
type LegacyContentMode = (typeof LEGACY_CONTENT_MODES)[number];

/**
 * أوضاع الشرح الثلاثة (P2 — مطلب «طريقة الشرح الجديدة»): شرح عام / تلخيصي /
 * تفصيلي — نفس محرك التوليد المخزّن، مفاتيحها جوّه `explanation` jsonb.
 */
type ContentMode = LegacyContentMode | ExplanationMode;

function isContentMode(value: unknown): value is ContentMode {
  return (
    (typeof value === "string" && (LEGACY_CONTENT_MODES as readonly string[]).includes(value)) ||
    isExplanationMode(value)
  );
}

/** شخصية الشرح — منقولة من الـ systemInstruction اللي كان بيبعته الكلاينت.
 *  قاعدة اللغة بقت ديناميكية (systemPromptFor) — مطلب «الشرح واعي بلغة المادة». */
const SYSTEM_PROMPT_BASE =
  "أنت مساعد تعليمي يكتب شرحاً واضحاً للمادة. " +
  "استخدم تنسيق Markdown بسيط: **نص عريض** للمصطلحات المهمة، وقوائم نقطية (- أو *) للنقاط، وعناوين فرعية لو الشرح طويل. " +
  "أسلوبك: هدوء واحترام ووضوح، بلا مبالغة ولا ألقاب حماسية ولا ختام تشجيعي ثابت. " +
  "خلي الشرح عملي ومفيد فعلاً مش سطحي، لكن من غير حشو زيادة عن اللزوم.";

/** System prompt بلغة الشرح المفعّلة — نفس اللغة للشرح والمصطلحات.
 *  ⚡ Adaptive Teaching Engine (المرحلة 2): تعليمات التدريس المخصصة
 *  (teachingSystemPrompt) بتتركّب **فوق** تعليمات اللغة الموجودة —
 *  null لما مفيش تخصيص فعلي (general + نص عادي). */
function systemPromptFor(lang: ContentLanguage, teachingHint?: string | null): string {
  return [SYSTEM_PROMPT_BASE, explanationLanguageInstruction(lang), teachingHint ?? ""]
    .filter(Boolean)
    .join(" ");
}

/** عبارة «بأي لغة؟» في البرومبتات الداخلية — حسب لغة الشرح المفعّلة. */
function langPhrase(lang: ContentLanguage): string {
  return lang === "en"
    ? "fully in English (technical terms as they appear in the material)"
    : "بالعربي والمصطلحات التقنية بالإنجليزية";
}

/** خريطة مراحل التعليم → اسم عربي (نفس اللي في صفحة الدرس). */
const STAGE_LABELS: Record<string, string> = {
  PRIMARY: "ابتدائي",
  PREPARATORY: "إعدادي",
  SECONDARY: "ثانوي",
  BACCALAUREATE: "بكالوريا",
  UNIVERSITY: "جامعة",
};

function eduLineFrom(edu: unknown): string {
  if (!edu || typeof edu !== "object") return "";
  const record = edu as Record<string, unknown>;
  const parts: string[] = [];
  const stage = typeof record.stage === "string" ? record.stage.trim().slice(0, 40) : "";
  const grade = typeof record.grade === "string" ? record.grade.trim().slice(0, 60) : "";
  const track = typeof record.track === "string" ? record.track.trim().slice(0, 60) : "";
  const faculty = typeof record.faculty === "string" ? record.faculty.trim().slice(0, 60) : "";
  if (stage) parts.push(STAGE_LABELS[stage] ?? stage);
  if (grade) parts.push(grade);
  if (track) parts.push(track);
  if (faculty) parts.push(faculty);
  return parts.length ? `سياق الطالب: ${parts.join(" — ")}.` : "";
}

/** برومبت كل وضع — نفس نص الصفحة القديمة، مبني على السيرفر.
 *  قاعدة اللغة مش جوّه البرومبتات — بتتضاف صريحة من systemPromptFor/langLine
 *  عشان نفس الأوضاع تشتغل عربي أو إنجليزي (مطلب لغة المادة). */
const MODE_PROMPTS: Record<ContentMode, (topic: string, subject: string, eduLine: string) => string> = {
  simple: (topic, subject, eduLine) =>
    `اشرح مفهوم "${topic}" (جزء من مادة ${subject}) بشكل مبسط في نقاط واضحة، مع مثال بسيط يوضح الفكرة. ${eduLine} حافظ على المصطلحات التقنية بالإنجليزية بين قوسين أو مباشرة (زي: Signal, System, Frequency) لأنها المصطلحات المستخدمة في المراجع والامتحانات.`,
  academic: (topic, subject, eduLine) =>
    `اشرح "${topic}" (جزء من مادة ${subject}) بأسلوب أكاديمي متعمق: عرّف المفهوم بدقة، اذكر القوانين/المعادلات الأساسية لو موجودة، وضّح الفروق بين الأنواع المختلفة لو فيه، واختم بملخص سريع. ${eduLine} مع الإبقاء على المصطلحات التقنية والرموز بالإنجليزية زي المراجع الأكاديمية القياسية.`,
  visual: (topic, subject, eduLine) =>
    `اشرح "${topic}" (جزء من مادة ${subject}) بأسلوب مرئي وتخيلي: استخدم تشبيهات من الحياة اليومية، وارسم بالكلمات مخططات نصية بسيطة (زي رسم موجة أو رسم بياني في شكل نصي) توضح الفكرة بصريًا. ${eduLine} مع إبقاء المصطلحات التقنية بالإنجليزية.`,
  practical: (topic, subject, eduLine) =>
    `اديني مثال تطبيقي حقيقي أو تمرين محلول خطوة بخطوة على "${topic}" (جزء من مادة ${subject})، زي مسألة أو سيناريو عملي بيوضح إزاي المفهوم بيتطبق فعليًا. ${eduLine} مع إبقاء المصطلحات والمعادلات بالإنجليزية.`,

  /* ── أوضاع الشرح الثلاثة (P2): شرح عام / تلخيصي / تفصيلي ── */
  general: (topic, subject, eduLine) =>
    `اشرح "${topic}" (جزء من مادة ${subject}) شرحًا عامًا: فهم أساسي مختصر يجاوب "الموضوع ده إيه وليه مهم" في نقاط واضحة قليلة، من غير استرسال ولا تفاصيل جانبية. ${eduLine} مع الإبقاء على المصطلحات التقنية بالإنجليزية.`,
  summary: (topic, subject, eduLine) =>
    `اعمل شرحًا تلخيصيًا لأهم النقاط في "${topic}" (جزء من مادة ${subject}) — مخصص للمراجعة السريعة: نقاط مركزة تغطي كل فكرة أساسية، كل نقطة سطر واحد واضح. ${eduLine} مع الإبقاء على المصطلحات التقنية بالإنجليزية.`,
  detailed: (topic, subject, eduLine) =>
    `اشرح "${topic}" (جزء من مادة ${subject}) شرحًا تفصيليًا كاملًا بعمق: قسّم الشرح لعناوين فرعية (## )، عرّف كل مفهوم بدقة، اشرح ليه وفكّر خطوة بخطوة، اذكر أمثلة محلولة وأخطاء شائعة يقع فيها الطلبة، وختم بملخص للأفكار الأساسية. ${eduLine} مع الإبقاء على المصطلحات التقنية والمعادلات بالإنجليزية.`,
};

/* ═════════════════════ مطابقة المواد (فلترة) ═════════════════════ */

/** اقتراح ذكي: عنوان المحاضرة ≈ موضوع الدرس بعد التطبيع. */
function titleMatchesLesson(title: string, topic: string): boolean {
  const t = normalizeForMatch(title);
  const p = normalizeForMatch(topic);
  if (!t || !p || p.length < 4) return false;
  return t === p || t.includes(p) || p.includes(t);
}

type LectureOption = {
  id: string;
  title: string;
  createdAt: string;
  durationSeconds: number | null;
  hasTranscript: boolean;
};

type LinkState = {
  link: { lectureId: string; lectureTitle: string } | null;
  lectures: LectureOption[];
  /** تسجيلات الطالب التانية من مواد مختلفة — مش بنخفيها، مش بنفلترها كليًا. */
  otherLectures: LectureOption[];
  suggestion: (LectureOption & { inList: boolean }) | null;
};

/** صف الدرس (مقيّد بالمالك). */
async function loadDay(supabase: SupabaseClient, userId: string, dayId: string) {
  const { data } = await supabase
    .from("study_days")
    .select("id, topic, description, config_id")
    .eq("id", dayId)
    .eq("user_id", userId)
    .maybeSingle();
  return data ?? null;
}

/** تفريغ الدرس المربوط — من الصف المخزَّن، ولو ناقص من المحاضرة نفسها. */
async function loadLinkedSegments(
  supabase: SupabaseClient,
  userId: string,
  linkedLectureId: string | null,
  rowTranscript: unknown
): Promise<{ segments: TimedSegment[]; fromLecture: boolean }> {
  let segments = rowTranscript ? extractSegments(rowTranscript) : [];
  if (segments.length === 0 && linkedLectureId) {
    const { data: lecture } = await supabase
      .from("lectures")
      .select("transcript_data")
      .eq("id", linkedLectureId)
      .eq("user_id", userId)
      .maybeSingle();
    segments = extractSegments(lecture?.transcript_data);
    if (segments.length > 0) return { segments, fromLecture: true };
  }
  return { segments, fromLecture: false };
}

/** أقصى عدد ملفات مصادر مقترحة في الرد. */
const MAX_WORKSPACE_FILES = 12;

type WorkspaceFileOption = {
  id: string;
  originalName: string;
  fileType: string;
  createdAt: string;
};

/**
 * ملفات مساحة العمل المرتبطة بمادة الدرس (مرحلة P2 — مصادر الدرس):
 * جدول `files` عليه `subject` نصي — المطابقة بنفس منطق المحاضرات
 * (`subjectMatches` بعد التطبيع العربي). fail-open: جدول ناقص ⇒ قائمة فاضية.
 */
async function loadWorkspaceFiles(
  supabase: SupabaseClient,
  userId: string,
  subjectName: string
): Promise<WorkspaceFileOption[]> {
  if (!subjectName) return [];
  try {
    const { data } = await supabase
      .from("files")
      .select("id, original_name, file_type, subject, created_at")
      .eq("profile_id", userId)
      .order("created_at", { ascending: false })
      .limit(80);
    const matched = (data ?? []).filter(
      (row) => typeof row.subject === "string" && row.subject.trim() && subjectMatches(row.subject, subjectName)
    );
    return matched.slice(0, MAX_WORKSPACE_FILES).map((row) => ({
      id: row.id as string,
      originalName: typeof row.original_name === "string" ? row.original_name : "ملف",
      fileType: typeof row.file_type === "string" ? row.file_type : "file",
      createdAt: typeof row.created_at === "string" ? row.created_at : "",
    }));
  } catch {
    return [];
  }
}

/**
 * 📄 fallback سيرفري لمعرّف ملف المادة: مواد مرفوعة قبل تحديث `source_material.fileId`
 * ملهاش معرّف مخزَّن — بنديّر في جدول `files` على ملف جاهز (stage='ready') لنفس
 * الطالب باسم الملف (file_name ثم original_name — أعمدة GET /api/files الفعلية).
 * أول تطابق (الأحدث) بيكفي — الفشل صامت (الميزة إضافية).
 */
async function findMaterialFileId(
  supabase: SupabaseClient,
  userId: string,
  fileName: string
): Promise<string | null> {
  const name = fileName.trim();
  if (!name) return null;
  try {
    for (const column of ["file_name", "original_name"] as const) {
      const { data } = await supabase
        .from("files")
        .select("id")
        .eq("profile_id", userId)
        .eq("stage", "ready")
        .eq(column, name)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (data && typeof data.id === "string" && data.id) return data.id;
    }
  } catch {
    /* صامت — اللوحة تختفي كده بتعمل مطابقة كلاينتية */
  }
  return null;
}

async function loadSubject(supabase: SupabaseClient, configId: string): Promise<string> {
  const { data } = await supabase
    .from("study_configs")
    .select("subject")
    .eq("id", configId)
    .maybeSingle();
  return typeof data?.subject === "string" ? data.subject.trim().slice(0, 120) : "";
}

/* ═════════════════ لغة الشرح (مطلب «الشرح واعي بلغة المادة») ═════════════════ */

/**
 * عينة المادة الفعلية المتاحة للتوليد — سلسلة الكشف (جولة UX + Content Pipeline):
 * **نص المادة المرفوعة (source_material.text) أولًا** — هو المصدر الأساسي للشرح —
 * ثم التفريغ → الوصف → الموضوع.
 */
function materialSampleFrom(
  materialText: string | null,
  segments: TimedSegment[],
  description: string,
  topic: string
): string {
  const materialSample = materialText?.trim().slice(0, 4000) ?? "";
  const transcriptText = segments.slice(0, 60).map((s) => s.text).join(" ");
  return [materialSample, transcriptText, description, topic].filter(Boolean).join("\n").slice(0, 8000);
}

/** اختيار المستخدم المخزَّن (null = auto «نفس المادة») + اللغة المكتشفة + المفعّلة. */
function resolveLessonLanguage(
  row: { explanation_lang?: unknown; source_material?: unknown } | null | undefined,
  segments: TimedSegment[],
  description: string,
  topic: string
): { stored: "ar" | "en" | null; detected: ContentLanguage | null; resolved: ContentLanguage } {
  const stored = isContentLanguage(row?.explanation_lang) ? (row?.explanation_lang as ContentLanguage) : null;
  const materialText = readSourceMaterial(row?.source_material)?.text ?? null;
  const detected = detectContentLanguage(materialSampleFrom(materialText, segments, description, topic));
  return { stored, detected, resolved: resolveExplanationLanguage(stored ?? "auto", detected) };
}

/**
 * حالة الربط: المحاضرة المرتبطة + محاضرات **نفس المادة** + اقتراح ذكي.
 *
 * كل الاستعلامات fail-open: جدول مادة ناقص (migration مش مُنفَّذ) ⇒
 * قائمة فاضية والطالب يشوف رسالة الحالة الفاضية — مش500.
 */
async function buildLinkState(
  supabase: SupabaseClient,
  userId: string,
  day: { id: string; topic: string | null; config_id: string },
  subjectName: string,
  linkedLectureId: string | null
): Promise<LinkState> {
  // ١) المحاضرة المرتبطة دلوقتي (لو فيه).
  let link: LinkState["link"] = null;
  if (linkedLectureId) {
    const { data: linked } = await supabase
      .from("lectures")
      .select("id, title")
      .eq("id", linkedLectureId)
      .eq("user_id", userId)
      .maybeSingle();
    if (linked) {
      link = {
        lectureId: linked.id,
        lectureTitle: typeof linked.title === "string" && linked.title ? linked.title : "محاضرة",
      };
    }
  }

  // ٢) معرّفات المواد اللي اسمها يطابق مادة الدرس (workspace + كتالوج الجامعة).
  const matchingIds = new Set<string>();
  if (subjectName) {
    try {
      const { data: workspaceSubjects } = await supabase
        .from("workspace_subjects")
        .select("id, name")
        .eq("user_id", userId)
        .limit(200);
      for (const row of workspaceSubjects ?? []) {
        if (typeof row.name === "string" && subjectMatches(row.name, subjectName)) {
          matchingIds.add(row.id as string);
        }
      }
    } catch {
      /* جدول غير موجود — نكمل */
    }
    try {
      const { data: catalogSubjects } = await supabase
        .from("university_subjects")
        .select("id, name")
        .limit(1000);
      for (const row of catalogSubjects ?? []) {
        if (typeof row.name === "string" && subjectMatches(row.name, subjectName)) {
          matchingIds.add(row.id as string);
        }
      }
    } catch {
      /* جدول غير موجود — نكمل */
    }
  }

  // ٣) كل محاضرات الطالب (خفيفة) + مجموعة اللي عندها تفريغ.
  const [allResult, withTranscriptResult] = await Promise.all([
    supabase
      .from("lectures")
      .select("id, title, subject, subject_id, created_at, duration_seconds")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(100),
    supabase.from("lectures").select("id").eq("user_id", userId).not("transcript_data", "is", null),
  ]);

  const transcriptIds = new Set<string>();
  for (const row of withTranscriptResult.data ?? []) transcriptIds.add(row.id as string);

  const toOption = (row: Record<string, unknown>): LectureOption => ({
    id: row.id as string,
    title: typeof row.title === "string" ? row.title : "محاضرة",
    createdAt: typeof row.created_at === "string" ? row.created_at : "",
    durationSeconds: typeof row.duration_seconds === "number" ? row.duration_seconds : null,
    hasTranscript: transcriptIds.has(row.id as string),
  });

  const allRows = (allResult.data ?? []) as Record<string, unknown>[];

  // ٤) فلترة المادة: subject_id ∈ المواد المطابقة **أو** نص lectures.subject يطابق.
  const subjectMatched = allRows.filter((row) => {
    const subjectId = typeof row.subject_id === "string" ? row.subject_id : null;
    if (subjectId && matchingIds.has(subjectId)) return true;
    const textSubject = typeof row.subject === "string" ? row.subject : "";
    return Boolean(subjectName) && Boolean(textSubject) && subjectMatches(textSubject, subjectName);
  });

  const lectures = subjectMatched.map(toOption);

  // باقي تسجيلات الطالب (بره مادة الدرس) — متاحة للربط كمان، التفريغ الأول.
  // allRows مرتّبة created_at desc بالفعل، فبنحافظ على الترتيب داخل كل مجموعة.
  const matchedIds = new Set(subjectMatched.map((row) => row.id as string));
  const otherRows = allRows.filter((row) => !matchedIds.has(row.id as string));
  const otherLectures = [
    ...otherRows.filter((row) => transcriptIds.has(row.id as string)),
    ...otherRows.filter((row) => !transcriptIds.has(row.id as string)),
  ].map(toOption);

  // ٥) الاقتراح الذكي: أول من يطابق اسمه اسم الدرس — من قائمة المادة
  //    الأول، وإلا من كل المحاضرات (عنوان مطابق = المحاضرة الصحيحة حتى
  //    لو مالهاش مادة مسجّلة).
  const topic = typeof day.topic === "string" ? day.topic : "";
  const findSuggestion = (rows: Record<string, unknown>[]) =>
    rows.find((row) => typeof row.title === "string" && titleMatchesLesson(row.title, topic));

  const inListRow = findSuggestion(subjectMatched);
  const anyRow = inListRow ?? findSuggestion(allRows);
  const suggestion = anyRow
    ? { ...toOption(anyRow), inList: Boolean(inListRow) }
    : null;

  return { link, lectures, otherLectures, suggestion };
}

/** محتوى الصف المحفوظ — أوضاع markdown + الشرح الم citied + الملخص + الإصدارات. */
function readStoredContent(row: {
  explanation?: unknown;
  cited_explanation?: unknown;
  summary?: unknown;
} | null) {
  const modes: Record<string, string> = {};
  const explanation = row?.explanation;
  const rawExplanation =
    explanation && typeof explanation === "object" && !Array.isArray(explanation)
      ? (explanation as Record<string, unknown>)
      : null;
  if (rawExplanation) {
    // مفاتيح الأوضاع strings بس — قوائم الإصدارات (`<mode>__versions`) بتتقري منفصلة.
    for (const [key, value] of Object.entries(rawExplanation)) {
      if (typeof value === "string" && value.trim()) modes[key] = value;
    }
  }
  const cited =
    row?.cited_explanation &&
    typeof row.cited_explanation === "object" &&
    !Array.isArray(row.cited_explanation) &&
    Array.isArray((row.cited_explanation as { sections?: unknown }).sections)
      ? (row.cited_explanation as LessonCitedExplanation)
      : null;
  const summary = typeof row?.summary === "string" && row.summary.trim() ? row.summary : null;
  return { modes, cited, summary, rawExplanation };
}

/** رقم إصدار نص مخزّن لواحد من الأوضاع الثلاثة (١ = أول صياغة). */
function storedVersionOf(rawExplanation: Record<string, unknown> | null, mode: ContentMode): number | null {
  if (!isExplanationMode(mode) || !rawExplanation) return null;
  const hasCurrent = typeof rawExplanation[mode] === "string" && (rawExplanation[mode] as string).trim().length > 0;
  const versions = readExplanationVersions(rawExplanation, mode);
  if (!hasCurrent && versions.length === 0) return null;
  return versions.length + (hasCurrent ? 1 : 0);
}

/* ═════════════════ الفيديو المحفوظ (P3) ═════════════════ */

/** قراءة الفيديو المحفوظ — best-effort: أي شكل تالف أو رابط بره يوتيوب ⇒ null. */
function readSavedVideo(raw: unknown): SavedLessonVideo | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const videoId = typeof record.videoId === "string" ? record.videoId.trim() : "";
  const embedUrl = typeof record.embedUrl === "string" ? record.embedUrl : "";
  const watchUrl = typeof record.watchUrl === "string" ? record.watchUrl : "";
  if (!videoId || !embedUrl.startsWith("https://www.youtube-nocookie.com/embed/")) return null;
  if (!/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{5,25}$/.test(watchUrl)) return null;
  const thumbnail = typeof record.thumbnail === "string" && record.thumbnail.startsWith("https://") ? record.thumbnail : null;
  return {
    videoId: videoId.slice(0, 32),
    title: typeof record.title === "string" && record.title.trim() ? record.title.trim().slice(0, 300) : "فيديو الدرس",
    channel: typeof record.channel === "string" && record.channel.trim() ? record.channel.trim().slice(0, 120) : null,
    embedUrl,
    watchUrl,
    thumbnail,
    pickedAt: typeof record.pickedAt === "string" ? record.pickedAt : "",
  };
}

/* ═════════════════ الملخصات بأشكالها (P4) ═════════════════ */

/** أقصى حروف للملخص الواحد. */
const MAX_SUMMARY_KIND_CHARS = 1500;

/** قراءة الملخصات المخزّنة — best-effort: أى شكل تالف ⇒ null للمفتاح. */
function readStoredSummaries(raw: unknown): LessonSummaries | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const out: LessonSummaries = {};
  let any = false;
  for (const kind of SUMMARY_KINDS) {
    const value = record[kind];
    if (typeof value === "string" && value.trim()) {
      out[kind] = value.slice(0, MAX_SUMMARY_KIND_CHARS);
      any = true;
    }
  }
  return any ? out : null;
}

/* ═════════════════ النوتة المربوطة بالدرس (P4) ═════════════════ */

/** آخر نوتة مربوطة بالدرس — الشكل المخزَّن في `lesson_content.notes`. */
export type StoredLessonNote = {
  last: { title: string; body: string; source: string } | null;
  updatedAt: string | null;
};

/** قراءة النوتة المخزّنة — best-effort ⇒ شكل فاضي. */
function readStoredNote(raw: unknown): StoredLessonNote {
  const empty: StoredLessonNote = { last: null, updatedAt: null };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return empty;
  const record = raw as Record<string, unknown>;
  const lastRaw = record.last;
  if (!lastRaw || typeof lastRaw !== "object" || Array.isArray(lastRaw)) return empty;
  const last = lastRaw as Record<string, unknown>;
  if (typeof last.body !== "string" || !last.body.trim()) return empty;
  return {
    last: {
      title: typeof last.title === "string" ? last.title.slice(0, 200) : "",
      body: last.body.slice(0, MAX_NOTE_DB_CHARS),
      source: typeof last.source === "string" ? last.source.slice(0, 120) : "",
    },
    updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : null,
  };
}

/** أقصى حروف لنص النوتة المخزَّنة في الداتابيز (نفس فلسفة MAX_NOTE_DRAFT_CHARS). */
const MAX_NOTE_DB_CHARS = 20_000;

/* ═════════════════ حوّل لـ Flashcard/MCQ (P4/P5) ═════════════════ */

/** أنواع التحويل المدعومة — Mind Map في مرحلة لاحقة. */
const CONVERSION_KINDS = ["flashcard", "mcq"] as const;
type ConversionKind = (typeof CONVERSION_KINDS)[number];

function isConversionKind(value: unknown): value is ConversionKind {
  return typeof value === "string" && (CONVERSION_KINDS as readonly string[]).includes(value);
}

/** أقصى حروف لنص المصدر المُحوَّل. */
const MAX_CONVERSION_SOURCE_CHARS = 6_000;

/** كاش التحويلات in-memory — «ولّد مرة» لنفس النص (التخزين النهائي في النوتة نفسها). */
const CONVERSION_CACHE = new Map<string, { body: string; ts: number }>();
const CONVERSION_CACHE_TTL_MS = 1000 * 60 * 30;

/** ⚖️ كاش المقارنات in-memory — «ولّد مرة» لنفس زوج المفاهيم (بنفس فلسفة convert_note). */
const COMPARE_CACHE = new Map<string, { body: string; ts: number }>();
const COMPARE_CACHE_TTL_MS = CONVERSION_CACHE_TTL_MS;

const CONVERSION_PROMPTS: Record<ConversionKind, (topic: string, phrase: string) => string> = {
  flashcard: (topic, phrase) =>
    `حوّل محتوى الدرس «${topic}» الآتي **فلاش كارد واحدة** (أو اتنين لو المحتوى فيه فكرتين مستقلتين) بصيغة نصية بالظبط دي، ${phrase}، وارجع النص فقط بدون أي مقدمات:\n\n🃏 فلاش كارد\n\n**السؤال:** سؤال قصير واضح\n\n**الإجابة:** إجابة دقيقة من المحتوى نفسه`,
  mcq: (topic, phrase) =>
    `حوّل محتوى الدرس «${topic}» الآتي **سؤال اختياري واحد (MCQ)** بصيغة نصية بالظبط دي، ${phrase}، وارجع النص فقط بدون أي مقدمات:\n\n❓ سؤال اختياري\n\n**السؤال:** سؤال قصير واضح\n\n- أ) خيار\n- ب) خيار\n- ج) خيار\n- د) خيار\n\n**الإجابة الصحيحة:** الحرف) الخيار — مع سطر شرح قصير من المحتوى`,
};

/* ═════════════════════════ الراوت ═════════════════════════ */

type LessonContentBody = {
  dayId?: unknown;
  mode?: unknown;
  force?: unknown;
  edu?: unknown;
  action?: unknown;
  lectureId?: unknown;
  video?: unknown;
  kind?: unknown;
  text?: unknown;
  note?: unknown;
  problem?: unknown;
  sessionId?: unknown;
  stepIndex?: unknown;
  attempt?: unknown;
  /* مادة الدرس المرفوعة (Content Pipeline) */
  fileId?: unknown;
  fileName?: unknown;
  /** شرح وحدة واحدة (action: "explain_unit") — رقم الوحدة 1-based. */
  unitNumber?: unknown;
  /** جزء الشرح المقسّم (action: "explain_cited_chunk") — 0-based. */
  chunkIndex?: unknown;
  /** أسلوب شرح الوحدة (explain_unit) — plain الافتراضي. */
  style?: unknown;
  /** «عربي + EN» لشرح الوحدة (explain_unit) — "bilingual" لتفعيلها. */
  langOverride?: unknown;
  /* Checkpoints */
  checkpointId?: unknown;
  chosenIndex?: unknown;
  /* SRS */
  key?: unknown;
  known?: unknown;
  /* Bookmarks */
  bookmark?: unknown;
  bookmarkId?: unknown;
  /* Compare Mode */
  conceptA?: unknown;
  conceptB?: unknown;
  /** لغة الشرح (action: set_language) — null = «نفس المادة». */
  lang?: unknown;
  /* 🏁 إكمال الدرس (action: complete_lesson) — رحلة الدرس محطة 3 */
  completionKind?: unknown;
  quizAttemptId?: unknown;
  score?: unknown;
};

function badRequest(message: string, code: string) {
  return NextResponse.json({ error: { message, code } }, { status: 400 });
}

/** سياق التنبيه للمالك — بتتبني مرة واحدة في أول الراوت. */
type OwnerAlertCtx = Pick<OwnerErrorAlertInput, "userId" | "userEmail" | "action">;

/** إشعار المالك بخطأ مزوّد AI ضربه مستخدم — Throttle مركزي (إيميل/١٥ دقيقة لكل كود). */
function alertProviderError(error: AiProviderError, ctx?: OwnerAlertCtx): void {
  const isRate = error.status === 429;
  alertOwnerOfError({
    route: "/api/lesson-content",
    code: isRate ? "PROVIDER_RATE_LIMIT" : error.status === 503 ? "PROVIDER_UNAVAILABLE" : "PROVIDER_ERROR",
    httpStatus: error.status,
    message: error.message,
    provider: error.provider,
    ...ctx,
  });
}

/** رد خطأ مزوّد الـ AI — مشترك مع مسار شرح الوحدات (نفس شكل رد المسار الأساسي). */
function providerErrorResponse(error: AiProviderError, ctx?: OwnerAlertCtx) {
  alertProviderError(error, ctx);
  const isRate = error.status === 429;
  const isUnavailable = error.status === 503;
  return NextResponse.json(
    {
      error: {
        message: isRate
          ? "الخدمة مشغولة دلوقتي. حاول تاني بعد شوية."
          : "حصل خطأ أثناء الاتصال بالمساعد. حاول تاني.",
        code: isRate ? "PROVIDER_RATE_LIMIT" : isUnavailable ? "PROVIDER_UNAVAILABLE" : "PROVIDER_ERROR",
      },
    },
    { status: isUnavailable ? 503 : isRate ? 429 : 502 }
  );
}

/** نوع نداء الـ AI لشرح الوحدة — للـ helper (بدون تكرار التوقيع). */
type UnitChatCompletion = Awaited<ReturnType<typeof aiRouter.completeChat>>;

/**
 * توليد شرح وحدة واحدة مع تسامح مدمج (فشل التحقق مش نهاية الدنيا):
 *   1) محاولة cited — لو `parseCitedExplanation` رفض الرد ⇒ إعادة محاولة **واحدة**
 *      بنفس الرسائل + رسالة تصحيحية (الالتزام بالاقتباس الحرفي من نص الوحدة).
 *   2) فشلت المحاولة التانية ⇒ **fallback نصي** بدل خطأ 502: نفس البرومبت بدون
 *      قيد الـ citations (`kind: "text"` + `fallback: true`) — العرض بيدعمه بالفعل.
 * أخطاء المزوّد (429/5xx) بترمي `AiProviderError` — الكالر بيردّها providerErrorResponse.
 */
async function generateUnitEntry(params: {
  messages: AiChatMessage[];
  fallbackMessages: AiChatMessage[];
  unit: SourceMaterialUnit;
  usage: AiUsageContext;
}): Promise<{ entry: StoredUnitExplanation; completion: UnitChatCompletion }> {
  const { messages, fallbackMessages, unit, usage } = params;
  let completion = await aiRouter.completeChat("explain", { messages, temperature: 0.3, maxTokens: 1600, usage });
  let parsed = parseCitedExplanation(completion.content ?? "", [unitToSegment(unit)]);
  if (!parsed.ok) {
    console.warn("lesson-content: unit cited rejected:", parsed.reason, "— إعادة محاولة واحدة برسالة تصحيحية.");
    const retry = await aiRouter.completeChat("explain", {
      messages: [...messages, { role: "assistant", content: completion.content ?? "" }, { role: "user", content: unitCitedCorrectionMessage(parsed.reason) }],
      temperature: 0.3,
      maxTokens: 1600,
      usage,
    });
    parsed = parseCitedExplanation(retry.content ?? "", [unitToSegment(unit)]);
    if (parsed.ok) completion = retry;
  }
  if (parsed.ok) {
    const finalCited = attachSingleUnitLabel(parsed.cited, unit);
    return {
      entry: {
        kind: "cited",
        cited: finalCited,
        text: null,
        summaryLine: parsed.summary?.slice(0, 400) ?? "",
        generatedAt: new Date().toISOString(),
        model: completion.model ?? null,
      },
      completion,
    };
  }
  // فشل التحقق مرتين ⇒ fallback نصي — وحدة صغيرة/جدول/معادلات ما تكسّرش الشاشة.
  console.warn("lesson-content: unit cited rejected مرة تانية — fallback نصي:", parsed.reason);
  const textCompletion = await aiRouter.completeChat("explain", { messages: fallbackMessages, temperature: 0.3, maxTokens: 1600, usage });
  const text = (textCompletion.content ?? "").trim();
  return {
    entry: {
      kind: "text",
      cited: null,
      text,
      summaryLine: firstLinesSummary(text),
      generatedAt: new Date().toISOString(),
      model: textCompletion.model ?? null,
      fallback: true,
    },
    completion: textCompletion,
  };
}

export async function GET(req: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    // قراءة بس (من غير AI) — حد سخيف عالي مش مهم.
    const limited = await checkRateLimit(`lesson-content:read:${user.id}`, 60, 60_000, "message");
    if (limited) return limited;

    const url = new URL(req.url);
    const dayId = clampText(url.searchParams.get("dayId") ?? "", 64).trim();
    if (!dayId) return badRequest("مفيش معرّف درس.", "BAD_DAY");

    const day = await loadDay(supabase, user.id, dayId);
    if (!day) {
      return NextResponse.json({ error: { message: "الدرس غير موجود.", code: "NOT_FOUND" } }, { status: 404 });
    }

    const subjectName = await loadSubject(supabase, day.config_id);

    // ⚠️ إصلاح bug قائم: الـ select كان ناقص الأعمدة اللي يقرأها الرد تحت
    // (video/transcript/summaries/notes/questions/labs) — فكانت بترجع null دايمًا.
    const { data: row } = await supabase
      .from("lesson_content")
      .select("explanation, cited_explanation, summary, source_lecture_id, transcript, video, notes, summaries, questions, labs, source_material, unit_explanations, checkpoints, srs, bookmarks, explanation_lang, generated_at, completion")
      .eq("user_id", user.id)
      .eq("day_id", dayId)
      .maybeSingle();

    const linkedLectureId =
      typeof row?.source_lecture_id === "string" && row.source_lecture_id ? row.source_lecture_id : null;

    const linkState = await buildLinkState(supabase, user.id, day, subjectName, linkedLectureId);

    const storedContent = readStoredContent(row);
    // مصادر الدرس (P2): ملفات مساحة العمل المرتبطة بمادة الدرس.
    const workspaceFiles = await loadWorkspaceFiles(supabase, user.id, subjectName);
    // الفيديو المختار المحفوظ (P3) — يوفّر البحث في الجلسات الجاية.
    const savedVideo = readSavedVideo(row?.video);
    // محاذاة الأقسام بتوقيت التفريغ (P3): headings من الشرح المخزّن + مقاطع transcript
    // ⇒ videoT لكل قسم (لروابط &t= — بدون enablejsapi). مفيش تفريغ ⇒ كل القيم null.
    const transcriptSegments = row?.transcript ? extractSegments(row.transcript) : [];
    const outlineSections = extractOutline({ cited: storedContent.cited, modes: storedContent.modes });
    const videoTByHeading = transcriptSegments.length
      ? alignHeadingsToTranscript(outlineSections.map((s) => s.heading), transcriptSegments)
      : {};
    // الملخصات بأشكالها + النوتة المربوطة بالدرس + الفلاش كاردز (P4/P5).
    const storedSummaries = readStoredSummaries(row?.summaries);
    const storedNote = readStoredNote(row?.notes);
    const storedFlashcards = readFlashcards(row?.questions);
    // آخر جلسة مختبر حل مشكلات (P6).
    const storedLab = readLatestLab(row?.labs);
    // الأوضاع الم citied فوق التفريغ (general/detailed) — كائنات جوّه explanation jsonb.
    const citedModes =
      storedContent.rawExplanation
        ? {
            general: readCitedMode(storedContent.rawExplanation, "general"),
            detailed: readCitedMode(storedContent.rawExplanation, "detailed"),
          }
        : { general: null, detailed: null };
    // لغة الشرح (مطلب «الشرح واعي بلغة المادة»): اختيار المستخدم + لغة المادة
    // المكتشفة + اللغة المفعّلة — الكلاينت بيبني الـ selector والسؤال عليها.
    const transcriptSegmentsForLang = row?.transcript ? extractSegments(row.transcript) : [];
    const languageState = resolveLessonLanguage(row, transcriptSegmentsForLang, day.description ?? "", day.topic ?? "");
    // حالات شرح الوحدات (خفيفة — بدون محتوى): مصدر شريط الـ slides في تاب Learn.
    const unitMaterial = readSourceMaterial(row?.source_material);
    const unitStatuses = unitStatusesForClient(readUnitExplanations(row?.unit_explanations), unitMaterial?.uploadedAt ?? "");

    // 📄 fileId fallback سيرفري: المادة موجودة من غير معرّف ملف (مرفوعة قبل تحديث
    //    fileId) ⇒ بحث في جدول files باسم الملف، ولو اتلقي: نرجّعه في الرد
    //    (materialFileId) ونحدّث source_material.fileId مرة واحدة — best-effort صامت.
    let materialFileId = unitMaterial?.fileId ?? null;
    if (unitMaterial && !materialFileId) {
      materialFileId = await findMaterialFileId(supabase, user.id, unitMaterial.fileName);
      if (materialFileId && row?.source_material) {
        const merged = materialWithFileId(row.source_material, materialFileId);
        if (merged) {
          void (async () => {
            try {
              await supabase
                .from("lesson_content")
                .update({ source_material: merged })
                .eq("user_id", user.id)
                .eq("day_id", dayId);
            } catch {
              /* التحديث best-effort — الرد فيه materialFileId على أي حال */
            }
          })();
        }
      }
    }

    return NextResponse.json({
      ok: true,
      ...linkState,
      content: storedContent,
      citedModes,
      workspaceFiles,
      savedVideo,
      videoTByHeading,
      summaries: storedSummaries,
      notes: storedNote,
      flashcards: storedFlashcards,
      lab: storedLab,
      // مادة الدرس المرفوعة (Content Pipeline) — المصدر الأساسي للشرح لما تكون موجودة.
      sourceMaterial: unitMaterial,
      // 📄 معرّف ملف المادة (المخزَّن أو من fallback الجدول) — عارض المحاضرة split.
      materialFileId,
      // حالات شرح الوحدات (✅/⚪ + stale لكل وحدة) — من unit_explanations jsonb.
      unitStatuses,
      // أسئلة الأقسام الاختيارية (checkpoints) + حالة المراجعة المتباعدة (SRS).
      checkpoints: readCheckpoints(row?.checkpoints),
      srs: readSrsState(row?.srs),
      // 🔖 ماركرات الطالب (Bookmarks — أقسام + نقاط فيديو).
      bookmarks: readBookmarks(row?.bookmarks),
      // 🏁 إكمال الدرس (رحلة الدرس) — null لو لسه ما اتسجلش.
      completion: readLessonCompletion(row?.completion),
      // توقيت آخر توليد — الكلاينت بيكتشف «الشرح قديم» لما المادة تتغير بعده.
      generatedAt: typeof row?.generated_at === "string" ? row.generated_at : null,
      // لغة الشرح: stored = اختيار صريح | null (auto) · detected = لغة المادة · resolved = المفعّلة.
      explanationLang: languageState.stored,
      detectedLanguage: languageState.detected,
      contentLanguage: languageState.resolved,
      // إصدارات الأوضاع الثلاثة (شرح عام/تلخيصي/تفصيلي) — لعرض الإصدارات السابقة.
      explanationVersions: collectExplanationVersions(storedContent.rawExplanation),
      // إصدارات الأوضاع الم citied — بتترجع كنص للمعاينة.
      citedVersions: collectCitedVersions(storedContent.rawExplanation),
    });
  } catch (error) {
    console.error("lesson-content GET error:", error);
    alertOwnerOfError({
      route: "/api/lesson-content (GET)",
      code: "INTERNAL_ERROR",
      httpStatus: 500,
      message: error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error),
      severity: "critical",
    });
    return NextResponse.json(
      { error: { message: "حصل خطأ غير متوقع.", code: "INTERNAL_ERROR" } },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  /* 🔔 سياق إشعارات المالك — متعرّف بره الـtry عشان الـcatch يستخدمه. */
  let alertCtx: OwnerAlertCtx = {};
  try {
    // ١) تسجيل دخول إلزامي — الراوت بيولّد محتوى من حساب الطالب.
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const body = (await req.json().catch(() => null)) as LessonContentBody | null;
    if (!body || typeof body !== "object") return badRequest("البيانات المبعوتة غير صالحة.", "BAD_BODY");

    alertCtx = {
      userId: user.id,
      userEmail: user.email ?? undefined,
      action: typeof body.action === "string" ? body.action : undefined,
    };

    const dayId = typeof body.dayId === "string" ? clampText(body.dayId, 64).trim() : "";
    if (!dayId) return badRequest("مفيش معرّف درس.", "BAD_DAY");

    const day = await loadDay(supabase, user.id, dayId);
    if (!day) {
      return NextResponse.json({ error: { message: "الدرس غير موجود.", code: "NOT_FOUND" } }, { status: 404 });
    }

    /* ── فعل الربط/الفصل (الخطوة 3 — الربط) ── */
    if (body.action === "link") {
      const limited = await checkRateLimit(`lesson-content-link:${user.id}`, 30, 60_000, "message");
      if (limited) return limited;

      const lectureId =
        typeof body.lectureId === "string" && body.lectureId.trim()
          ? clampText(body.lectureId, 64).trim()
          : null;

      const subjectName = await loadSubject(supabase, day.config_id);

      if (lectureId) {
        // المحاضرة لازم تكون بتاع الطالب + عندها تفريغ (من غيره مفيش citations).
        const { data: lecture } = await supabase
          .from("lectures")
          .select("id, title, transcript_data")
          .eq("id", lectureId)
          .eq("user_id", user.id)
          .maybeSingle();

        if (!lecture) {
          return NextResponse.json(
            { error: { message: "المحاضرة غير موجودة.", code: "NOT_FOUND" } },
            { status: 404 }
          );
        }

        const segments = extractSegments(lecture.transcript_data);
        if (segments.length === 0) {
          return badRequest("المحاضرة دي مالهاش تفريغ — ارفع ملفًا صوتيًا وفرّغه الأول.", "NO_TRANSCRIPT");
        }

        const now = new Date().toISOString();
        const { error: upsertError } = await supabase.from("lesson_content").upsert(
          {
            user_id: user.id,
            day_id: dayId,
            source_lecture_id: lectureId,
            // التفريغ بيتحفظ جوه الصف — ميتطلبش كل مرة من lectures.
            transcript: { segments },
            // محتوى قديم من المحاضرة السابقة بينمسح (يتولّد من الجديد).
            cited_explanation: null,
            summary: null,
            generated_at: now,
            updated_at: now,
          },
          { onConflict: "user_id,day_id" }
        );
        if (upsertError) {
          console.warn("lesson-content: حفظ الربط فشل (migration ناقصة؟):", upsertError.message);
          return NextResponse.json(
            { error: { message: "مقدرنش نحفظ الربط. جرّب تاني.", code: "SAVE_FAILED" } },
            { status: 500 }
          );
        }
      } else {
        // فصل: المصدر والتفريغ والمحتوى الم citied بيتمسحوا — الأوضاع تفضل.
        const { error: updateError } = await supabase
          .from("lesson_content")
          .update({
            source_lecture_id: null,
            transcript: null,
            cited_explanation: null,
            summary: null,
            updated_at: new Date().toISOString(),
          })
          .eq("user_id", user.id)
          .eq("day_id", dayId);
        if (updateError) {
          console.warn("lesson-content: الفصل فشل:", updateError.message);
          return NextResponse.json(
            { error: { message: "مقدرنش نفصل المحاضرة. جرّب تاني.", code: "SAVE_FAILED" } },
            { status: 500 }
          );
        }
      }

      const { data: row } = await supabase
        .from("lesson_content")
        .select("source_lecture_id")
        .eq("user_id", user.id)
        .eq("day_id", dayId)
        .maybeSingle();
      const linkedId =
        typeof row?.source_lecture_id === "string" && row.source_lecture_id ? row.source_lecture_id : null;

      const linkState = await buildLinkState(supabase, user.id, day, subjectName, linkedId);
      return NextResponse.json({ ok: true, ...linkState });
    }

    /* ── حفظ الفيديو المختار (P3 — «ولّد مرة وخزّن»: يوفّر البحث في الجلسات الجاية) ── */
    if (body.action === "set_video") {
      const limited = await checkRateLimit(`lesson-content-video:${user.id}`, 30, 60_000, "message");
      if (limited) return limited;

      const saved = readSavedVideo(body.video);
      if (!saved) {
        return badRequest("بيانات الفيديو غير صالحة (لازم رابط يوتيوب صحيح).", "BAD_VIDEO");
      }
      const { error: saveError } = await supabase
        .from("lesson_content")
        .upsert(
          {
            user_id: user.id,
            day_id: dayId,
            video: saved,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "user_id,day_id" }
        );
      if (saveError) {
        console.warn("lesson-content: حفظ الفيديو فشل (migration ناقصة؟):", saveError.message);
        return NextResponse.json(
          { error: { message: "مقدرنش نحفظ الفيديو. جرّب تاني.", code: "SAVE_FAILED" } },
          { status: 500 }
        );
      }
      return NextResponse.json({ ok: true, savedVideo: saved });
    }

    /* ── لغة الشرح (مطلب «الشرح واعي بلغة المادة»): اختيار المستخدم لكل درس ── */
    if (body.action === "set_language") {
      const limited = await checkRateLimit(`lesson-content-lang:${user.id}`, 30, 60_000, "message");
      if (limited) return limited;

      // null = «نفس المادة» (auto) — أي قيمة تانية ⇒ رفض واضح.
      const lang: "ar" | "en" | null =
        body.lang === null || body.lang === undefined
          ? null
          : isContentLanguage(body.lang)
            ? body.lang
            : null;
      if (body.lang != null && !isContentLanguage(body.lang)) {
        return badRequest("قيمة اللغة غير صالحة (مسموح: ar / en / null).", "BAD_LANGUAGE");
      }
      const { error: langError } = await supabase
        .from("lesson_content")
        .upsert(
          { user_id: user.id, day_id: dayId, explanation_lang: lang, updated_at: new Date().toISOString() },
          { onConflict: "user_id,day_id" }
        );
      if (langError) {
        console.warn("lesson-content: حفظ لغة الشرح فشل (migration ناقصة؟):", langError.message);
        return NextResponse.json(
          { error: { message: "مقدرنش نحفظ اختيار اللغة. جرّب تاني.", code: "SAVE_FAILED" } },
          { status: 500 }
        );
      }
      return NextResponse.json({ ok: true, explanationLang: lang });
    }

    /* ── التوليد (كاش → توليد → حفظ) ── */
    const limited = await checkRateLimit(`lesson-content:${user.id}`, 20, 60_000, "message");
    if (limited) return limited;

    const mode: ContentMode = isContentMode(body.mode) ? body.mode : "simple";
    const force = body.force === true;
    const subjectName = await loadSubject(supabase, day.config_id);
    const topic = typeof day.topic === "string" && day.topic.trim() ? day.topic.trim().slice(0, 200) : "الدرس";
    const description = typeof day.description === "string" ? day.description : "";

    const { data: row } = await supabase
      .from("lesson_content")
      .select("explanation, cited_explanation, summary, source_lecture_id, transcript, generated_at, video, resume, notes, summaries, questions, labs, source_material, unit_explanations, checkpoints, srs, bookmarks, explanation_lang, completion")
      .eq("user_id", user.id)
      .eq("day_id", dayId)
      .maybeSingle();

    const stored = readStoredContent(row);
    const linkedLectureId =
      typeof row?.source_lecture_id === "string" && row.source_lecture_id ? row.source_lecture_id : null;

    const usage = resolveUsageRequestContext(req, user.id);

    // لغة الشرح المفعّلة (مطلب «الشرح واعي بلغة المادة»): اختيار المستخدم
    // (explanation_lang) يتفوق على كشف لغة المادة (مادة مرفوعة → تفريغ → وصف → موضوع).
    const preloadedSegments: TimedSegment[] = row?.transcript ? extractSegments(row.transcript) : [];
    const lessonLanguage = resolveLessonLanguage(row, preloadedSegments, description, topic);
    const lang: ContentLanguage = lessonLanguage.resolved;

    /* ── Adaptive Teaching Engine (المرحلة 2): البروفايل من المادة + الموضوع +
          عينة المحتوى (التفريغ → الوصف → الموضوع) — مش اسم الكلية. التعليمات
          بتتركب فوق تعليمات اللغة في كل برومبتات التوليد تحت. ── */
    const teachingSample = [...preloadedSegments.map((s) => s.text), description, topic]
      .filter(Boolean)
      .join(" ")
      .slice(0, 4000);
    const teachingProfile: TeachingProfile = detectTeachingProfile(subjectName, topic, teachingSample);
    const teachingContentType: ContentType | null = detectContentType(teachingSample);

    // 🎓 أسلوب الدكتور: لو الطالب حلّل امتحانات دكتوره للمادة دي، الشرح
    // بيتصاغ بنفس طريقته (صياغة، تركيز، أمثلة) — فوق تعليمات التكيّف.
    // مفيش بروفايل للمادة ⇒ الشرح القياسي زي ما هو (مفيش تخمين).
    const professorStyle = await fetchProfessorStyleForSubject(supabase, user.id, subjectName);
    const professorStyleDirectiveText = professorStyle
      ? professorStyleDirective(professorStyle.style)
      : "";
    const teachingHint = [
      teachingSystemPrompt(teachingProfile, teachingContentType, lang),
      professorStyleDirectiveText,
    ]
      .filter(Boolean)
      .join("\n\n");

    /* ── مادة الدرس المرفوعة (Content Pipeline — المصدر الأساسي للشرح لما تكون موجودة) ── */
    if (body.action === "set_source_material") {
      const limited = await checkRateLimit(`lesson-content-material:${user.id}`, 10, 60_000, "message");
      if (limited) return limited;

      const uploadedAt = new Date().toISOString();
      let material: ReturnType<typeof buildSourceMaterial> = null;
      /** معلومات الاستخراج من مسار الملف — لرسالة الفشل الدقيقة (صفحات متقرة/متسيبة). */
      let extractedDoc: Awaited<ReturnType<typeof extractDocument>> | null = null;

      const pastedText = typeof body.text === "string" ? body.text.trim() : "";
      if (pastedText) {
        // نص ملصوق — الفقرات هي الوحدات.
        const paragraphs = pastedText
          .split(/\n{2,}/)
          .map((p) => p.trim())
          .filter(Boolean);
        material = buildSourceMaterial({
          fileName: typeof body.fileName === "string" && body.fileName.trim() ? body.fileName : "نص ملصوق",
          kind: "text",
          units: paragraphs.map((p, i) => ({ number: i + 1, text: p })),
          uploadedAt,
        });
      } else if (typeof body.fileId === "string" && body.fileId.trim()) {
        // ملف من مكتبة الطالب (مرفوع للتو أو موجود) — نفس مسار /api/files.
        const fileId = clampText(body.fileId, 64).trim();
        const { data: fileRow } = await supabase
          .from("files")
          .select("id, storage_path, original_name, file_type, stage")
          .eq("id", fileId)
          .eq("profile_id", user.id)
          .maybeSingle();
        if (!fileRow || fileRow.stage !== "ready") {
          return NextResponse.json(
            { error: { message: "الملف غير موجود أو لسه بيرفع.", code: "NOT_FOUND" } },
            { status: 404 }
          );
        }

        // 📸 الصور مدعومة — extractDocument بيعملها OCR (ocr.space) برسائل عربية واضحة،
        //    وPDF الممسوح بيتعمله OCR لأول صفحاته (سقف التكلفة داخل extract-text).
        const originalName = typeof fileRow.original_name === "string" ? fileRow.original_name : "ملف";

        let fileBuffer: ArrayBuffer;
        try {
          const url = await readFileUrl(String(fileRow.storage_path ?? ""));
          const fileResponse = await fetch(url, { signal: AbortSignal.timeout(30_000) });
          if (!fileResponse.ok) throw new Error(`storage ${fileResponse.status}`);
          fileBuffer = await fileResponse.arrayBuffer();
        } catch (fetchError) {
          console.error("lesson-content: material download failed:", fetchError);
          return NextResponse.json(
            { error: { message: "مقدرنش أقرا الملف من التخزين. جرّب تاني.", code: "DOWNLOAD_FAILED" } },
            { status: 502 }
          );
        }

        let doc;
        try {
          doc = await extractDocument(new File([fileBuffer], originalName), {
            maxFileBytes: 30 * 1024 * 1024,
            maxImageBytes: 1024 * 1024,
            maxTextChars: 200_000,
          });
        } catch (extractError) {
          if (extractError instanceof ExtractError) {
            return NextResponse.json(
              { error: { message: extractError.message, code: extractError.code } },
              { status: extractError.status }
            );
          }
          throw extractError;
        }
        extractedDoc = doc;
        material = buildSourceMaterial({
          fileName: originalName,
          kind: doc.kind,
          units: doc.pages
            .filter((page) => page.text.trim())
            .map((page) => ({ number: page.number, text: page.text })),
          unread: doc.unread,
          uploadedAt,
          // 📄 معرّف الملف الأصلي — عارض المحاضرة بيطلع بيه رابط قراءة موقّع (#page=N).
          fileId,
        });
      } else {
        return badRequest("ارفع ملف PDF نصي أو الصق نص المادة.", "NO_SOURCE");
      }

      if (!material) {
        // الرسالة حسب مصدر المادة وحالة الـ OCR — إتهام «PDF ممسوح» لنص ملصوق مضلِّل.
        const ocrConfigured = Boolean(process.env.OCR_SPACE_API_KEY?.trim());
        const noTextError = pastedText
          ? {
              message: "النص الملصوق قصير جدًا (أقل من ١٢٠ حرفًا) — الصق نصًا أطول أو ارفع ملف PDF نصي.",
              code: "MATERIAL_NO_TEXT",
            }
          : extractedDoc && extractedDoc.pageCount > 1 && extractedDoc.unread.length > 0
            ? {
                message: `النص المتقري من المادة مش كفاية (اتقرا ${extractedDoc.pageCount - extractedDoc.unread.length} من ${extractedDoc.pageCount} صفحة بالـ OCR) — الملف ممسوح ضوئيًا. جرّب نسخة نصية أوضح أو الصق النص.`,
                code: "MATERIAL_NO_TEXT",
              }
            : !ocrConfigured && extractedDoc?.kind === "image"
              ? { message: "خدمة قراءة الصور مش مفعّلة حاليًا — ارفع PDF نصي أو الصق النص.", code: "MATERIAL_NO_TEXT" }
              : {
                  message: "النص المستخرج من المادة قصير جدًا أو فاضي — غالبًا الملف ممسوح ضوئيًا (صور) أو نصه قصير. ارفع نسخة نصية أو الصق النص.",
                  code: "MATERIAL_NO_TEXT",
                };
        return NextResponse.json(
          {
            error: noTextError,
          },
          { status: 422 }
        );
      }

      // ⚠️ المحتوى القديم بيفضل موجود (stale) — الكلاينت بيكتشف إن الشرح أقدم من
      //    المادة (generatedAt < uploadedAt) ويعرض تنبيه بإعادة التوليد.
      const { error: saveError } = await supabase
        .from("lesson_content")
        .upsert({ user_id: user.id, day_id: dayId, source_material: material, updated_at: uploadedAt }, { onConflict: "user_id,day_id" });
      if (saveError) {
        console.warn("lesson-content: حفظ المادة فشل (migration ناقصة؟):", saveError.message);
        return NextResponse.json(
          { error: { message: "مقدرنش نحفظ المادة. جرّب تاني.", code: "SAVE_FAILED" } },
          { status: 500 }
        );
      }
      return NextResponse.json({ ok: true, sourceMaterial: material });
    }

    /* ── إزالة مادة الدرس — الشرح المبني عليها يتنفض (يتولّد من المصدر التاني) ── */
    if (body.action === "remove_source_material") {
      const limited = await checkRateLimit(`lesson-content-material:${user.id}`, 10, 60_000, "message");
      if (limited) return limited;

      // الشرح المبني على المادة (cited + الأوضاع فوقها) بيتولّد من مصدر تاني — نمسحه.
      const explanationCleanup: Record<string, unknown> = { ...(row?.explanation as Record<string, unknown> | null ?? {}) };
      delete explanationCleanup[citedModeKey("general")];
      delete explanationCleanup[citedModeKey("detailed")];
      delete explanationCleanup[citedVersionsKey("general")];
      delete explanationCleanup[citedVersionsKey("detailed")];

      const { error: updateError } = await supabase
        .from("lesson_content")
        .update({
          source_material: null,
          cited_explanation: null,
          summary: null,
          explanation: explanationCleanup,
          unit_explanations: null,
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", user.id)
        .eq("day_id", dayId);
      if (updateError) {
        console.warn("lesson-content: إزالة المادة فشلت:", updateError.message);
        return NextResponse.json(
          { error: { message: "مقدرنش نشيل المادة. جرّب تاني.", code: "SAVE_FAILED" } },
          { status: 500 }
        );
      }
      return NextResponse.json({ ok: true });
    }

    /* ── الشرح المقسّم (chunks) — تفريغ طويل بيتولّد جزء جزء بالترتيب:
          كل جزء نداء صغير داخل حد TPM للمزوّد المجاني، والعميل بيعرض
          الأجزاء فورًا بالترتيب مع شريط تقدم — ومفيش نداء ضخم بيرجع 429. ── */
    if (body.action === "cited_plan") {
      const limited = await checkRateLimit(`lesson-content-cited-plan:${user.id}`, 60, 60_000, "message");
      if (limited) return limited;
      const { segments } = await loadLinkedSegments(supabase, user.id, linkedLectureId, row?.transcript);
      const chunks = planCitedChunks(segments);
      return NextResponse.json({
        ok: true,
        totalChunks: chunks.length,
        hasCited: Boolean(stored.cited),
      });
    }

    if (body.action === "explain_cited_chunk") {
      const limited = await checkRateLimit(`lesson-content-cited-chunk:${user.id}`, 60, 60_000, "message");
      if (limited) return limited;

      const { segments, fromLecture } = await loadLinkedSegments(supabase, user.id, linkedLectureId, row?.transcript);
      const chunks = planCitedChunks(segments);
      if (chunks.length === 0) {
        return badRequest("الدرس مالوش تفريغ — اربط محاضرة ليها تفريغ الأول.", "NO_TRANSCRIPT");
      }
      const chunkIndex = typeof body.chunkIndex === "number" ? Math.floor(body.chunkIndex) : -1;
      if (chunkIndex < 0 || chunkIndex >= chunks.length) {
        return badRequest(`رقم الجزء غير صالح (المجموع ${chunks.length}).`, "BAD_CHUNK");
      }
      const chunkMode: "base" | "general" | "detailed" =
        body.mode === "general" || body.mode === "detailed" ? body.mode : "base";
      // إعادة التوليد القسري بتبدأ من الجزء الأول — يضمن تكوين شرح كامل متناسق.
      if (body.force === true && chunkIndex !== 0) {
        return badRequest("إعادة التوليد بتبدأ من الجزء الأول.", "BAD_CHUNK_FORCE");
      }

      /* هدف التخزين: الأساس في cited_explanation — الأوضاع في explanation[mode__cited].
         تقدّم الأجزاء (chunksDone/chunkSections) بيتخزن جوه نفس الكائن —
         القراءة الموجودة بتتجاهل الحقول الزيادة فمفيش تعارض مع الدروس القديمة. */
      let target: Record<string, unknown>;
      if (chunkMode === "base") {
        const baseRaw = row?.cited_explanation;
        target =
          baseRaw && typeof baseRaw === "object" && !Array.isArray(baseRaw) && Array.isArray((baseRaw as { sections?: unknown }).sections)
            ? { ...(baseRaw as Record<string, unknown>) }
            : { sections: [] };
      } else {
        const existingMode = readCitedMode(stored.rawExplanation, chunkMode);
        target = existingMode ? { ...existingMode } : { sections: [] };
      }
      const chunksDone: number[] = Array.isArray(target.chunksDone)
        ? (target.chunksDone as unknown[]).filter((n): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0)
        : [];
      const chunkSectionsStore: Record<string, LessonCitedExplanation["sections"]> =
        target.chunkSections && typeof target.chunkSections === "object" && !Array.isArray(target.chunkSections)
          ? (target.chunkSections as Record<string, LessonCitedExplanation["sections"]>)
          : {};

      const cachedSections = chunkSectionsStore[String(chunkIndex)];
      const isCached = Array.isArray(cachedSections) && chunksDone.includes(chunkIndex);

      /* التسلسل إجباري: الجزء الحالي لازم يكون الجاي بالظبط (أو متخزَّن) —
         يضمن ترتيب الأقسام ويمنع تخطي الحجز. */
      if (!isCached && chunkIndex !== chunksDone.length) {
        return badRequest(
          `الجزء ده محتاج الأجزاء اللي قبله (${chunksDone.length} متولدة) يتولّدوا الأول.`,
          "CHUNK_OUT_OF_ORDER"
        );
      }

      /** تركيب الشرح الكامل من أجزائه بالترتيب — اللي بيتعرض للطالب. */
      const assembled = (): LessonCitedExplanation => ({
        sections: chunks.flatMap((_, i) => chunkSectionsStore[String(i)] ?? []),
      });

      if (isCached) {
        // جزء متولد من قبل ⇒ رجوع فوري بلا أي تكلفة.
        return NextResponse.json({
          ok: true,
          chunkIndex,
          totalChunks: chunks.length,
          done: chunksDone.includes(chunks.length - 1),
          cached: true,
          cited: assembled(),
        });
      }

      /* 💳 المحاسبة: الجزء الأول بيحجز كريدت واحد للشرح كله — باقي الأجزاء
         تكملة على نفس الحجز (شرح = كريدت واحد مهما طال التفريغ). */
      let creditRefId: string | null = null;
      if (chunkIndex === 0) {
        const guard = await guardAiAccessAndReserve(supabase, user.id, "chat", {
          isAnonymous: Boolean(user.is_anonymous),
          cost: getCreditCost("chat"),
          refId: `lc-cited-chunk:${user.id}:${dayId}:${Date.now().toString(36)}`,
        });
        if (!guard.ok) return guard.response;
        creditRefId = guard.refId;
      }

      try {
        const chunkSegments = chunks[chunkIndex];
        const isLast = chunkIndex === chunks.length - 1;
        const completion = await aiRouter.completeChat("explain", {
          messages: buildCitedMessages({
            topic,
            subject: subjectName,
            description,
            segments: chunkSegments,
            modeHint: chunkMode === "base" ? undefined : CITED_MODE_HINTS[chunkMode],
            extraHint: citedChunkHint(chunkIndex, chunks.length),
            languageHint: explanationLanguageInstruction(lang),
            teachingHint,
          }),
          temperature: 0.3,
          maxTokens: 4096,
          usage,
        });

        const parsed = parseCitedExplanation(completion.content ?? "", chunkSegments);
        if (!parsed.ok) {
          console.warn("lesson-content: cited chunk rejected:", parsed.reason, `chunk ${chunkIndex}/${chunks.length}`);
          if (creditRefId) await refundAiCreditIfNeeded(supabase, user.id, creditRefId);
          return NextResponse.json(
            {
              error: {
                message: "الرد جه بدون مراجع صالحة من التفريغ — أعد المحاولة.",
                code: "CITED_INVALID",
              },
            },
            { status: 502 }
          );
        }

        await recordAiOperation(supabase, {
          userId: user.id,
          provider: completion.provider,
          model: completion.model,
          taskType: "chat",
          status: "completed",
          usage: completion.usage,
          contentLength: (completion.content ?? "").length,
        });

        chunkSectionsStore[String(chunkIndex)] = parsed.cited.sections;
        chunksDone.push(chunkIndex);
        const citedFull = assembled();
        const summary =
          chunkMode === "base" && isLast && parsed.summary
            ? parsed.summary
            : chunkMode === "base"
              ? stored.summary
              : null;

        /* حفظ — نفس نمط المسار الأساسي (best-effort عن التفريغ المجلوب). */
        const now = new Date().toISOString();
        const patch: Record<string, unknown> = { updated_at: now };
        if (chunkMode === "base") {
          patch.cited_explanation = { sections: citedFull.sections, chunksDone, chunkSections: chunkSectionsStore };
          if (summary) patch.summary = summary;
          if (fromLecture) patch.transcript = { segments };
          patch.generated_at = now;
        } else {
          patch.explanation = {
            ...stored.rawExplanation,
            [citedModeKey(chunkMode)]: { sections: citedFull.sections, chunksDone, chunkSections: chunkSectionsStore },
          };
        }
        const { error: saveError } = await supabase
          .from("lesson_content")
          .upsert({ user_id: user.id, day_id: dayId, ...patch }, { onConflict: "user_id,day_id" });
        if (saveError) {
          console.warn("lesson-content: حفظ جزء الشرح فشل:", saveError.message);
        }

        return NextResponse.json({
          ok: true,
          chunkIndex,
          totalChunks: chunks.length,
          done: isLast,
          cached: false,
          cited: citedFull,
          summary,
        });
      } catch (error) {
        if (creditRefId) await refundAiCreditIfNeeded(supabase, user.id, creditRefId);
        if (!(error instanceof AiProviderError)) throw error;
        const isRate = error.status === 429;
        alertProviderError(error, alertCtx);
        return NextResponse.json(
          {
            error: {
              message: isRate ? "الخدمة مشغولة دلوقتي. حاول تاني بعد شوية." : "حصل خطأ أثناء توليد جزء من الشرح.",
              code: isRate ? "PROVIDER_RATE_LIMIT" : "PROVIDER_ERROR",
            },
          },
          { status: isRate ? 429 : 502 }
        );
      }
    }

    /* ── شرح وحدة واحدة (lazy per-unit — إصلاح الـ 500/504 للمواد الكبيرة):
          نداء LLM صغير سريع لكل شريحة بدل المادة كلها في نداء واحد. ── */
    if (body.action === "explain_unit") {
      // «اشرح الكل» = سلسلة نداءات صغيرة من الكلاينت — الحد العالي بيسمح بيها.
      const limited = await checkRateLimit(`lesson-content-unit:${user.id}`, 120, 60_000, "message");
      if (limited) return limited;

      const material = readSourceMaterial(row?.source_material);
      if (!material) {
        return badRequest("مفيش مادة مرفوعة للدرس — ارفع المادة الأول.", "NO_MATERIAL");
      }
      const unitNumber = typeof body.unitNumber === "number" ? body.unitNumber : Number(body.unitNumber);
      if (!Number.isInteger(unitNumber) || unitNumber < 1) {
        return badRequest("رقم الوحدة غير صالح.", "BAD_UNIT");
      }
      const unit = material.units.find((u) => u.number === unitNumber);
      if (!unit) {
        return badRequest(`الوحدة رقم ${unitNumber} مش موجودة في المادة (${material.units.length} وحدة).`, "BAD_UNIT");
      }
      const unitMode: ExplanationMode = isExplanationMode(body.mode) ? body.mode : "general";
      // أسلوب الشرح + «عربي + EN» — اختيارات المستكشف (مالهاش علاقة بـ explanation_lang/CHECK).
      const unitStyle: UnitExplanationStyle = isUnitExplanationStyle(body.style) ? body.style : "plain";
      const unitBilingual = body.langOverride === "bilingual";
      const forceUnit = body.force === true;
      const store = readUnitExplanations(row?.unit_explanations);
      // المفتاح مركّب (mode__style__langSuffix مع حذف الافتراضي — موثَّق في unit-explanations).
      const existing = unitEntry(store, unitNumber, unitMode, unitStyle, unitBilingual);
      const stale = existing ? isUnitEntryStale(existing, material.uploadedAt) : false;

      // وضع التلخيصي: derivation نصي من الشرح العام للوحدة (بدون AI لو متخزَّن).
      if (unitMode === "summary") {
        const baseEntry = unitEntry(store, unitNumber, "general", unitStyle, unitBilingual);
        if (baseEntry && !isUnitEntryStale(baseEntry, material.uploadedAt)) {
          const text = baseEntry.cited ? deriveSummaryFromCited(baseEntry.cited) : baseEntry.text ?? "";
          if (text.trim()) {
            return NextResponse.json({
              ok: true,
              unit: { number: unit.number, label: unit.label },
              mode: unitMode,
              kind: "text",
              text,
              fallback: baseEntry.fallback === true,
              cached: !forceUnit,
              stale,
              saved: true,
            });
          }
        }
        // مفيش عام متخزَّن (أو قديم) — نولّده الأول (نداء صغير واحد) ونشتق منه.
        const prevSummary = previousUnitSummaryLine(store, unitNumber);
        const summaryInput = {
          topic,
          subject: subjectName,
          material,
          unit,
          mode: "general" as ExplanationMode,
          prevSummaryLine: prevSummary,
          languageHint: explanationLanguageInstruction(lang),
          // ⚡ تخصيص تدريسي على مستوى الوحدة — نوع المحتوى من نص الوحدة نفسها.
          teachingHint: [teachingSystemPrompt(teachingProfile, detectContentType(unit.text), lang), professorStyleDirectiveText].filter(Boolean).join("\n\n"),
          description,
          style: unitStyle,
          bilingual: unitBilingual,
        };
        let result: Awaited<ReturnType<typeof generateUnitEntry>>;
        // 💳 حجز قبل نداء المزود — نفس مرجع الطلب لفرعي summary/detail
        // (حصريان) ⇒ محاولة واحدة = كريدت واحد، والفشل يسترجع.
        const explainGuard = await guardAiAccessAndReserve(supabase, user.id, "chat", {
          isAnonymous: Boolean(user.is_anonymous),
          cost: getCreditCost("chat"),
          refId: `lc-explain:${user.id}:${dayId}:${unitNumber}:${unitMode}:${Date.now().toString(36)}`,
        });
        if (!explainGuard.ok) return explainGuard.response;
        try {
          result = await generateUnitEntry({
            messages: buildUnitMessages(summaryInput),
            fallbackMessages: buildUnitTextMessages(summaryInput),
            unit,
            usage,
          });
        } catch (error) {
          await refundAiCreditIfNeeded(supabase, user.id, explainGuard.refId);
          if (!(error instanceof AiProviderError)) throw error;
          return providerErrorResponse(error, alertCtx);
        }
        await recordAiOperation(supabase, {
          userId: user.id,
          provider: result.completion.provider,
          model: result.completion.model,
          taskType: "chat",
          status: "completed",
          usage: result.completion.usage,
          contentLength: (result.completion.content ?? "").length,
        });
        const nextStore = withUnitExplanation(store, unitNumber, "general", result.entry, unitStyle, unitBilingual);
        const now = new Date().toISOString();
        const saved = await supabase
          .from("lesson_content")
          .upsert(
            { user_id: user.id, day_id: dayId, unit_explanations: nextStore, updated_at: now },
            { onConflict: "user_id,day_id" }
          )
          .then((r: { error: unknown }) => !r.error)
          .catch(() => false);
        // fallback نصي ⇒ نص الوحدة نفسه هو التلخيصي (مفيش cited نشتق منه).
        const summaryText = result.entry.cited ? deriveSummaryFromCited(result.entry.cited) : result.entry.text ?? "";
        return NextResponse.json({
          ok: true,
          unit: { number: unit.number, label: unit.label },
          mode: unitMode,
          kind: "text",
          text: summaryText,
          fallback: result.entry.fallback === true,
          cached: false,
          stale: false,
          saved,
        });
      }

      // عام / تفصيلي — توليد cited صغير متحقَّق منه لنص الوحدة نفسها.
      if (existing && !forceUnit && !stale) {
        return NextResponse.json({
          ok: true,
          unit: { number: unit.number, label: unit.label },
          mode: unitMode,
          kind: existing.kind,
          cited: existing.cited,
          text: existing.text,
          summaryLine: existing.summaryLine,
          fallback: existing.fallback === true,
          cached: true,
          stale: false,
          saved: true,
        });
      }

      const prevSummary = previousUnitSummaryLine(store, unitNumber);
      const unitInput = {
        topic,
        subject: subjectName,
        material,
        unit,
        mode: unitMode,
        prevSummaryLine: prevSummary,
        languageHint: explanationLanguageInstruction(lang),
        // ⚡ تخصيص تدريسي على مستوى الوحدة — نوع المحتوى من نص الوحدة نفسها.
        teachingHint: [teachingSystemPrompt(teachingProfile, detectContentType(unit.text), lang), professorStyleDirectiveText].filter(Boolean).join("\n\n"),
        description,
        style: unitStyle,
        bilingual: unitBilingual,
      };
      let result: Awaited<ReturnType<typeof generateUnitEntry>>;
      // 💳 نفس مرجع فرع explain_unit — الفرعان حصريان ⇒ كريدت واحد للطلب
      const explainGuard = await guardAiAccessAndReserve(supabase, user.id, "chat", {
        isAnonymous: Boolean(user.is_anonymous),
        cost: getCreditCost("chat"),
        refId: `lc-explain:${user.id}:${dayId}:${unitNumber}:${unitMode}:${Date.now().toString(36)}`,
      });
      if (!explainGuard.ok) return explainGuard.response;
      try {
        result = await generateUnitEntry({
          messages: buildUnitMessages(unitInput),
          fallbackMessages: buildUnitTextMessages(unitInput),
          unit,
          usage,
        });
      } catch (error) {
        await refundAiCreditIfNeeded(supabase, user.id, explainGuard.refId);
        if (!(error instanceof AiProviderError)) throw error;
        return providerErrorResponse(error, alertCtx);
      }

      await recordAiOperation(supabase, {
        userId: user.id,
        provider: result.completion.provider,
        model: result.completion.model,
        taskType: "chat",
        status: "completed",
        usage: result.completion.usage,
        contentLength: (result.completion.content ?? "").length,
      });

      const entry = result.entry;
      const nextStore = withUnitExplanation(store, unitNumber, unitMode, entry, unitStyle, unitBilingual);
      const now = new Date().toISOString();
      let saved = false;
      try {
        const { error: upsertError } = await supabase.from("lesson_content").upsert(
          { user_id: user.id, day_id: dayId, unit_explanations: nextStore, updated_at: now },
          { onConflict: "user_id,day_id" }
        );
        if (upsertError) console.warn("lesson-content: حفظ شرح الوحدة فشل:", upsertError.message);
        else saved = true;
      } catch (saveError) {
        console.warn("lesson-content: حفظ شرح الوحدة فشل:", saveError);
      }

      return NextResponse.json({
        ok: true,
        unit: { number: unit.number, label: unit.label },
        mode: unitMode,
        kind: entry.kind,
        cited: entry.cited,
        text: entry.text,
        summaryLine: entry.summaryLine,
        fallback: entry.fallback === true,
        cached: false,
        stale: false,
        saved,
        model: entry.model,
        generatedAt: entry.generatedAt,
      });
    }

    /* ── Checkpoints — أسئلة الأقسام (اختيارية مش بوابة): نداء AI واحد مجمّع ── */
    if (body.action === "checkpoints") {
      const limited = await checkRateLimit(`lesson-content-checkpoints:${user.id}`, 15, 60_000, "message");
      if (limited) return limited;

      const forceCheckpoints = body.force === true;
      const existingCheckpoints = readCheckpoints(row?.checkpoints);
      if (existingCheckpoints.length > 0 && !forceCheckpoints) {
        return NextResponse.json({ ok: true, cached: true, checkpoints: existingCheckpoints });
      }

      const outlineSections = extractOutline({ cited: stored.cited, modes: stored.modes });
      if (outlineSections.length === 0) {
        return badRequest("مفيش أقسام للدرس — ولّد الشرح الأول.", "NO_OUTLINE");
      }

      // سياق كل قسم — من الشرح الم citied (نص جمل القسم) أو من markdown.
      const sectionContexts = outlineSections.map((section) => {
        const citedSection = stored.cited?.sections.find((s) => s.heading === section.heading);
        const contextText = citedSection
          ? citedSection.claims.map((claim) => claim.text).join(" ")
          : typeof stored.modes["simple"] === "string"
            ? (stored.modes["simple"] as string)
            : "";
        return { id: section.id, heading: section.heading, context: contextText.slice(0, 1_500) };
      });

      let completion;
      // 💳 حجز قبل نداء المزود — الفشل يسترجع (كاتالوج ai_chat = 1)
      const cpGuard = await guardAiAccessAndReserve(supabase, user.id, "chat", {
        isAnonymous: Boolean(user.is_anonymous),
        cost: getCreditCost("chat"),
        refId: `lc-checkpoints:${user.id}:${dayId}:${Date.now().toString(36)}`,
      });
      if (!cpGuard.ok) return cpGuard.response;
      try {
        completion = await aiRouter.completeChat("chat", {
          messages: [
            { role: "system", content: systemPromptFor(lang, teachingHint) },
            {
              role: "user",
              content:
                `درس «${topic}» (مادة ${subjectName}) مقسّم لأقسام. اعمل **سؤال تحقق واحد** لكل قسم (اختياري مش امتحان). ` +
                `ارجع JSON مصفوفة فقط بالشكل ده بلا أي شرح:\n` +
                `[{ "sectionId": "معرّف القسم زي ما هو", "question": "سؤال قصير يتحقق من فهم القسم", "options": ["خيار", "خيار", "خيار"], "correctIndex": 0, "hint": "تلميح للتلميذ مش الحل" }]\n` +
                `— ٣ خيارات لكل سؤال، الإجابة الصحيحة من سياق القسم نفسه، ${langPhrase(lang)}.\n\nالأقسام:\n` +
                sectionContexts
                  .map((s) => `### ${s.id} — ${s.heading}\n${s.context}`)
                  .join("\n\n"),
            },
          ],
          temperature: 0.4,
          maxTokens: 2500,
          usage,
        });
      } catch (error) {
        await refundAiCreditIfNeeded(supabase, user.id, cpGuard.refId);
        if (!(error instanceof AiProviderError)) throw error;
        const isRate = error.status === 429;
        alertProviderError(error, alertCtx);
        return NextResponse.json(
          { error: { message: isRate ? "الخدمة مشغولة دلوقتي. حاول تاني بعد شوية." : "حصل خطأ أثناء الاتصال بالمساعد. حاول تاني.", code: isRate ? "PROVIDER_RATE_LIMIT" : "PROVIDER_ERROR" } },
          { status: isRate ? 429 : 502 }
        );
      }

      const items = parseCheckpoints(completion.content ?? "", outlineSections.map((s) => ({ id: s.id, heading: s.heading })));
      if (!items) {
        await refundAiCreditIfNeeded(supabase, user.id, cpGuard.refId);
        return NextResponse.json(
          { error: { message: "الرد جه بدون أسئلة صالحة. جرّب تاني.", code: "CHECKPOINTS_INVALID" } },
          { status: 502 }
        );
      }

      await recordAiOperation(supabase, {
        userId: user.id,
        provider: completion.provider,
        model: completion.model,
        taskType: "chat",
        status: "completed",
        usage: completion.usage,
        contentLength: (completion.content ?? "").length,
      });

      const now = new Date().toISOString();
      let saved = false;
      try {
        const { error: upsertError } = await supabase
          .from("lesson_content")
          .upsert({ user_id: user.id, day_id: dayId, checkpoints: { items, generatedAt: now }, updated_at: now }, { onConflict: "user_id,day_id" });
        if (upsertError) {
          console.warn("lesson-content: حفظ الـ checkpoints فشل (migration ناقصة؟):", upsertError.message);
        } else {
          saved = true;
        }
      } catch (saveError) {
        console.warn("lesson-content: حفظ الـ checkpoints فشل:", saveError);
      }
      return NextResponse.json({ ok: true, cached: false, saved, checkpoints: items });
    }

    /* ── تسجيل إجابة سؤال قسم (يغذّي نقاط التحسين) ── */
    if (body.action === "checkpoint_answer") {
      const limited = await checkRateLimit(`lesson-content-cp-answer:${user.id}`, 60, 60_000, "message");
      if (limited) return limited;

      const checkpointId = typeof body.checkpointId === "string" ? clampText(body.checkpointId, 64).trim() : "";
      const chosenIndex = typeof body.chosenIndex === "number" && Number.isInteger(body.chosenIndex) ? body.chosenIndex : -1;
      if (!checkpointId || chosenIndex < 0) return badRequest("بيانات الإجابة ناقصة.", "BAD_ANSWER");

      const storedCheckpoints = readCheckpoints(row?.checkpoints);
      const item = storedCheckpoints.find((cp) => cp.id === checkpointId);
      if (!item) return badRequest("السؤال مش موجود — ولّد الأسئلة الأول.", "NOT_FOUND");

      const now = new Date().toISOString();
      const items: StoredCheckpoint[] = storedCheckpoints.map((cp) =>
        cp.id === checkpointId ? { ...cp, answer: chosenIndex, answeredAt: now } : cp
      );
      const { error: saveError } = await supabase
        .from("lesson_content")
        .upsert({ user_id: user.id, day_id: dayId, checkpoints: { items, generatedAt: now }, updated_at: now }, { onConflict: "user_id,day_id" });
      if (saveError) {
        console.warn("lesson-content: حفظ إجابة الـ checkpoint فشل:", saveError.message);
        return NextResponse.json(
          { error: { message: "مقدرنش نحفظ إجابتك. جرّب تاني.", code: "SAVE_FAILED" } },
          { status: 500 }
        );
      }
      return NextResponse.json({ ok: true, checkpoints: items });
    }

    /* ── المراجعة المتباعدة (SRS — Leitner): تقييم كارت يحرّك الصندوق ── */
    if (body.action === "srs_review") {
      const limited = await checkRateLimit(`lesson-content-srs:${user.id}`, 120, 60_000, "message");
      if (limited) return limited;

      const key = typeof body.key === "string" ? clampText(body.key, 300).trim() : "";
      const known = body.known === true;
      if (!key) return badRequest("مفيش معرّف كارت.", "BAD_KEY");

      // المفتاح لازم يطابق كارت من الكروت المخزّنة — مش بنقبل مفاتيح مختلقة.
      const cards = readFlashcards(row?.questions);
      if (!cards.some((card) => cardKey(card.front) === key)) {
        return badRequest("الكارت مش موجود في كروت الدرس المخزّنة.", "CARD_NOT_FOUND");
      }

      const state = readSrsState(row?.srs);
      const next = reviewCard(state, key, known, new Date().toISOString());
      const { error: saveError } = await supabase
        .from("lesson_content")
        .upsert({ user_id: user.id, day_id: dayId, srs: next, updated_at: new Date().toISOString() }, { onConflict: "user_id,day_id" });
      if (saveError) {
        console.warn("lesson-content: حفظ حالة SRS فشل (migration ناقصة؟):", saveError.message);
        return NextResponse.json(
          { error: { message: "مقدرنش نحفظ تقدم المراجعة. جرّب تاني.", code: "SAVE_FAILED" } },
          { status: 500 }
        );
      }
      return NextResponse.json({ ok: true, srs: next });
    }

    /* ── 🔖 Bookmarks — إضافة/حذف ماركر قسم/نقطة فيديو ── */
    if (body.action === "add_bookmark") {
      const limited = await checkRateLimit(`lesson-content-bookmark:${user.id}`, 60, 60_000, "message");
      if (limited) return limited;

      const input = body.bookmark && typeof body.bookmark === "object" && !Array.isArray(body.bookmark)
        ? (body.bookmark as Record<string, unknown>)
        : null;
      const sectionId = typeof input?.sectionId === "string" ? clampText(input.sectionId, 120).trim() : "";
      const heading = typeof input?.heading === "string" ? clampText(input.heading, 200).trim() : "";
      if (!sectionId || !heading) return badRequest("بيانات الماركر ناقصة (لازم قسم وعنوان).", "BAD_BOOKMARK");
      const videoT =
        typeof input?.videoT === "number" && Number.isFinite(input.videoT) && input.videoT >= 0
          ? Math.floor(input.videoT)
          : null;

      const existing = readBookmarks(row?.bookmarks);
      const { items, item } = addBookmark(existing, { kind: "section", sectionId, heading, videoT });
      if (!item) {
        // متكرر أو وصلنا الحد — رجّع القائمة الحالية (idempotent) مش خطأ.
        return NextResponse.json({ ok: true, duplicated: true, bookmarks: existing });
      }
      const { error: saveError } = await supabase
        .from("lesson_content")
        .upsert(
          { user_id: user.id, day_id: dayId, bookmarks: { items, updatedAt: new Date().toISOString() }, updated_at: new Date().toISOString() },
          { onConflict: "user_id,day_id" }
        );
      if (saveError) {
        console.warn("lesson-content: حفظ الماركر فشل (migration ناقصة؟):", saveError.message);
        return NextResponse.json(
          { error: { message: "مقدرنش نحفظ الماركر. جرّب تاني.", code: "SAVE_FAILED" } },
          { status: 500 }
        );
      }
      return NextResponse.json({ ok: true, bookmarks: items });
    }

    if (body.action === "remove_bookmark") {
      const limited = await checkRateLimit(`lesson-content-bookmark:${user.id}`, 60, 60_000, "message");
      if (limited) return limited;

      const bookmarkId = typeof body.bookmarkId === "string" ? clampText(body.bookmarkId, 64).trim() : "";
      if (!bookmarkId) return badRequest("مفيش معرّف ماركر.", "BAD_BOOKMARK");

      const items = removeBookmark(readBookmarks(row?.bookmarks), bookmarkId);
      const { error: saveError } = await supabase
        .from("lesson_content")
        .upsert(
          { user_id: user.id, day_id: dayId, bookmarks: { items, updatedAt: new Date().toISOString() }, updated_at: new Date().toISOString() },
          { onConflict: "user_id,day_id" }
        );
      if (saveError) {
        console.warn("lesson-content: حذف الماركر فشل:", saveError.message);
        return NextResponse.json(
          { error: { message: "مقدرنش نحذف الماركر. جرّب تاني.", code: "SAVE_FAILED" } },
          { status: 500 }
        );
      }
      return NextResponse.json({ ok: true, bookmarks: items });
    }

    /* ── الملخصات بأشكالها الأربعة (P4 — نداء AI واحد مجمّع، تخزين مرة) ── */
    if (body.action === "summaries") {
      const limited = await checkRateLimit(`lesson-content-summaries:${user.id}`, 15, 60_000, "message");
      if (limited) return limited;

      const forceSummaries = body.force === true;
      const existing = readStoredSummaries(row?.summaries);
      if (existing && !forceSummaries && existing.quick && existing.detailed) {
        return NextResponse.json({ ok: true, cached: true, summaries: existing });
      }

      // مصدر التلخيص: الشرح الم citied الأول (المصدر الأساسي) — وإلا الأوضاع المخزّنة.
      // المصدر: الشرح الكامل المخزّن، وإلا الأوضاع المخزّنة، وإلا شروح الوحدات
      // (مسار المادة — «اشرح وحدة وحدة» بيخزن هنا بس). طبقات بالترتيب.
      const unitsSourceText = Object.values(readUnitExplanations(row?.unit_explanations))
        .flatMap((byMode) => Object.values(byMode))
        .map((entry) => (entry.cited ? citedToText(entry.cited) : entry.text ?? ""))
        .filter((t) => t.trim())
        .join("\n\n");
      const sourceText = (
        stored.cited
          ? citedToText(stored.cited)
          : Object.values(stored.modes).filter((v) => typeof v === "string" && v.trim()).join("\n\n") || unitsSourceText
      ).slice(0, 12_000);
      if (!sourceText.trim()) {
        return badRequest("مفيش شرح مخزّن للتلخيص — ولّد الشرح الأول.", "NO_SOURCE");
      }

      let completion;
      try {
        completion = await aiRouter.completeChat("chat", {
          messages: [
            { role: "system", content: systemPromptFor(lang, teachingHint) },
            {
              role: "user",
              content:
                `اكتب ٤ ملخصات لمحتوى الدرس «${topic}» (مادة ${subjectName}) الآتي. ارجع JSON فقط بالشكل ده بلا أي شرح:\n` +
                `{ "quick": "ملخص سريع في ٣-٥ نقاط واضحة", "detailed": "ملخص تفصيلي منظم بعناوين فرعية (##)", "academic": "صياغة أكاديمية دقيقة بالتعريفات والمصطلحات", "exam_revision": "أهم النقاط اللي بتتكرر في الامتحانات — مراجعة ليلة الامتحان" }\n` +
                `كل ملخص ${langPhrase(lang)}، وكل واحد ≤ ${MAX_SUMMARY_KIND_CHARS} حرف.\n\nمحتوى الدرس:\n${sourceText}`,
            },
          ],
          temperature: 0.3,
          maxTokens: 3000,
          usage,
        });
      } catch (error) {
        if (!(error instanceof AiProviderError)) throw error;
        const isRate = error.status === 429;
        alertProviderError(error, alertCtx);
        return NextResponse.json(
          { error: { message: isRate ? "الخدمة مشغولة دلوقتي. حاول تاني بعد شوية." : "حصل خطأ أثناء الاتصال بالمساعد. حاول تاني.", code: isRate ? "PROVIDER_RATE_LIMIT" : "PROVIDER_ERROR" } },
          { status: isRate ? 429 : 502 }
        );
      }

      let parsed: unknown;
      try {
        parsed = parseJsonPayload(completion.content ?? "");
      } catch (parseError) {
        alertOwnerOfError({
          route: "/api/lesson-content",
          code: "SUMMARIES_INVALID",
          httpStatus: 502,
          message: parseError instanceof Error ? parseError.message : String(parseError),
          provider: completion.provider,
          model: completion.model,
          extra: "رد الموديل مش JSON صالح — بيتحلّل تلقائيًا كفشل Summaries.",
          ...alertCtx,
        });
        parsed = null;
      }
      const summaries: LessonSummaries = {};
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        for (const kind of SUMMARY_KINDS) {
          const value = record[kind];
          if (typeof value === "string" && value.trim()) summaries[kind] = value.trim().slice(0, MAX_SUMMARY_KIND_CHARS);
        }
      }
      if (!summaries.quick || !summaries.detailed) {
        return NextResponse.json(
          { error: { message: "الرد جه بدون ملخصات صالحة. جرّب تاني.", code: "SUMMARIES_INVALID" } },
          { status: 502 }
        );
      }

      await recordAiOperation(supabase, {
        userId: user.id,
        provider: completion.provider,
        model: completion.model,
        taskType: "chat",
        status: "completed",
        usage: completion.usage,
        contentLength: (completion.content ?? "").length,
      });

      const saved = await (async () => {
        try {
          const { error: upsertError } = await supabase
            .from("lesson_content")
            .upsert(
              { user_id: user.id, day_id: dayId, summaries, updated_at: new Date().toISOString() },
              { onConflict: "user_id,day_id" }
            );
          if (upsertError) {
            console.warn("lesson-content: حفظ الملخصات فشل (migration ناقصة؟):", upsertError.message);
            return false;
          }
          return true;
        } catch (saveError) {
          console.warn("lesson-content: حفظ الملخصات فشل:", saveError);
          return false;
        }
      })();

      return NextResponse.json({ ok: true, cached: false, saved, summaries });
    }

    /* ── النوتة المربوطة بالدرس (P4 — بديل دائم لـ localStorage) ── */
    if (body.action === "save_note") {
      const limited = await checkRateLimit(`lesson-content-note:${user.id}`, 60, 60_000, "message");
      if (limited) return limited;

      const now = new Date().toISOString();
      let noteToStore: StoredLessonNote;
      if (body.note === null || body.note === undefined) {
        // undo — نمسح الربط المخزَّن.
        noteToStore = { last: null, updatedAt: now };
      } else if (body.note && typeof body.note === "object" && !Array.isArray(body.note)) {
        const noteRecord = body.note as Record<string, unknown>;
        const noteBody = typeof noteRecord.body === "string" ? clampText(noteRecord.body, MAX_NOTE_DB_CHARS).trim() : "";
        if (!noteBody) return badRequest("نص النوتة فاضي.", "BAD_NOTE");
        noteToStore = {
          last: {
            title: typeof noteRecord.title === "string" ? clampText(noteRecord.title, 200).trim() : "",
            body: noteBody,
            source: typeof noteRecord.source === "string" ? clampText(noteRecord.source, 120).trim() : "",
          },
          updatedAt: now,
        };
      } else {
        return badRequest("بيانات النوتة غير صالحة.", "BAD_NOTE");
      }

      const { error: saveError } = await supabase
        .from("lesson_content")
        .upsert({ user_id: user.id, day_id: dayId, notes: noteToStore, updated_at: now }, { onConflict: "user_id,day_id" });
      if (saveError) {
        console.warn("lesson-content: حفظ النوتة فشل (migration ناقصة؟):", saveError.message);
        return NextResponse.json(
          { error: { message: "مقدرنش نحفظ النوتة. جرّب تاني.", code: "SAVE_FAILED" } },
          { status: 500 }
        );
      }
      return NextResponse.json({ ok: true, notes: noteToStore });
    }

    /* ── حوّل جزء لفلاش كارد/MCQ (P4 — نص منسق يدخل النوتة عبر الـ postMessage الموجود) ── */
    if (body.action === "convert_note") {
      const limited = await checkRateLimit(`lesson-content-convert:${user.id}`, 20, 60_000, "message");
      if (limited) return limited;

      if (!isConversionKind(body.kind)) return badRequest("نوع التحويل غير معروف.", "BAD_KIND");
      const kind: ConversionKind = body.kind;
      const sourceText = typeof body.text === "string" ? clampText(body.text, MAX_CONVERSION_SOURCE_CHARS).trim() : "";
      if (!sourceText) return badRequest("مفيش نص للتحويل.", "NO_SOURCE");

      // «ولّد مرة»: نفس النص + نفس النوع ⇒ نفس الناتج من الكاش (بدون نداء).
      const conversionCacheKey = `${kind}|${sourceText.length}|${sourceText.slice(0, 160)}`;
      const cachedConversion = CONVERSION_CACHE.get(conversionCacheKey);
      if (cachedConversion && Date.now() - cachedConversion.ts < CONVERSION_CACHE_TTL_MS) {
        return NextResponse.json({ ok: true, cached: true, body: cachedConversion.body });
      }

      let completion;
      try {
        completion = await aiRouter.completeChat("chat", {
          messages: [
            { role: "system", content: systemPromptFor(lang, teachingHint) },
            { role: "user", content: `${CONVERSION_PROMPTS[kind](topic, langPhrase(lang))}\n\nالمحتوى:\n${sourceText}` },
          ],
          temperature: 0.3,
          maxTokens: 1200,
          usage,
        });
      } catch (error) {
        if (!(error instanceof AiProviderError)) throw error;
        const isRate = error.status === 429;
        alertProviderError(error, alertCtx);
        return NextResponse.json(
          { error: { message: isRate ? "الخدمة مشغولة دلوقتي. حاول تاني بعد شوية." : "حصل خطأ أثناء الاتصال بالمساعد. حاول تاني.", code: isRate ? "PROVIDER_RATE_LIMIT" : "PROVIDER_ERROR" } },
          { status: isRate ? 429 : 502 }
        );
      }

      const converted = (completion.content ?? "").trim().slice(0, 4000);
      if (!converted) {
        return NextResponse.json(
          { error: { message: "الموديل رجع بدون محتوى. حاول تاني.", code: "EMPTY_COMPLETION" } },
          { status: 502 }
        );
      }

      await recordAiOperation(supabase, {
        userId: user.id,
        provider: completion.provider,
        model: completion.model,
        taskType: "chat",
        status: "completed",
        usage: completion.usage,
        contentLength: converted.length,
      });

      CONVERSION_CACHE.set(conversionCacheKey, { body: converted, ts: Date.now() });
      return NextResponse.json({ ok: true, cached: false, body: converted });
    }

    /* ── ⚖️ Compare Mode — «قارن بين X وY»: مقارنة منظمة، تخزين مرة (كاش «ولّد مرة») ── */
    if (body.action === "compare") {
      const limited = await checkRateLimit(`lesson-content-compare:${user.id}`, 20, 60_000, "message");
      if (limited) return limited;

      const conceptA = typeof body.conceptA === "string" ? clampText(body.conceptA, MAX_CONCEPT_CHARS) : "";
      const conceptB = typeof body.conceptB === "string" ? clampText(body.conceptB, MAX_CONCEPT_CHARS) : "";
      const validated = validateCompareInput(conceptA, conceptB);
      if (!validated.ok) return badRequest(validated.error, "BAD_CONCEPTS");

      // «ولّد مرة»: نفس الزوج (بأي ترتيب) ⇒ نفس المقارنة من الكاش.
      const pairKey = `${dayId}|${comparePairKey(validated.a, validated.b)}`;
      const cachedCompare = COMPARE_CACHE.get(pairKey);
      if (cachedCompare && Date.now() - cachedCompare.ts < COMPARE_CACHE_TTL_MS) {
        return NextResponse.json({ ok: true, cached: true, body: cachedCompare.body });
      }

      let completion;
      try {
        completion = await aiRouter.completeChat("chat", {
          messages: [
            { role: "system", content: systemPromptFor(lang, teachingHint) },
            { role: "user", content: buildComparePrompt(topic, subjectName, validated.a, validated.b) },
          ],
          temperature: 0.3,
          maxTokens: 1600,
          usage,
        });
      } catch (error) {
        if (!(error instanceof AiProviderError)) throw error;
        const isRate = error.status === 429;
        alertProviderError(error, alertCtx);
        return NextResponse.json(
          { error: { message: isRate ? "الخدمة مشغولة دلوقتي. حاول تاني بعد شوية." : "حصل خطأ أثناء الاتصال بالمساعد. حاول تاني.", code: isRate ? "PROVIDER_RATE_LIMIT" : "PROVIDER_ERROR" } },
          { status: isRate ? 429 : 502 }
        );
      }

      const comparison = parseComparison(completion.content ?? "");
      if (!comparison) {
        return NextResponse.json(
          { error: { message: "المقارنة جهت بشكل غير مكتمل. جرّب تاني.", code: "COMPARE_INVALID" } },
          { status: 502 }
        );
      }

      await recordAiOperation(supabase, {
        userId: user.id,
        provider: completion.provider,
        model: completion.model,
        taskType: "chat",
        status: "completed",
        usage: completion.usage,
        contentLength: comparison.length,
      });

      COMPARE_CACHE.set(pairKey, { body: comparison.slice(0, MAX_COMPARISON_CHARS), ts: Date.now() });
      return NextResponse.json({ ok: true, cached: false, body: comparison });
    }

    /* ── فلاش كاردز من الشرح المخزّن (P5 — نداء AI واحد، تخزين مرة في questions jsonb) ── */
    if (body.action === "flashcards") {
      const limited = await checkRateLimit(`lesson-content-flashcards:${user.id}`, 15, 60_000, "message");
      if (limited) return limited;

      const forceFlash = body.force === true;
      const existingCards = readFlashcards(row?.questions);
      if (existingCards.length > 0 && !forceFlash) {
        return NextResponse.json({ ok: true, cached: true, flashcards: existingCards });
      }

      // المصدر: الشرح الكامل المخزّن، وإلا الأوضاع المخزّنة، وإلا شروح الوحدات
      // (مسار المادة — «اشرح وحدة وحدة» بيخزن هنا بس). طبقات بالترتيب.
      const unitsSourceText = Object.values(readUnitExplanations(row?.unit_explanations))
        .flatMap((byMode) => Object.values(byMode))
        .map((entry) => (entry.cited ? citedToText(entry.cited) : entry.text ?? ""))
        .filter((t) => t.trim())
        .join("\n\n");
      const sourceText = (
        stored.cited
          ? citedToText(stored.cited)
          : Object.values(stored.modes).filter((v) => typeof v === "string" && v.trim()).join("\n\n") || unitsSourceText
      ).slice(0, 12_000);
      if (!sourceText.trim()) {
        return badRequest("مفيش شرح مخزّن — ولّد الشرح الأول.", "NO_SOURCE");
      }

      let completion;
      try {
        completion = await aiRouter.completeChat("chat", {
          messages: [
            { role: "system", content: systemPromptFor(lang, teachingHint) },
            {
              role: "user",
              content:
                `اعمل من محتوى الدرس «${topic}» (مادة ${subjectName}) الآتي **فلاش كاردز للمراجعة**: من ٦ لـ ١٠ كروت، كل كارت فكرة واحدة مستقلة. ` +
                `ارجع JSON مصفوفة فقط بالشكل ده بلا أي شرح: [{"front": "سؤال/وجه الكارت", "back": "الإجابة/ظهر الكارت"}] — ${langPhrase(lang)}، والإجابات من المحتوى نفسه.\n\nمحتوى الدرس:\n${sourceText}`,
            },
          ],
          temperature: 0.4,
          maxTokens: 2500,
          usage,
        });
      } catch (error) {
        if (!(error instanceof AiProviderError)) throw error;
        const isRate = error.status === 429;
        alertProviderError(error, alertCtx);
        return NextResponse.json(
          { error: { message: isRate ? "الخدمة مشغولة دلوقتي. حاول تاني بعد شوية." : "حصل خطأ أثناء الاتصال بالمساعد. حاول تاني.", code: isRate ? "PROVIDER_RATE_LIMIT" : "PROVIDER_ERROR" } },
          { status: isRate ? 429 : 502 }
        );
      }

      const cards = parseFlashcards(completion.content ?? "");
      if (!cards) {
        return NextResponse.json(
          { error: { message: "الرد جه بدون فلاش كاردز صالحة. جرّب تاني.", code: "FLASHCARDS_INVALID" } },
          { status: 502 }
        );
      }

      await recordAiOperation(supabase, {
        userId: user.id,
        provider: completion.provider,
        model: completion.model,
        taskType: "chat",
        status: "completed",
        usage: completion.usage,
        contentLength: (completion.content ?? "").length,
      });

      let saved = false;
      try {
        const now = new Date().toISOString();
        const { error: upsertError } = await supabase
          .from("lesson_content")
          .upsert(
            // دمج جوه questions jsonb — matching وما جواه مايتمسحش (عمود مشترك).
            { user_id: user.id, day_id: dayId, questions: { ...((row?.questions as Record<string, unknown> | null) ?? {}), flashcards: cards, generatedAt: now }, updated_at: now },
            { onConflict: "user_id,day_id" }
          );
        if (upsertError) {
          console.warn("lesson-content: حفظ الفلاش كاردز فشل (migration ناقصة؟):", upsertError.message);
        } else {
          saved = true;
        }
      } catch (saveError) {
        console.warn("lesson-content: حفظ الفلاش كاردز فشل:", saveError);
      }

      return NextResponse.json({ ok: true, cached: false, saved, flashcards: cards });
    }

    /* ── Matching Cards — اربط المصطلح بالتعريف (المرحلة 3 — نداء AI واحد،
          تخزين مرة في questions jsonb جنب flashcards — بدون migration) ── */
    if (body.action === "matching_cards") {
      const limited = await checkRateLimit(`lesson-content-matching:${user.id}`, 15, 60_000, "message");
      if (limited) return limited;

      const forceMatching = body.force === true;
      const existingPairs = readMatchingPairs(row?.questions);
      if (existingPairs.length > 0 && !forceMatching) {
        return NextResponse.json({ ok: true, cached: true, pairs: existingPairs });
      }

      // المصدر: الشرح الكامل المخزّن، وإلا الأوضاع المخزّنة، وإلا شروح الوحدات
      // (مسار المادة — «اشرح وحدة وحدة» بيخزن هنا بس). طبقات بالترتيب.
      const unitsSourceText = Object.values(readUnitExplanations(row?.unit_explanations))
        .flatMap((byMode) => Object.values(byMode))
        .map((entry) => (entry.cited ? citedToText(entry.cited) : entry.text ?? ""))
        .filter((t) => t.trim())
        .join("\n\n");
      const sourceText = (
        stored.cited
          ? citedToText(stored.cited)
          : Object.values(stored.modes).filter((v) => typeof v === "string" && v.trim()).join("\n\n") || unitsSourceText
      ).slice(0, 12_000);
      if (!sourceText.trim()) {
        return badRequest("مفيش شرح مخزّن — ولّد الشرح الأول.", "NO_SOURCE");
      }

      let completion;
      try {
        completion = await aiRouter.completeChat("chat", {
          messages: [
            { role: "system", content: systemPromptFor(lang, teachingHint) },
            {
              role: "user",
              content:
                `اعمل من محتوى الدرس «${topic}» (مادة ${subjectName}) الآتي **أزواج مصطلح/تعريف** للMatching: من ٤ لـ ٨ أزواج، ` +
                `المصطلح كلمة أو عبارة قصيرة موجودة في المحتوى، والتعريف جملة واضحة من المحتوى نفسه (كل زوج مستقل ومتطابق فعلاً). ` +
                `ارجع JSON مصفوفة فقط بالشكل ده بلا أي شرح: [{"term": "المصطلح", "definition": "التعريف"}] — ${langPhrase(lang)}.\\n\\nمحتوى الدرس:\\n${sourceText}`,
            },
          ],
          temperature: 0.4,
          maxTokens: 2000,
          usage,
        });
      } catch (error) {
        if (!(error instanceof AiProviderError)) throw error;
        const isRate = error.status === 429;
        alertProviderError(error, alertCtx);
        return NextResponse.json(
          { error: { message: isRate ? "الخدمة مشغولة دلوقتي. حاول تاني بعد شوية." : "حصل خطأ أثناء الاتصال بالمساعد. حاول تاني.", code: isRate ? "PROVIDER_RATE_LIMIT" : "PROVIDER_ERROR" } },
          { status: isRate ? 429 : 502 }
        );
      }

      const pairs = parseMatchingPairs(completion.content ?? "");
      if (!pairs) {
        return NextResponse.json(
          { error: { message: "الرد جه بدون أزواج صالحة كفاية. جرّب تاني.", code: "MATCHING_INVALID" } },
          { status: 502 }
        );
      }

      await recordAiOperation(supabase, {
        userId: user.id,
        provider: completion.provider,
        model: completion.model,
        taskType: "chat",
        status: "completed",
        usage: completion.usage,
        contentLength: (completion.content ?? "").length,
      });

      // دمج جوه questions jsonb — flashcards وما جواها مايتلمسوش (عمود مشترك بدون migration).
      let saved = false;
      try {
        const now = new Date().toISOString();
        const mergedQuestions = {
          ...((row?.questions as Record<string, unknown> | null) ?? {}),
          matching: { pairs, generatedAt: now },
        };
        const { error: upsertError } = await supabase
          .from("lesson_content")
          .upsert({ user_id: user.id, day_id: dayId, questions: mergedQuestions, updated_at: now }, { onConflict: "user_id,day_id" });
        if (upsertError) {
          console.warn("lesson-content: حفظ الـ matching فشل (migration ناقصة؟):", upsertError.message);
        } else {
          saved = true;
        }
      } catch (saveError) {
        console.warn("lesson-content: حفظ الـ matching فشل:", saveError);
      }

      return NextResponse.json({ ok: true, cached: false, saved, pairs });
    }

    /* ── مختبر حل المشكلات (P6 — حل تدريجي بتوجيه AI، بدون محاكيات) ── */
    if (body.action === "problem_lab") {
      const labMode = body.mode === "step" ? "step" : "plan";

      const { data: labRow } = await supabase
        .from("lesson_content")
        .select("labs")
        .eq("user_id", user.id)
        .eq("day_id", dayId)
        .maybeSingle();
      const storedLabs = labRow?.labs ?? null;

      /* خطة جديدة: تقسيم المسألة لخطوات (توجيه من غير إجابات نهائية).
         النوع: problem = حسابية/برمجية (خطوات حل) · analytical = تحليلية/مقالية (خطوات تحليل وتقييم). */
      if (labMode === "plan") {
        const limited = await checkRateLimit(`lesson-content-lab:${user.id}`, 15, 60_000, "message");
        if (limited) return limited;

        const problem = typeof body.problem === "string" ? clampText(body.problem, MAX_LAB_PROBLEM_CHARS).trim() : "";
        if (!problem) return badRequest("اكتب المسألة الأول.", "NO_PROBLEM");
        const labKind: LabKind = isLabKind(body.kind) ? body.kind : "problem";

        const planPrompt =
          labKind === "analytical"
            ? `المسألة التحليلية دي لطالب بيدرس «${topic}» (مادة ${subjectName}):${eduLineFrom(body.edu)}\n${problem}\n\n` +
              GUIDED_LAB_INSTRUCTION +
              `\n\nالمطلوب: **خطوات تحليل** لحالة/سؤال مقالي — مش الإجابة النهائية. ارجع JSON فقط بالشكل ده بلا أي شرح:\n` +
              `{ "understanding": "فهم الحالة/السؤال في سطرين — إيه المعطيات والمطلوب تحليله", "steps": [{ "title": "عنوان الخطوة", "guidance": "توجيه يخلي الطالب يعرف يحلل إيه في الخطوة دي (أدلة، أطر، أبعاد، وجهة نظر) — من غير ما تحلله له" }] } ` +
              `— من ٣ لـ ٦ خطوات (مثل: تحديد المشكلة، جمع الأدلة من الحالة، تطبيق الأطر النظرية، تحليل الأبعاد، تقييم البدائل، صياغة التوصية)، ${langPhrase(lang)} والمصطلحات بالإنجليزية.`
            : `المسألة دي لطالب بيدرس «${topic}» (مادة ${subjectName}):${eduLineFrom(body.edu)}\n${problem}\n\n` +
              GUIDED_LAB_INSTRUCTION +
              `\n\nالمطلوب: حل توجيهي **خطوة بخطوة** — مش الحل النهائي. ارجع JSON فقط بالشكل ده بلا أي شرح:\n` +
              `{ "understanding": "فهم المسألة في سطرين — إيه المعطيات والمطلوب", "steps": [{ "title": "عنوان الخطوة", "guidance": "توجيه يخلي الطالب يعرف يعمل إيه في الخطوة دي — من غير ما تحلها له" }] } ` +
              `— من ٣ لـ ٦ خطوات مرتّبة، ${langPhrase(lang)} والمعادلات بالإنجليزية.`;

        let completion;
        try {
          completion = await aiRouter.completeChat("chat", {
            messages: [
              { role: "system", content: systemPromptFor(lang, teachingHint) },
              { role: "user", content: planPrompt },
            ],
            temperature: 0.3,
            maxTokens: 1800,
            usage,
          });
        } catch (error) {
          if (!(error instanceof AiProviderError)) throw error;
          const isRate = error.status === 429;
          alertProviderError(error, alertCtx);
          return NextResponse.json(
            { error: { message: isRate ? "الخدمة مشغولة دلوقتي. حاول تاني بعد شوية." : "حصل خطأ أثناء الاتصال بالمساعد. حاول تاني.", code: isRate ? "PROVIDER_RATE_LIMIT" : "PROVIDER_ERROR" } },
            { status: isRate ? 429 : 502 }
          );
        }

        const plan = parseLabPlan(completion.content ?? "");
        if (!plan) {
          return NextResponse.json(
            { error: { message: "الرد جه بدون خطة حل صالحة. جرّب تاني.", code: "LAB_PLAN_INVALID" } },
            { status: 502 }
          );
        }

        await recordAiOperation(supabase, {
          userId: user.id,
          provider: completion.provider,
          model: completion.model,
          taskType: "chat",
          status: "completed",
          usage: completion.usage,
          contentLength: (completion.content ?? "").length,
        });

        const now = new Date().toISOString();
        const session: LabSession = {
          id: `lab-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
          kind: labKind,
          problem,
          understanding: plan.understanding,
          steps: plan.steps,
          attempts: [],
          createdAt: now,
          updatedAt: now,
        };
        const labs = upsertLabSession(storedLabs, session);
        try {
          await supabase
            .from("lesson_content")
            .upsert({ user_id: user.id, day_id: dayId, labs, updated_at: now }, { onConflict: "user_id,day_id" });
        } catch (saveError) {
          console.warn("lesson-content: حفظ جلسة المختبر فشل (best-effort):", saveError);
        }
        return NextResponse.json({ ok: true, session });
      }

      /* تقييم محاولة خطوة — الجلسة لازم تكون مخزّنة. */
      const limited = await checkRateLimit(`lesson-content-lab-step:${user.id}`, 40, 60_000, "message");
      if (limited) return limited;

      const sessionId = typeof body.sessionId === "string" ? clampText(body.sessionId, 64).trim() : "";
      const stepIndex = typeof body.stepIndex === "number" ? body.stepIndex : -1;
      const attempt = typeof body.attempt === "string" ? clampText(body.attempt, MAX_LAB_ATTEMPT_CHARS).trim() : "";
      if (!sessionId || stepIndex < 0 || !attempt) {
        return badRequest("بيانات الخطوة ناقصة.", "BAD_STEP");
      }

      const session = readLabs(storedLabs).find((lab) => lab.id === sessionId);
      if (!session || !session.steps[stepIndex]) {
        return badRequest("جلسة المختبر مش موجودة — ابدأ جلسة جديدة.", "SESSION_NOT_FOUND");
      }
      const step = session.steps[stepIndex];

      let completion;
      try {
        completion = await aiRouter.completeChat("chat", {
          messages: [
            { role: "system", content: systemPromptFor(lang, teachingHint) },
            {
              role: "user",
              content:
                GUIDED_LAB_INSTRUCTION + "\n\n" +
                `المسألة: ${session.problem}\nفهم المسألة: ${session.understanding}\n\n` +
                `الخطوة (${stepIndex + 1} من ${session.steps.length}): ${step.title}\nتوجيه الخطوة: ${step.guidance}\n\n` +
                `محاولة الطالب:\n${attempt}\n\n` +
                (session.kind === "analytical"
                  ? `قيّم المحاولة **توجيهيًا** لتحليل مقالي (مش بحلّه له): عمق التحليل، قوة الأدلة من الحالة، سلامة تطبيق الأطر النظرية، ووضوح الحجة. ارجع JSON فقط بالشكل ده:\n`
                  : `قيّم المحاولة **توجيهيًا** (مش بحلها له). ارجع JSON فقط بالشكل ده:\n`) +
                `{ "verdict": "correct" | "partial" | "wrong", "feedback": "فيدباك محدد: إيه الصح، وإيه الناقص، وإيه الخطوة الجاية — ${langPhrase(lang)}" }`,
            },
          ],
          temperature: 0.2,
          maxTokens: 900,
          usage,
        });
      } catch (error) {
        if (!(error instanceof AiProviderError)) throw error;
        const isRate = error.status === 429;
        alertProviderError(error, alertCtx);
        return NextResponse.json(
          { error: { message: isRate ? "الخدمة مشغولة دلوقتي. حاول تاني بعد شوية." : "حصل خطأ أثناء الاتصال بالمساعد. حاول تاني.", code: isRate ? "PROVIDER_RATE_LIMIT" : "PROVIDER_ERROR" } },
          { status: isRate ? 429 : 502 }
        );
      }

      const verdict = parseLabVerdict(completion.content ?? "");
      if (!verdict) {
        return NextResponse.json(
          { error: { message: "تقييم الخطوة جه بشكل غير صالح. جرّب تاني.", code: "LAB_VERDICT_INVALID" } },
          { status: 502 }
        );
      }

      await recordAiOperation(supabase, {
        userId: user.id,
        provider: completion.provider,
        model: completion.model,
        taskType: "chat",
        status: "completed",
        usage: completion.usage,
        contentLength: (completion.content ?? "").length,
      });

      const now = new Date().toISOString();
      const updatedSession: LabSession = {
        ...session,
        attempts: [
          ...session.attempts.filter((a) => a.stepIndex !== stepIndex),
          { stepIndex, attempt, verdict: verdict.verdict, feedback: verdict.feedback, at: now },
        ].sort((a, b) => a.stepIndex - b.stepIndex),
        updatedAt: now,
      };
      const labs = upsertLabSession(storedLabs, updatedSession);
      try {
        await supabase
          .from("lesson_content")
          .upsert({ user_id: user.id, day_id: dayId, labs, updated_at: now }, { onConflict: "user_id,day_id" });
      } catch (saveError) {
        console.warn("lesson-content: تحديث جلسة المختبر فشل (best-effort):", saveError);
      }
      return NextResponse.json({ ok: true, session: updatedSession });
    }

    /* ── 🏁 إكمال الدرس (رحلة الدرس — محطة 3): تسجيل الإكمال مرة واحدة ──
       ممنوع كوينز إضافية للإكمال — كوينز الكويز نفسها محمية بالفهرس الفريد
       (user_id, source, ref_id) والسقف اليومي زي ما هما في /api/lesson-quiz/submit. */
    if (body.action === "complete_lesson") {
      const limited = await checkRateLimit(`lesson-content-complete:${user.id}`, 20, 60_000, "message");
      if (limited) return limited;

      // منع التكرار: لو فيه إكمال مخزَّن وصالح — نرجّعه كما هو (cached) بدون كتابة.
      const existing = readLessonCompletion(row?.completion);
      if (existing) {
        return NextResponse.json({ ok: true, completion: existing, cached: true });
      }

      if (body.completionKind !== "quiz" && body.completionKind !== "plain") {
        return badRequest("نوع الإكمال غير صالح (مسموح: quiz / plain).", "BAD_COMPLETION_KIND");
      }
      const completion: LessonCompletion =
        body.completionKind === "quiz"
          ? buildQuizCompletion(
              typeof body.quizAttemptId === "string" ? body.quizAttemptId : null,
              typeof body.score === "number" ? body.score : null
            )
          : buildPlainCompletion();

      const { error: saveError } = await supabase
        .from("lesson_content")
        .upsert(
          { user_id: user.id, day_id: dayId, completion, updated_at: new Date().toISOString() },
          { onConflict: "user_id,day_id" }
        );
      if (saveError) {
        console.warn("lesson-content: حفظ الإكمال فشل (migration ناقصة؟):", saveError.message);
        return NextResponse.json(
          { error: { message: "مقدرنش نسجّل إكمال الدرس. جرّب تاني.", code: "SAVE_FAILED" } },
          { status: 500 }
        );
      }
      return NextResponse.json({ ok: true, completion, cached: false });
    }

    /* ── مسار المصدر الأساسي: مادة الطالب المرفوعة (الأولوية) أو التفريغ المرتبط ── */
    const sourceMaterial = readSourceMaterial(row?.source_material);
    if (sourceMaterial) {
      // ⛔ مسار النداء الواحد على المادة كلها اتشال (إصلاح 500/504 من إنتاج:
      //    46 صفحة في برومبت واحد = أطول من مهلة الـ serverless 504 / ردود
      //    مقطوعة 500). التوليد بقى **لكل وحدة** عبر action: "explain_unit" —
      //    نداء صغير سريع لكل شريحة + تخزين `unit_explanations`.
      return NextResponse.json(
        {
          error: {
            message:
              "المادة بتتشرح وحدة وحدة (شريحة/صفحة) — اختار الشريحة من شريط الـ Slides أو اضغط «اشرح الكل».",
            code: "MATERIAL_PER_UNIT",
          },
        },
        { status: 400 }
      );
    }
    if (linkedLectureId) {
      let segments: TimedSegment[] = [];
      let transcriptFromLecture = false;

      // التفريغ المرتبط — المادة المرفوعة بتاخد مسار شرح الوحدات (فوق).
      segments = row?.transcript ? extractSegments(row.transcript) : [];

      // التفريغ مش محفوظ في الصف (حالة قديمة) → نجيبه من المحاضرة مرة ونحفظه.
      if (segments.length === 0) {
        const { data: lecture } = await supabase
          .from("lectures")
          .select("transcript_data")
          .eq("id", linkedLectureId!)
          .eq("user_id", user.id)
          .maybeSingle();
        segments = extractSegments(lecture?.transcript_data);
        transcriptFromLecture = segments.length > 0;
      }

      if (segments.length > 0) {
        /** حفظ best-effort — merge جوه الصف (فشل الحفظ ما يكسرش الرد). */
        const saveLessonContent = async (patch: Record<string, unknown>): Promise<boolean> => {
          const now = new Date().toISOString();
          try {
            const { error: upsertError } = await supabase.from("lesson_content").upsert(
              { user_id: user.id, day_id: dayId, ...patch, updated_at: now },
              { onConflict: "user_id,day_id" }
            );
            if (upsertError) {
              console.warn("lesson-content: حفظ فشل (migration ناقصة؟):", upsertError.message);
              return false;
            }
            return true;
          } catch (saveError) {
            console.warn("lesson-content: حفظ فشل:", saveError);
            return false;
          }
        };

        /** رد خطأ موحّد لأخطاء مزوّد الـ AI. */
        const providerError = (error: AiProviderError) => {
          const isRate = error.status === 429;
          const isUnavailable = error.status === 503;
          alertProviderError(error, alertCtx);
          return NextResponse.json(
            {
              error: {
                message: isRate
                  ? "الخدمة مشغولة دلوقتي. حاول تاني بعد شوية."
                  : "حصل خطأ أثناء الاتصال بالمساعد. حاول تاني.",
                code: isRate ? "PROVIDER_RATE_LIMIT" : isUnavailable ? "PROVIDER_UNAVAILABLE" : "PROVIDER_ERROR",
              },
            },
            { status: isUnavailable ? 503 : isRate ? 429 : 502 }
          );
        };

        /** رد خطأ Citations المرفوضة. */
        const citedInvalid = () =>
          NextResponse.json(
            {
              error: {
                message:
                  parsedReason === "BAD_HONESTY"
                    ? "الرد جه بأكثر من ثلث المراجع مش متطابقة مع التفريغ. جرّب تاني."
                    : "الرد جه بدون مراجع صالحة من التفريغ. جرّب تاني.",
                code: "CITED_INVALID",
              },
            },
            { status: 502 }
          );
        let parsedReason: string | null = null;

        /**
         * ensureCited — قراءة/توليد الشرح **الأساسي** المبني على التفريغ.
         * المصدر الأساسي للدرس المربوط — الأوضاع الثلاثة بتشتغل فوقه.
         */
        const ensureCited = async (
          forceFlag: boolean
        ): Promise<
          | { ok: true; cited: LessonCitedExplanation; summary: string | null; cached: boolean; saved: boolean }
          | { ok: false; response: NextResponse }
        > => {
          if (!forceFlag && stored.cited) {
            return { ok: true, cited: stored.cited, summary: stored.summary, cached: true, saved: true };
          }

          /* التفريغ الطويل ⇒ التقسيم إجباري: النداء الواحد بيعدي حد TPM
             (429 من Groq المجاني) — العميل بيشغّل الأجزاء بالترتيب مع progress. */
          const totalChunks = planCitedChunks(segments).length;
          if (totalChunks > 1 && !stored.cited) {
            return {
              ok: false,
              response: NextResponse.json(
                {
                  error: {
                    message: "التفريغ طويل — الشرح بيتولّد جزء جزء بالترتيب.",
                    code: "CITED_CHUNKS_REQUIRED",
                    totalChunks,
                  },
                },
                { status: 409 }
              ),
            };
          }

          let completion;
          try {
            completion = await aiRouter.completeChat("explain", {
              messages: buildCitedMessages({
                topic,
                subject: subjectName,
                description,
                segments,
                languageHint: explanationLanguageInstruction(lang),
                teachingHint,
              }),
              temperature: 0.3,
              maxTokens: 4096,
              usage,
            });
          } catch (error) {
            if (!(error instanceof AiProviderError)) throw error;
            return { ok: false, response: providerError(error) };
          }

          const parsed = parseCitedExplanation(completion.content ?? "", segments);
          if (!parsed.ok) {
            // الموديل رجع مراجع غير صالحة — مش بنحفظ «أرقام وهمية».
            console.warn("lesson-content: cited rejected:", parsed.reason);
            parsedReason = parsed.reason;
            return { ok: false, response: citedInvalid() };
          }
          const finalCited = parsed.cited;

          await recordAiOperation(supabase, {
            userId: user.id,
            provider: completion.provider,
            model: completion.model,
            taskType: "chat",
            status: "completed",
            usage: completion.usage,
            contentLength: (completion.content ?? "").length,
          });

          const saved = await saveLessonContent({
            cited_explanation: finalCited,
            summary: parsed.summary,
            ...(transcriptFromLecture ? { transcript: { segments } } : {}),
            model: completion.model ?? null,
            generated_at: new Date().toISOString(),
          });

          return { ok: true, cited: finalCited, summary: parsed.summary, cached: false, saved };
        };

        /* ── الأوضاع الثلاثة فوق التفريغ (P2): التفريغ هو المصدر الأساسي ── */
        if (isExplanationMode(mode)) {
          if (mode === "summary") {
            // التلخيصي: derivation نصي من الشرح الم citied — بدون AI (اقتصادي بالكامل).
            let baseCited = stored.cited;
            let baseSaved = true;
            if (!baseCited) {
              const base = await ensureCited(force);
              if (!base.ok) return base.response;
              baseCited = base.cited;
              baseSaved = base.saved;
            }
            const text = deriveSummaryFromCited(baseCited!);
            if (!text.trim()) {
              return NextResponse.json(
                { error: { message: "الشرح المرتبط بالتفريغ فاضي — أعد التوليد الأول.", code: "CITED_INVALID" } },
                { status: 502 }
              );
            }
            const cached =
              typeof stored.modes.summary === "string" && stored.modes.summary.trim() === text.trim();
            let saved = baseSaved;
            if (!cached) {
              saved = await saveLessonContent({
                explanation: { ...stored.rawExplanation, summary: text },
              });
            }
            return NextResponse.json({
              ok: true,
              linked: true,
              source: "transcript",
              mode,
              explanationMode: mode,
              modeLabel: EXPLANATION_MODE_LABELS.summary,
              content: text,
              cached,
              saved,
              version: null,
              previousVersions: [],
            });
          }

          // general / detailed — توليد AI محكم بالاقتباس فوق نفس التفريغ.
          const storedCitedMode = readCitedMode(stored.rawExplanation, mode);
          if (storedCitedMode && !force) {
            const versions = readCitedVersions(stored.rawExplanation, mode);
            return NextResponse.json({
              ok: true,
              linked: true,
              source: "transcript",
              mode,
              explanationMode: mode,
              modeLabel: EXPLANATION_MODE_LABELS[mode],
              cited: storedCitedMode,
              cached: true,
              saved: true,
              version: versions.length + 1,
              previousVersions: versions.map((v) => ({
                text: citedToText(v.cited),
                generatedAt: v.generatedAt,
                model: null,
              })),
            });
          }

          /* نفس قاعدة التقسيم: تفريغ طويل بدون وضع مخزَّن ⇒ chunks إجبارية
             (الوضع بيتولد جزء جزء عبر explain_cited_chunk بنفس mode). */
          const totalChunksMode = planCitedChunks(segments).length;
          if (totalChunksMode > 1 && !storedCitedMode) {
            return NextResponse.json(
              {
                error: {
                  message: "التفريغ طويل — الشرح بيتولّد جزء جزء بالترتيب.",
                  code: "CITED_CHUNKS_REQUIRED",
                  totalChunks: totalChunksMode,
                  mode,
                },
              },
              { status: 409 }
            );
          }

          let completion;
          try {
            completion = await aiRouter.completeChat("explain", {
              messages: buildCitedMessages({
                topic,
                subject: subjectName,
                description,
                segments,
                modeHint: CITED_MODE_HINTS[mode],
                languageHint: explanationLanguageInstruction(lang),
                teachingHint,
              }),
              temperature: 0.3,
              maxTokens: 4096,
              usage,
            });
          } catch (error) {
            if (!(error instanceof AiProviderError)) throw error;
            return providerError(error);
          }

          const parsed = parseCitedExplanation(completion.content ?? "", segments);
          if (!parsed.ok) {
            console.warn("lesson-content: cited overlay rejected:", parsed.reason);
            parsedReason = parsed.reason;
            return citedInvalid();
          }
          const overlayCited = parsed.cited;

          await recordAiOperation(supabase, {
            userId: user.id,
            provider: completion.provider,
            model: completion.model,
            taskType: "chat",
            status: "completed",
            usage: completion.usage,
            contentLength: (completion.content ?? "").length,
          });

          // الإصدار القديم بيتنفد للإصدارات — مش بيتمسح (نفس فلسفة الأوضاع المخزّنة).
          const previousVersions = readCitedVersions(stored.rawExplanation, mode);
          const versionsList = storedCitedMode
            ? [{ cited: storedCitedMode, generatedAt: row?.generated_at ?? new Date().toISOString() }, ...previousVersions].slice(
                0,
                MAX_EXPLANATION_VERSIONS
              )
            : previousVersions;
          const saved = await saveLessonContent({
            explanation: {
              ...stored.rawExplanation,
              [citedModeKey(mode)]: overlayCited,
              [citedVersionsKey(mode)]: versionsList,
            },
            model: completion.model ?? null,
            generated_at: new Date().toISOString(),
          });

          return NextResponse.json({
            ok: true,
            linked: true,
            source: "transcript",
            mode,
            explanationMode: mode,
            modeLabel: EXPLANATION_MODE_LABELS[mode],
            cited: overlayCited,
            cached: false,
            saved,
            version: versionsList.length + 1,
            previousVersions: versionsList.map((v) => ({
              text: citedToText(v.cited),
              generatedAt: v.generatedAt,
              model: null,
            })),
          });
        }

        /* ── المسار الأساسي: الشرح المبني على التفريغ (المصدر الأساسي للدرس المربوط) ── */
        const base = await ensureCited(force);
        if (!base.ok) return base.response;
        return NextResponse.json({
          ok: true,
          linked: true,
          source: "transcript",
          cached: base.cached,
          saved: base.saved,
          cited: base.cited,
          summary: base.summary,
        });
      }

      // الدرس مربوط بس التفريغ فاضي → نكمل بالمسار العادي (من غير citations).
    }

    /* ── المسار العادي: أوضاع markdown (كاش → توليد → حفظ) ── */
    const cachedMode = stored.modes[mode];
    if (!force && cachedMode) {
      return NextResponse.json({
        ok: true,
        linked: false,
        // الدرس مربوط بس التفريغ فاضي — الكلاينت يعرض رسالة واضحة.
        noTranscript: Boolean(linkedLectureId),
        content: cachedMode,
        cached: true,
        saved: true,
        mode,
        // الأوضاع الثلاثة: رقم الإصدار + الإصدارات السابقة (شفافية المصدر).
        ...(isExplanationMode(mode)
          ? {
              explanationMode: mode,
              modeLabel: EXPLANATION_MODE_LABELS[mode],
              version: storedVersionOf(stored.rawExplanation, mode),
              previousVersions: readExplanationVersions(stored.rawExplanation, mode),
            }
          : {}),
      });
    }

    let completion;
    try {
      completion = await aiRouter.completeChat("explain", {
        messages: [
          { role: "system", content: systemPromptFor(lang, teachingHint) },
          { role: "user", content: `${MODE_PROMPTS[mode](topic, subjectName, eduLineFrom(body.edu))}\n\n${explanationLanguageInstruction(lang)}` },
        ],
        temperature: 0.7,
        usage,
      });
    } catch (error) {
      if (!(error instanceof AiProviderError)) throw error;
      const isRate = error.status === 429;
      const isUnavailable = error.status === 503;
      alertProviderError(error, alertCtx);
      return NextResponse.json(
        {
          error: {
            message: isRate
              ? "الخدمة مشغولة دلوقتي. حاول تاني بعد شوية."
              : "حصل خطأ أثناء الاتصال بالمساعد. حاول تاني.",
            code: isRate ? "PROVIDER_RATE_LIMIT" : isUnavailable ? "PROVIDER_UNAVAILABLE" : "PROVIDER_ERROR",
          },
        },
        { status: isUnavailable ? 503 : isRate ? 429 : 502 }
      );
    }

    const answer = completion.content?.trim() ?? "";
    if (!answer) {
      alertOwnerOfError({
        route: "/api/lesson-content",
        code: "EMPTY_COMPLETION",
        httpStatus: 502,
        message: "الموديل رجع بدون محتوى.",
        provider: completion.provider,
        model: completion.model,
        ...alertCtx,
      });
      return NextResponse.json(
        { error: { message: "الموديل رجع بدون محتوى. حاول تاني.", code: "EMPTY_COMPLETION" } },
        { status: 502 }
      );
    }

    await recordAiOperation(supabase, {
      userId: user.id,
      provider: completion.provider,
      model: completion.model,
      taskType: "chat",
      status: "completed",
      usage: completion.usage,
      contentLength: answer.length,
    });

    // الحفظ best-effort — merge جوه الكائن القديم (مش استبدال).
    // الأوضاع الثلاثة: إعادة التوليد بتحفظ **إصدار جديد** — النص القديم بيتنفد
    // لقائمة الإصدارات (`<mode>__versions`) مش بيتمسح (مطلب P2).
    let explanationUpdate: Record<string, unknown>;
    let newVersion: number | null = null;
    if (isExplanationMode(mode)) {
      const versioned = withExplanationVersion(stored.rawExplanation ?? {}, mode, answer, {
        generatedAt: new Date().toISOString(),
        model: completion.model ?? null,
      });
      explanationUpdate = versioned.modes;
      newVersion = versioned.version;
    } else {
      explanationUpdate = { ...stored.modes, [mode]: answer };
    }
    let saved = false;
    try {
      const now = new Date().toISOString();
      const { error: upsertError } = await supabase.from("lesson_content").upsert(
        {
          user_id: user.id,
          day_id: dayId,
          explanation: explanationUpdate,
          status: "ready",
          model: completion.model ?? null,
          generated_at: now,
          updated_at: now,
        },
        { onConflict: "user_id,day_id" }
      );
      if (upsertError) {
        console.warn("lesson-content: حفظ فشل (migration ناقصة؟):", upsertError.message);
      } else {
        saved = true;
      }
    } catch (saveError) {
      console.warn("lesson-content: حفظ فشل:", saveError);
    }

    return NextResponse.json({
      ok: true,
      linked: false,
      noTranscript: Boolean(linkedLectureId),
      content: answer,
      cached: false,
      saved,
      mode,
      ...(isExplanationMode(mode)
        ? {
            explanationMode: mode,
            modeLabel: EXPLANATION_MODE_LABELS[mode],
            version: newVersion,
            previousVersions: readExplanationVersions(explanationUpdate, mode),
          }
        : {}),
    });
  } catch (error) {
    // 🛟 كل مرشحي الـ AI فشلوا (429/5xx على كل المزوّدين) ⇒ 429 برسالة واضحة
    //    بدل 500 غامضة — الكريدت بيرجع تلقائيًا من الـ guard، والطالب يعيد المحاولة.
    if (error instanceof AiRouteError) {
      console.error("lesson-content: كل مرشحي الـ AI فشلوا:", error.reasons);
      alertOwnerOfError({
        route: "/api/lesson-content",
        code: "PROVIDERS_BUSY",
        httpStatus: 429,
        message: `${error.message} — الأسباب: ${JSON.stringify(error.reasons).slice(0, 600)}`,
        ...alertCtx,
        severity: "warning",
      });
      return NextResponse.json(
        {
          error: {
            message: "خدمة الذكاء الاصطناعي مشغولة دلوقتي على كل المفاتيح — حاول تاني بعد دقيقة. ماتحسبش أي كريدت.",
            code: "PROVIDERS_BUSY",
          },
        },
        { status: 429 }
      );
    }
    console.error("lesson-content route error:", error);
    alertOwnerOfError({
      route: "/api/lesson-content",
      code: "INTERNAL_ERROR",
      httpStatus: 500,
      message: error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error),
      ...alertCtx,
      severity: "critical",
    });
    return NextResponse.json(
      { error: { message: "حصل خطأ غير متوقع أثناء توليد المحتوى.", code: "INTERNAL_ERROR" } },
      { status: 500 }
    );
  }
}
