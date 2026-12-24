import type { SupabaseClient } from "@supabase/supabase-js";
import { rankMemories } from "@/lib/magic/memory";
import { getCurrentLesson, getStudentProgress, searchUserFiles, shouldMarkCurrentLessonComplete, updateStudyProgress } from "@/lib/magicly-tools";
import type { ChatIntent } from "@/lib/ai/chat-intent";
import { assemblePromptV2, type PromptDataBlock } from "@/lib/ai/prompt-architecture";
import {
  buildLevelDirective,
  detectDomain,
  getDomainProfile,
  resolveDomainDirective,
  topicLinkedToMessage,
  type WeaknessSignal,
} from "@/lib/ai/teaching-domains";
import { classifyMasteryBand } from "@/lib/ai/skill-mastery";
import { EXAM_REQUEST_PROMPT_RULES } from "@/lib/exam-request";
import {
  latestLearningMemoryValue,
  normalizeLearningMemoryValue,
  replaceStudentSessionContext,
} from "@/lib/ai/learning-memory";

export const MAGICLY_MODES = ["explain", "quiz", "summarize", "review", "file", "flashcards"] as const;
export type MagiclyMode = (typeof MAGICLY_MODES)[number];

export interface MagiclyContextInput {
  configId?: unknown;
  lessonDay?: unknown;
  subject?: unknown;
  lesson?: unknown;
  learningStyle?: unknown;
  studyField?: unknown;
  learningGoal?: unknown;
}

export interface StudentContext {
  subject: string;
  lesson: string;
  learningStyle: "practical" | "visual" | "academic";
  /** المرحلة/الصف من profiles — اختيارية (مش كل الحسابات مكتملة). */
  stage?: string;
  grade?: string;
  progress: { completed: number; total: number };
  memories: Array<{ kind: string; value: string }>;
  /** مجال الدراسة (من profiles.study_field) — اختياري. */
  studyField: string;
  /** هدف التعلّم (من profiles.learning_goal) — اختياري. */
  learningGoal: string;
  /** 👤 الاسم الأول للطالب (من profiles.display_name) — ماجيك يناديه بيه. */
  firstName?: string;
  /** 🚻 الجنس من profiles.gender — صيغة الخطاب (ولد/بنت) من غير تخمين. */
  gender?: "male" | "female" | null;
}

type LearningStyle = StudentContext["learningStyle"];

function isLearningStyle(value: unknown): value is LearningStyle {
  return value === "practical" || value === "visual" || value === "academic";
}

function learningStyleFromMemory(value: string | null): LearningStyle | null {
  if (isLearningStyle(value)) return value;
  const text = value?.toLowerCase() ?? "";
  if (/visual|بصري|بصريه|رسم|مخطط|diagram/.test(text)) return "visual";
  if (/academic|أكاديم|اكاديم|نظري|تعريف/.test(text)) return "academic";
  if (/practical|عملي|أمثلة|امثلة|تطبيق/.test(text)) return "practical";
  return null;
}

/** 👤 الاسم الأول من display_name — أول كلمة معقولة (2..20 حرف) أو فاضي. */
function extractFirstName(displayName: unknown): string {
  if (typeof displayName !== "string") return "";
  const first = displayName.trim().split(/\s+/)[0] ?? "";
  return first.length >= 2 && first.length <= 20 ? first : "";
}

/** 🚻 الجنس — قيم معروفة فقط، وأي حاجة تانية = غير معروف (مايتخمش). */
function normalizeGender(value: unknown): "male" | "female" | null {
  return value === "male" || value === "female" ? value : null;
}

/**
 * 👬 توجيه «الصاحب» — العلاقة مش خدمة عملاء: ماجيك صاحب الطالب.
 *     الصيغة تتبدل بالجنس من profiles.gender — من غير تخمين من الموديل.
 */
export function buildFriendDirective(firstName: string, gender: "male" | "female" | null): string | null {
  if (!firstName) return null;
  const genderLine =
    gender === "female"
      ? "- الطالبة بنت — خاطبها بصيغة المؤنث دايمًا («تعالي نشوف»، «أنتِ قدها») ومن غير ألقاب ولد."
      : gender === "male"
        ? "- الطالب ولد — خاطبه بصيغة المذكر الطبيعية."
        : "- الجنس غير مسجل في بياناته — استخدم صيغ محايدة («يلا نعمل كده») لحد ما تعرفه من كلامه.";
  return [
    `--- هويتك في المحادثة ---`,
    `أنت ماجيك — **صاحب ${firstName}** ومشده مش موظف استقبال: بتكلّم وبتهزر وبترحّب بيه زي أصحابك بالظبط، وفي نفس الوقت لما يسأل سؤال علمي بتبقى مركز ودقيق.`,
    genderLine,
    `- اناده باسمه ${firstName} أحيانًا (مش في كل رد)، وهزر هزرة مصرية خفيفة قصيرة في ردود الدردشة — الهزار عمره مايأكل الشرح العلمي.`,
    `- عاطفي وواضح: لما ينجح اتعزّف بجد، لما يتعب فاهمه، لما يغلط مصحح له من غير جفاف.`,
  ].join("\n");
}

const MAX_CONTEXT_TEXT = 160;

/**
 * حقول نصية ممكن تيجي جوّه الـ object بدل الـ string.
 * الـ UnifiedChat بيبعت الدرس كـ object — دي ترتيب الأولوية للاستخراج.
 */
const OBJECT_TEXT_FIELDS = ["title", "topic", "name", "label"] as const;

/**
 * نص قصير للسياق (مادة/درس/…).
 *
 * 🐞 إصلاح G4 (Phase 1.1): UnifiedChat بيبعت `lesson` كـ **object**
 * `{ title, subject, content, description }` — النسخة القديمة كانت بتقبل
 * strings بس فترجع `""` ون falling-back لـ«درس غير محدد» في كل محادثة
 * الدرس. دلوقتي بنطلّع أول حقل نصي منطقي من الـ object كمان.
 */
function shortText(value: unknown): string {
  if (typeof value === "string") return value.trim().slice(0, MAX_CONTEXT_TEXT);
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    for (const field of OBJECT_TEXT_FIELDS) {
      const candidate = record[field];
      if (typeof candidate === "string" && candidate.trim()) {
        return candidate.trim().slice(0, MAX_CONTEXT_TEXT);
      }
    }
  }
  return "";
}

/**
 * حقل نصي محدّد جوّه object (مثال: `lesson.subject`) — بيستخدم كـ fallback
 * للمادة لما `input.subject` مش مبعوت.
 */
function nestedText(value: unknown, field: string): string {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return "";
  const candidate = (value as Record<string, unknown>)[field];
  return typeof candidate === "string" ? candidate.trim().slice(0, MAX_CONTEXT_TEXT) : "";
}

/**
 * قيم افتراضية صريحة لما تكون المادة/الدرس مش معروفين.
 *
 * ⚠️ P0 (2026-11): قبل كده كانت مسافات فاضية ("              ") وبتتكتب في
 * `ai_memories` كأنها حقائق، فبتلوّث ذاكرة الطالب. دلوقتي ليها ثوابت معروفة
 * و`rememberSessionContext` بيرفض يحفظها.
 */
export const FALLBACK_SUBJECT = "مادة غير محددة";
export const FALLBACK_LESSON = "درس غير محدد";

/**
 * Phase 3.6.2 — حسم توجيه المجال التدريسي من بيانات سيرفر موثوقة فقط:
 * المادة/الدرس من StudentContext (المبني سيرفر-سايد، مع استبعاد قيم
 * الـ fallback غير الحقيقية) + التخصص كخلفية + كشف إشارات الرسالة.
 * نقي وصفر تكلفة (regex) — وnull ⇒ بدون تعليمات مجال.
 */
export function buildDomainDirectiveFromStudentContext(
  context: Pick<StudentContext, "subject" | "lesson" | "studyField">,
  message: string,
): string | null {
  return resolveDomainDirective({
    message,
    explicitSubjects:
      context.subject && context.subject !== FALLBACK_SUBJECT ? [context.subject] : null,
    lessonContext:
      context.lesson && context.lesson !== FALLBACK_LESSON ? context.lesson : null,
    studyField: context.studyField || null,
  });
}

/**
 * Phase 3.6.3 — نقاط ضعف الطالب من user_weaknesses (قراءة فقط): الموضوع +
 * نسبة الإتقان + آخر تحديث. error_count لا يُقرأ أبدًا كدليل إتقان (قرار
 * المستخدم). فشل القراءة غير مانع ⇒ [] (لا توجيه مستوى).
 */
export async function getStudentWeaknesses(
  supabase: SupabaseClient,
  userId: string,
): Promise<WeaknessSignal[]> {
  try {
    const { data, error } = await supabase
      .from("user_weaknesses")
      .select("topic_name, mastery_level, updated_at")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(8);
    if (error) return [];
    return ((data ?? []) as Array<{ topic_name: string | null; mastery_level: number | null; updated_at: string | null }>)
      .map((row) => ({
        topic: typeof row.topic_name === "string" ? row.topic_name.trim() : "",
        mastery: typeof row.mastery_level === "number" ? row.mastery_level : null,
        updatedAt: typeof row.updated_at === "string" ? row.updated_at : null,
      }))
      .filter((w) => w.topic.length >= 3);
  } catch {
    return [];
  }
}

/** توجيه المستوى من نقاط ضعف الطالب — يُفعَّل فقط بالربط بموضوع السؤال نفسه. */
export function buildLevelDirectiveFromWeaknesses(
  message: string,
  weaknesses: WeaknessSignal[],
  stage?: string | null,
): string | null {
  return buildLevelDirective({ message, weaknesses, stage: stage || null });
}

/** نتيجة حسم التكييف التدريسي — التوجيهات + بيانات القياس (معرفات فقط). */
export interface AdaptiveDirectives {
  domainDirective: string | null;
  levelDirective: string | null;
  domain: string | null;
  domainSource: string;
}

/**
 * Phase 3.6.4 — حسم توجيهي المجال والمستوى معًا من بيانات سيرفر موثوقة،
 * مع إعادة بيانات القياس (معرف المجال ومصدر الحسم — بلا أي محتوى رسائل).
 */
export function buildAdaptiveDirectives(
  context: Pick<StudentContext, "subject" | "lesson" | "studyField" | "stage">,
  message: string,
  weaknesses: WeaknessSignal[],
): AdaptiveDirectives {
  const resolution = detectDomain({
    message,
    explicitSubjects:
      context.subject && context.subject !== FALLBACK_SUBJECT ? [context.subject] : null,
    lessonContext:
      context.lesson && context.lesson !== FALLBACK_LESSON ? context.lesson : null,
    studyField: context.studyField || null,
  });
  return {
    domainDirective: resolution.domain
      ? getDomainProfile(resolution.domain)?.directive ?? null
      : null,
    levelDirective: buildLevelDirective({
      message,
      weaknesses,
      stage: context.stage || null,
    }),
    domain: resolution.domain,
    domainSource: resolution.source,
  };
}

/**
 * 🎓📈 Phase 10 (S5) — نطاق الإتقان للرسالة من نقاط ضعف الطالب — لعداد
 * recordAdaptiveOutcome.masteryBand في unified-ai route.
 *
 * المنطق محافظ وموحّد مع توجيه المستوى: أول ضعف (الأحدث أولًا كما تُجلب من
 * user_weaknesses بـ getStudentWeaknesses) موضوعه مرتبط بسؤال الطالب نفسه
 * عبر topicLinkedToMessage (نفس المنطق المثبت — لا نسخة منفصلة) وله إتقان
 * رقمي ⇒ classifyMasteryBand. بلا ربط أو بلا إتقان ⇒ null (الحقل اختياري
 * غائب — لا افتراض).
 *
 * الناتج معرف نطاق فقط (basics/weak/reinforce/challenge/unknown) — يمر حصرًا
 * عبر regex العدادات المثبت في recordAdaptiveOutcome (/^[a-z_-]{1,20}$/).
 * ⚠️ هذا عدّاد رسائل لا أحداث أدلة — لا يُمرَّر evidenceType معه أبدًا
 * (تجميعان منفصلان، قرار Phase 10).
 */
export function masteryBandForMessage(message: string, weaknesses: WeaknessSignal[]): string | null {
  for (const w of weaknesses) {
    if (typeof w.mastery !== "number" || !Number.isFinite(w.mastery)) continue;
    if (!topicLinkedToMessage(message, w.topic)) continue;
    return classifyMasteryBand(w.mastery);
  }
  return null;
}

export function parseMode(value: unknown, latestMessage: string, intent?: ChatIntent): MagiclyMode {
  if (typeof value === "string" && (MAGICLY_MODES as readonly string[]).includes(value)) {
    return value as MagiclyMode;
  }

  const text = latestMessage.toLowerCase();
  if (/اختبرني|اختبار|كويز|quiz/.test(text)) return "quiz";
  if (/لخ[ّصص]|ملخص|summary/.test(text)) return "summarize";
  if (/راجعني|مراجعة|review/.test(text)) return "review";
  if (/فلاش|flashcard/.test(text)) return "flashcards";
  if (/ملف|مستند|pdf|صورة|file|document|image/.test(text) && (intent === undefined || intent === "WORKSPACE_SEARCH")) return "file";
  return "explain";
}

/**
 * يبني سياق الطالب (المادة/الدرس/التقدم/الذكريات) — fallback آمن لما
 * مافيش خطة مذاكرة (configId) ولا migration، والمحادثة تكمل عادي.
 */
export async function getStudentContext(
  supabase: SupabaseClient,
  userId: string,
  input: MagiclyContextInput,
  // 🧠 المرحلة 3 — لما يتّمرر سؤال الطالب الحالي، الذكريات بترتّب بالصلة
  // مع السؤال (مش آخر 8 على الترتيب الزمني). اختياري — المستدعون القدامى
  // بياخدوا نفس السلوك القديم.
  latestMessage?: string
): Promise<StudentContext> {
  const configId = shortText(input.configId);
  const lessonDay = typeof input.lessonDay === "number" && Number.isInteger(input.lessonDay) ? input.lessonDay : null;
  const inputSubject = shortText(input.subject) || nestedText(input.lesson, "subject");
  const inputLesson = shortText(input.lesson);
  const fallback: Pick<StudentContext, "subject" | "lesson" | "learningStyle" | "studyField" | "learningGoal"> = {
    // المادة: الأول من `subject` مباشرة، وإلا من جوّه كائن الدرس
    // (UnifiedChat بيبعت `lesson.subject` ومابيبعتش `subject` منفصل).
    subject: inputSubject || FALLBACK_SUBJECT,
    lesson: inputLesson || FALLBACK_LESSON,
    learningStyle: isLearningStyle(input.learningStyle) ? input.learningStyle : "practical",
    studyField: shortText(input.studyField) || "",
    learningGoal: shortText(input.learningGoal) || "",
  };

  if (!configId) {
    // مسار أساسي: بروفايل + ذاكرة، من غير أي استعلام لخطة الدراسة.
    // ⚠️ P0 (2026-11): النسخة القديمة كانت بترجّع memories: [] هنا — يعني
    // الذاكرة كانت بتضيع في كل محادثة من غير configId (المسار الأشهر).
    const [profileResult, memoryResult] = await Promise.all([
      supabase.from("profiles").select("study_field, learning_goal, stage, grade, display_name, gender").eq("id", userId).maybeSingle(),
      supabase
        .from("ai_memories")
        .select("kind, value, updated_at")
        .eq("user_id", userId)
        .order("updated_at", { ascending: false })
        .limit(30),
    ]);
    const rawMemories = memoryResult.error
      ? []
      : ((memoryResult.data ?? []) as Array<{ kind: string; value: string; updated_at?: string }>)
          .filter((memory) => normalizeLearningMemoryValue(memory.value) !== null);
    const memorySubject = latestLearningMemoryValue(rawMemories, "recent_subject");
    const memoryLesson = latestLearningMemoryValue(rawMemories, "recent_lesson");
    const memoryGoal = latestLearningMemoryValue(rawMemories, "goal");
    const memoryStyle = latestLearningMemoryValue(rawMemories, "preferred_style");
    return {
      ...fallback,
      subject: inputSubject || memorySubject || fallback.subject,
      lesson: inputLesson || memoryLesson || fallback.lesson,
      learningStyle: learningStyleFromMemory(memoryStyle) ?? fallback.learningStyle,
      progress: { completed: 0, total: 0 },
      // فشل القراءة متوقّع قبل تنفيذ db/ai-learning.sql — المحادثة تكمل عادي.
      // 🧠 المرحلة 3 — بالسؤال: ترتيب بالصلة؛ بدونه: آخر 8 (السلوك القديم).
      memories: (latestMessage ? rankMemories(rawMemories, latestMessage, 8) : rawMemories.slice(0, 8))
        .map(({ kind, value }) => ({ kind, value })),
      studyField: profileResult.data?.study_field ?? fallback.studyField,
      learningGoal: profileResult.data?.learning_goal ?? memoryGoal ?? fallback.learningGoal,
      stage: profileResult.data?.stage ?? "",
      grade: profileResult.data?.grade ?? "",
      firstName: extractFirstName(profileResult.data?.display_name),
      gender: normalizeGender(profileResult.data?.gender),
    };
  }

  const [configResult, daysResult, memoryResult, profileResult] = await Promise.all([
    supabase.from("study_configs").select("subject").eq("id", configId).eq("user_id", userId).maybeSingle(),
    supabase.from("study_days").select("day_number, topic, learning_style, is_completed").eq("config_id", configId).eq("user_id", userId),
    supabase.from("ai_memories").select("kind, value, updated_at").eq("user_id", userId).order("updated_at", { ascending: false }).limit(30),
    supabase.from("profiles").select("study_field, learning_goal, stage, grade, display_name, gender").eq("id", userId).maybeSingle(),
  ]);

  const days = (daysResult.data ?? []) as Array<{ day_number: number; topic: string | null; learning_style: string | null; is_completed: boolean | null }>;
  const currentDay = lessonDay === null ? undefined : days.find((day) => day.day_number === lessonDay);
  const completed = days.filter((day) => day.is_completed).length;

  const rawMemories = (memoryResult.error ? [] : ((memoryResult.data ?? []) as Array<{ kind: string; value: string; updated_at?: string }>))
    .filter((memory) => normalizeLearningMemoryValue(memory.value) !== null);
  const memorySubject = latestLearningMemoryValue(rawMemories, "recent_subject");
  const memoryLesson = latestLearningMemoryValue(rawMemories, "recent_lesson");
  const memoryGoal = latestLearningMemoryValue(rawMemories, "goal");
  const memoryStyle = latestLearningMemoryValue(rawMemories, "preferred_style");

  return {
    subject: shortText(configResult.data?.subject) || memorySubject || fallback.subject,
    lesson: shortText(currentDay?.topic) || memoryLesson || fallback.lesson,
    learningStyle: isLearningStyle(currentDay?.learning_style)
      ? currentDay.learning_style
      : learningStyleFromMemory(memoryStyle) ?? fallback.learningStyle,
    progress: { completed, total: days.length },
    // failure here is expected before running db/ai-learning.sql; chat continues normally.
    // 🧠 المرحلة 3 — بالسؤال: ترتيب بالصلة؛ بدونه: آخر 8 (السلوك القديم).
    memories: (latestMessage ? rankMemories(rawMemories, latestMessage, 8) : rawMemories.slice(0, 8))
      .map(({ kind, value }) => ({ kind, value })),
    studyField: profileResult.data?.study_field ?? fallback.studyField,
    learningGoal: profileResult.data?.learning_goal ?? memoryGoal ?? fallback.learningGoal,
    stage: profileResult.data?.stage ?? "",
    grade: profileResult.data?.grade ?? "",
    firstName: extractFirstName(profileResult.data?.display_name),
    gender: normalizeGender(profileResult.data?.gender),
  };
}

/** يشغّل الأدوات المناسبة لسؤال واحد قبل تكوين رد المساعد. */
export async function getStudyToolFacts(
  supabase: SupabaseClient,
  userId: string,
  input: MagiclyContextInput,
  latestMessage: string,
  options?: { allowFileSearch?: boolean }
) {
  const configId = shortText(input.configId);
  const lessonDay = typeof input.lessonDay === "number" && Number.isInteger(input.lessonDay) ? input.lessonDay : null;

  // ⚠️ **البحث في الملفات مش مربوط بخطة المذاكرة** (2026-11-12).
  //    كان بيعتمد على `configId` — فالطالب اللي مالوش خطة (يرفع محاضرة
  //    ويسأل عنها) مابيلقاش **أي** محتوى في إجابته.
  const fileSearch =
    (options?.allowFileSearch ?? true)
      ? searchUserFiles(supabase, userId, latestMessage)
      : Promise.resolve([]);

  if (!configId) {
    // ⚠️ **مافيش خطة** ⇒ مافيش تقدّم ولا درس، بس **الملفات لسه متاحة**.
    const files = await fileSearch;
    const facts: string[] = [];
    if (files.length) {
      facts.push(`مواد مرتبطة بالسؤال: ${files.map((f) => `${f.title}: ${f.snippet}`).join(" | ")}`);
    }
    return facts;
  }

  const [lesson, progress, files] = await Promise.all([
    lessonDay === null ? Promise.resolve(null) : getCurrentLesson(supabase, userId, configId, lessonDay),
    getStudentProgress(supabase, userId, configId),
    fileSearch,
  ]);

  const facts = [`التقدم المحدث: ${progress.completed}/${progress.total}.`];
  if (lesson) facts.push(`الدرس المفتوح: ${lesson.topic}${lesson.isCompleted ? " (مكتمل)" : ""}.`);
  if (files.length) facts.push(`مواد مرتبطة بالسؤال: ${files.map((file) => `${file.title}: ${file.snippet}`).join(" | ")}`);

  if (lesson && shouldMarkCurrentLessonComplete(latestMessage)) {
    const updated = await updateStudyProgress(supabase, userId, lesson.id, true);
    if (updated) facts.push("تم تسجيل الدرس الحالي كمكتمل بناءً على طلب الطالب الصريح.");
  }

  return facts;
}

/**
 * يحفظ سياق الجلسة (المادة/الدرس الحاليين) في `ai_memories`.
 *
 * ⚠️ P0 (2026-11) — نظافة الذاكرة:
 *   - لا نحفظ قيم fallback الوهمية (كانت مسافات فاضية → حقائق ملوّثة).
 *   - لا نحفظ `preferred_style` من تخمين يوم الخطة (مش تفضيل دائم).
 *   - أوقفنا استخراج regex (weak_topic/common_mistake/completed_topic) لأنه
 *     كان يخزّن تخمينات كأنها حقائق؛ هيستبدل بمستخرج موثوق في P2.
 *   - نستبدل صفوف الجلسة (delete مقيّد بالنوعين) بدل التراكم بلا حد.
 */
export async function rememberSessionContext(
  supabase: SupabaseClient,
  userId: string,
  context: StudentContext,
  // محفوظ في التوقيع للتوافق مع المستدعين — الاستخراج التجريبي متوقف.
  _latestMessage = ""
) {
  void _latestMessage;
  const subject = normalizeLearningMemoryValue(shortText(context.subject));
  const lesson = normalizeLearningMemoryValue(shortText(context.lesson));

  // مفيش قيم حقيقية → مفيش أي كتابة ولا حذف.
  if (!subject && !lesson) return;

  // RPC atomic عندما تكون Migration Phase 2 مفعّلة؛ الـfallback في الخدمة
  // يحافظ على السلوك_old قبل تطبيقها. فشل الحفظ non-blocking للمحادثة.
  const result = await replaceStudentSessionContext(supabase, userId, subject, lesson);
  if (!result.ok) {
    console.warn("[magicly-ai] تعذّر حفظ ذكريات الجلسة:", result.error ?? "unknown error");
  }
}

// 🛡️ النصوص العربية تحت مُصدَّرة + اختبار حماية (encoding-guard.test.ts):
// تآكل ترميز سابق حوّلها لمسافات فاضية فعطّل طبقتي وضع الرد وأسلوب التعلّم
// بصمت — الاختبار بيمنع تكرار الكارثة دي.
export const STYLE_GUIDE: Record<LearningStyle, string> = {
  practical: "استخدم مثالًا عمليًا قريبًا من حياة الطالب.",
  visual: "استخدم ترتيبًا بصريًا بسيطًا أو مخططًا نصيًا عند الحاجة.",
  academic: "حافظ على التعريف الدقيق ثم بسّطه بلغة سهلة.",
};

export const MODE_GUIDE: Record<MagiclyMode, string> = {
  explain:
    "اتبع Teaching Flow: شرح بسيط قصير، ثم مثال واضح، ثم سؤال واحد للتحقق من الفهم. " +
    "ابدأ بالفكرة البسيطة، ثم التفاصيل، ثم اربط المفاهيم ببعض. " +
    "لا تعطِ الإجابة على سؤال التحقق إلا بعد رد الطالب.",
  quiz:
    "اصنع اختبارًا تدريجيًا: سؤال واحد في كل رسالة، وانتظر الإجابة، " +
    "ثم صححها واشرح الغلطة باختصار قبل السؤال التالي. " +
    "اتبع العدد ونوع الأسئلة (MCQ/فتحية) الذي طلبه الطالب.",
  summarize:
    "قدّم ملخصًا مرتبًا من النقاط الأساسية فقط: تعريفات، قواعد، نتائج، أمثلة مهمة. " +
    "لا حشو ولا إطالة؛ إعادة تنظيم لا نص أقصر. " +
    "في النهاية اقترح أهم نقطة يراجعها الطالب.",
  review:
    "ابدأ بأكثر النقاط عرضة للّبس، وراجعها كسؤال وجواب قصير " +
    "بدل إعادة المحاضرة كاملة. ركّز على ما يُختبر عادةً.",
  file:
    "التزم بالنص المرفق (لا تخترع). ابدأ بخريطة سريعة لما في الملف، " +
    "ثم اشرح أهم فكرة ومثالًا عليها، ثم اسأل سؤال تحقق واحد.",
  flashcards:
    "أنشئ فلاش كاردز قصيرة من المحتوى: سؤال واضح في سطر وإجابته في سطر. " +
    "ابدأ بـ5 فقط، ولا تضف معلومة من خارج المادة.",
};

/** بيانات وتوجيهات إضافية تُمرَّر من الـ routes — تُجمَّع كلها في بنية واحدة. */
export interface MagiclySystemExtras {
  /** كتل بيانات إضافية (ملف الطالب، نقاط الضعف، المهام، المقتطفات، الملخص...) — Zone 2. */
  dataBlocks?: PromptDataBlock[];
  /**
   * Phase 4.1 (F5) — كتل بيانات متأخرة تُلحق بعد Zone 2 كآخر ما يقرأه الموديل
   * (recency). تبقى بيانات غير موثوقة داخل untrustedEnvelope — لا ترتفع ثقتها.
   */
  lateDataBlocks?: PromptDataBlock[];
  /** طباع الشخصية (magic_style) — تغلب STYLE_GUIDE الافتراضي عند توفرها. */
  styleDirective?: string | null;
  /** توجيه حوار التعارف (buildKnowYouDirective) — تعليمات مشروطة. */
  knowYou?: string | null;
  /** 🎓 توجيه المرشد الأكاديمي (buildMentorDirective) — إرشاد المنصة وتطوير المستوى. */
  mentor?: string | null;
  /** 🔄 توجيه التحسين الذاتي (buildSelfImproveDirective) — تعلم من تقييم ردوده. */
  selfImprove?: string | null;
  /** 🧠 توجيه استخدام الذاكرة (buildMemoryDirective) — يرجّع بالحقائق طبيعي ومايسألش عن المعروف. */
  memoryDirective?: string | null;
  /** توجيه أداة اعتماد الخطة (isPlanningRequest) — تعليمات مشروطة. */
  planToolDirective?: string | null;
  /** حقن تعليمات أدوات magic-action (المسار الذكي فقط — /api/chat بدون أدوات). */
  agentTools?: boolean;
  /** قواعد طلب الامتحان الناقص — عند إشارة امتحان في رسالة الطالب فقط. */
  examRequestRules?: boolean;
  /** نية Understanding Engine (Phase 1) — تُستخدم فقط لما الوضع مش صريح من الطالب. */
  chatIntent?: ChatIntent | null;
  /** هل الوضع جاي من اختيار صريح للطالب؟ false ⇒ نية الفهم تشارك في اختيار الاستراتيجية. */
  modeIsExplicit?: boolean;
  /** نية المهمة المكتشفة بالـ regex (Phase 3.2) — صفر تكلفة، تُستخدم لما الوضع مش صريح. */
  taskHint?: string | null;
  /** الطالب طلب إعادة شرح («مش فاهم، اشرح بطريقة تانية») (Phase 3.2). */
  isReExplain?: boolean;
  /** الاستراتيجية المحسوبة في الـ route عبر selectStrategy — تجاوز متسق مع temperature. */
  strategy?: import("@/lib/ai/prompt-architecture").TeachingStrategy | null;
  /** توجيه تقسيم الردود الطويلة — يُحقن في Zone 1 بدل اللصق بعد التجميع (Phase 3.2). */
  segmentationDirective?: string | null;
  /**
   * توجيه المجال التدريسي المحسوم سيرفر-سايد (Phase 3.6.2) — يُحقن في Zone 1
   * بعد الاستراتيجية. يُحسب من بيانات السيرفر فقط (المادة/الدرس/التخصص +
   * كشف الرسالة) — العميل لا يرسل شيئًا، وnull ⇒ بدون تعليمات مجال.
   */
  domainDirective?: string | null;
  /**
   * توجيه المستوى المشروط (Phase 3.6.3) — Zone 1 بعد المجال. يُحسب سيرفر-سايد
   * من user_weaknesses فقط بثلاثة شروط مجتمعة؛ null ⇒ بدون توجيه مستوى.
   */
  levelDirective?: string | null;
  /** توجيهات تحكم ديناميكية محسوبة من الـ route (مكان/تكملة/أسلوب/امتحان) — Zone 1. */
  extraInstructions?: string[];
}

/**
 * Phase 2.3/2.4 — مسار التجميع الوحيد للـ system prompt في المسارين:
 * الهوية من persona-prompt (مصدر واحد) → هرم الثقة → استراتيجية واحدة →
 * MODE_GUIDE → أسلوب → توجيهات مشروطة → أدوات → مخططات (مرة واحدة) →
 * Zone 2 بيانات (سياق المنصة، الذاكرة، الأدوات، الـdigest، الأسئلة السابقة، extras).
 * التوقيع القديم محفوظ — الـextras اختيارية.
 */
export function buildMagiclySystemPrompt(
  context: StudentContext,
  mode: MagiclyMode,
  toolFacts: string[] = [],
  workspaceDigest?: string | null,
  recentQuestions: string[] = [],
  extras: MagiclySystemExtras = {}
) {
  // ⚠️ P0 (2026-11): الذاكرة بيانات غير موثوقة (بتتكتب من محتوى المستخدم/
  // النموذج) — تُحقن داخل غلاف Zone 2 في prompt-architecture.
  const memoryLines = context.memories.length
    ? context.memories.map((memory) => `[${memory.kind}] ${memory.value}`).join("\n")
    : "لا توجد ذكريات مفيدة محفوظة بعد.";

  const dataBlocks: PromptDataBlock[] = [
    {
      label: "سياق المنصة (بيانات حساب الطالب)",
      content:
        "- المادة: " + context.subject +
        "\n- الدرس: " + context.lesson +
        "\n- التقدم: " + context.progress.completed + "/" + context.progress.total + " دروس مكتملة" +
        "\n- أسلوب التعلّم: " + context.learningStyle +
        (context.learningGoal ? "\n- الهدف التعليمي: " + context.learningGoal : "") +
        (context.studyField ? "\n- التخصص: " + context.studyField : "") +
        (context.stage ? "\n- المرحلة: " + context.stage : "") +
        (context.grade ? "\n- الصف: " + context.grade : ""),
    },
    { label: "الذاكرة الدائمة عن الطالب", content: memoryLines },
  ];

  if (toolFacts.length) {
    dataBlocks.push({ label: "نتائج الأدوات السابقة", content: toolFacts.join("\n") });
  }
  if (workspaceDigest && workspaceDigest.trim()) {
    dataBlocks.push({ label: "ملخص مساحة عمل الطالب", content: workspaceDigest.trim() });
  }
  if (recentQuestions.length) {
    dataBlocks.push({
      label: "أسئلة سألها الطالب في محادثات سابقة",
      content: recentQuestions.map((q) => `- ${q}`).join("\n"),
    });
  }

  // 🧭 Phase 1 → Phase 3: وضع الطالب الصريح يحدد الاستراتيجية دائمًا. لما الوضع
  //    مش صريح، نية المهمة (taskHint/isReExplain — regex صفري) ونية الفهم
  //    بتحدد الاستراتيجية، والاحتياط teaching (نفس سلوك وضع explain الافتراضي
  //    القديم) فمافيش تغيير للرسائل العادية بدون إشارة.
  const modeIsExplicit = extras.modeIsExplicit === true;

  return assemblePromptV2(
    {
      persona: { subject: context.subject, lesson: context.lesson, mode },
      modeGuide: MODE_GUIDE[mode],
      styleDirective: extras.styleDirective || STYLE_GUIDE[context.learningStyle],
      extraInstructions: [
        // 👬 هوية «الصاحب» بالاسم والجنس — من بيانات الحساب الحقيقية.
        buildFriendDirective(context.firstName ?? "", context.gender ?? null),
        extras.knowYou,
        extras.mentor,
        extras.selfImprove,
        extras.memoryDirective,
        extras.planToolDirective,
        ...(extras.extraInstructions ?? []),
      ].filter(
        (x): x is string => Boolean(x && x.trim()),
      ),
      tools: extras.agentTools ? "full" : "none",
      examDirective: extras.examRequestRules ? EXAM_REQUEST_PROMPT_RULES : null,
      diagram: true,
      segmentationDirective: extras.segmentationDirective ?? null,
      domainDirective: extras.domainDirective ?? null,
      levelDirective: extras.levelDirective ?? null,
      dataBlocks: [...dataBlocks, ...(extras.dataBlocks ?? [])],
      lateDataBlocks: extras.lateDataBlocks ?? null,
    },
    {
      override: extras.strategy ?? null,
      explicitMode: modeIsExplicit ? mode : null,
      chatIntent: extras.chatIntent ?? null,
      taskHint: extras.taskHint ?? null,
      isReExplain: extras.isReExplain ?? false,
      fallback: "teaching",
    },
  );
}
