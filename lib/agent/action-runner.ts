// lib/agent/action-runner.ts
//
// منفّذ أدوات Magic Agent — بياخد الـ actions المتحقق منها وينفّذها فعليًا
// بالخدمات الموجودة في المشروع:
//   web_search → lib/ai/web-search (Tavily)
//   diagram    → lib/ai/diagram-generator (Mermaid عبر الموديل)
//   image      → lib/ai/image-generator (OpenRouter/Pollinations)
//   file       → Markdown مباشرة أو lib/ai/file-generator (PDF/DOCX/PPTX)
//   quiz       → validation بس (الأسئلة جاية من الموديل — العرض تفاعلي في الواجهة)
//
// ⚠️ Server-only — مستورد في app/api/unified-ai/route.ts فقط.

import { generateDiagram } from "@/lib/ai/diagram-generator";
import { generateEducationalImage } from "@/lib/ai/image-generator";
import { generateFile } from "@/lib/ai/file-generator";
import { webSearch } from "@/lib/ai/web-search";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { CREDIT_COSTS } from "@/lib/ai/credit-pricing";
import { OPENROUTER_IMAGE_MODELS } from "@/lib/ai/openrouter-image";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  MAGIC_ACTION_LIMITS,
  type AddTaskAction,
  type AgentArtifact,
  type CompleteTaskAction,
  type DiagramAction,
  type FileAction,
  type ImageAction,
  type LabOpenedArtifact,
  type LabOpenAction,
  type ListTasksAction,
  type MagicAction,
  type CreatePathAction,
  type ExamPrepAction,
  type QuizAction,
  type SaveMemoryAction,
  type WebSearchAction,
} from "./actions";

export type { AgentArtifact } from "./actions";

/* -------------------------------------------------------------------------- */
/* منفذ المهام الشخصية — بيتنفّذ ضد planner_goals من السيرفر (route.ts)          */
/* -------------------------------------------------------------------------- */

export interface AgentTasksPort {
  addTask(input: { title: string; dueDate?: string; priority?: number }): Promise<{ ok: boolean; id?: string; error?: string }>;
  listTasks(): Promise<{ id: string; title: string; dueDate: string | null; priority: number }[]>;
  /** إنهاء مهمة بالمعرّف أو بأول تطابق عنوان بين المهام المفتوحة + منح مكافأة goal_done. */
  completeTask(input: { taskId?: string; title?: string }): Promise<{
    ok: boolean;
    title?: string;
    coins?: number;
    balance?: number;
    capped?: boolean;
    error?: string;
  }>;
}

/* -------------------------------------------------------------------------- */
/* التنفيذ                                                                     */
/* -------------------------------------------------------------------------- */

export interface AgentActionRunnerContext {
  subject?: string | null;
  stage?: string | null;
  /** نداء موديل واحد لمولّد المخططات (Mermaid). */
  aiComplete: (messages: Array<{ role: string; content: string }>) => Promise<string>;
  /** منفذ المهام الشخصية — موجود للطالب المسجّل بس، وبدونه أدوات المهام ترجّع خطأ لطيف. */
  tasks?: AgentTasksPort;
  /** 🧠 منفذ الذاكرة الدائمة — حفظ الحقائق عن الطالب (موجود للمسجّل بس). */
  memory?: {
    save(kind: string, value: string): Promise<void>;
  };
  /** 🛤️ منفذ المسارات — تسجيل خطوات المسار كمهام في مخطط الطالب (موجود للمسجّل بس). */
  paths?: {
    create(input: { pathTitle: string; steps: Array<{ title: string; kind: string }> }): Promise<{ ok: boolean; error?: string }>;
  };
  /**
   * Phase 7 (V6) — منفذ الكريدت لتوليد الصور داخل الشات (اختياري):
   * موجود ⇒ أداة image تمر ببوابة guardAiAccessAndReserve قبل التوليد
   * (نمط /api/ai/image-gen — الخصم عبر الأنماط الموجودة فقط، محليًا).
   * غائب (زائر بلا جلسة) ⇒ **ممنوع** الوصول لمزود الصور المدفوع (P0-2) —
   * artifact خطأ لطيف بدل التوليد.
   */
  credits?: {
    supabase: SupabaseClient;
    userId: string | null;
    /** زائر بحساب anonymous ⇒ Guest Limit Guard (5/24h) داخل البوابة. */
    isAnonymous?: boolean;
  };
  /**
   * 🧪 منفذ مختبر الكود (Phase 8) — فتح تمرين. يُموَّر من app/api/lab/*
   * عبر ExecutionProvider (mock للتطوير أو piston خارجي بقرار Phase 4).
   * غيابه = خطأ لطيف EXECUTION_NOT_CONFIGURED (نمط TAVILY_NOT_CONFIGURED).
   */
  lab?: {
    open(input: { exerciseId?: string; topic?: string; language?: string }): Promise<LabOpenedArtifact>;
  };
  /**
   * ⚡ زنقة الفاينل — منفذ رحلة الاستعداد (Onboarding هجين):
   * الإنشاء عبر createAgentPrepProposal (نفس عقد /api/exam-prep — صفر كريدت).
   * غائب (زائر بلا جلسة) ⇒ خطأ لطيف — لا كتابة في قاعدة البيانات.
   */
  examPrep?: {
    create(input: { subject: string; examDate: string; targetGrade?: string; topics?: string }): Promise<{ ok: true; daysCount: number } | { ok: false; error: string }>;
  };
  /**
   * 🧭 زنقة الفاينل — منفذ القراءة (Phase 5): وضع الخطط النشطة لكل مادة.
   * غائب (زائر بلا جلسة) ⇒ خطأ لطيف — لا قراءة ولا بيانات مختلقة.
   */
  survival?: {
    status(): Promise<Array<{
      subject: string;
      examDate: string;
      daysLeft: number;
      progressPct: number;
      overdueDays: number;
      nextTask: string | null;
    }>>;
    /**
     * 🎮 حالة لعبة الرحلة لكل خطة نشطة — نفس مصدر خريطة الكور
     * (lib/journey-game-server). اختيارية: غيابها = خطأ لطيف.
     */
    journey?(): Promise<import("./actions").JourneyStatusArtifact["journeys"]>;
  };
}

async function runWebSearch(action: WebSearchAction, ctx?: AgentActionRunnerContext): Promise<AgentArtifact> {
  // 🧾 Shadow metering (Phase A): كل نداء Tavily فعلي = حدث مستقل، فالمفتاح
  //   UUID لكل نداء (dedup يحمي من إعادة الإدراج لنفس النداء فقط).
  const metering = ctx?.credits
    ? {
        userId: ctx.credits.userId,
        operationId: null,
        idempotencyKey: `web-search:${ctx.credits.userId ?? "guest"}:${crypto.randomUUID()}`,
      }
    : undefined;
  const outcome = await webSearch(action.query, { deep: true }, metering);
  if (!outcome.ok) {
    return {
      kind: "web_results",
      title: `بحث: ${action.query}`,
      query: action.query,
      results: [],
    };
  }
  return {
    kind: "web_results",
    title: `بحث: ${action.query}`,
    query: action.query,
    answer: outcome.answer,
    results: outcome.results,
  };
}

async function runDiagram(action: DiagramAction, ctx: AgentActionRunnerContext): Promise<AgentArtifact> {
  try {
    const result = await generateDiagram(
      {
        topic: action.topic,
        type: action.type,
        detail: action.detail,
        subject: ctx.subject ?? undefined,
        stage: ctx.stage ?? undefined,
      },
      ctx.aiComplete,
    );
    return {
      kind: "diagram",
      title: result.title || action.topic,
      mermaidCode: result.mermaidCode,
      diagramType: result.type,
    };
  } catch (e) {
    return { kind: "diagram", title: action.topic, mermaidCode: "", diagramType: action.type, error: (e as Error).message };
  }
}

/**
 * Phase 7 (V6) — توليد صورة داخل الشات خلف بوابة كريدت.
 * - يوجد ctx.credits ⇒ guardAiAccessAndReserve (نمط /api/ai/image-gen) بسعر
 *   CREDIT_COSTS["image-gen-chat"] قبل أي توليد، وrefund عند فشل التوليد.
 *   الزائر بحساب anonymous ⇒ isAnonymous تُمرَّر للبوابة (Guest 5/24h + حجز).
 * - لا يوجد ctx.credits (زائر بلا جلسة) ⇒ P0-2: **لا توليد إطلاقًا** —
 *   مزود الصور المدفوع لا يُستدعى بلا بوابة حقيقية.
 */
async function runImage(action: ImageAction, ctx?: AgentActionRunnerContext): Promise<AgentArtifact> {
  const title = action.prompt.slice(0, 80);
  const credits = ctx?.credits;

  if (!credits) {
    // P0-2 — زائر بلا جلسة: بلا بوابة كريدت ⇒ لا وصول لمزود مدفوع.
    return {
      kind: "image",
      title,
      url: "",
      error: "توليد الصور متاح بعد تسجيل الدخول. سجّل حسابًا مجانيًا لتجربته.",
    };
  }

  let guard: Awaited<ReturnType<typeof guardAiAccessAndReserve>>;
  try {
    guard = await guardAiAccessAndReserve(
      credits.supabase,
      credits.userId,
      OPENROUTER_IMAGE_MODELS["flux-2-pro"],
      { cost: CREDIT_COSTS["image-gen-chat"], isAnonymous: Boolean(credits.isAnonymous), agentId: "image_generator" },
    );
  } catch (e) {
    return { kind: "image", title, url: "", error: `فشل بوابة الكريدت: ${(e as Error).message}` };
  }
  if (!guard.ok) {
    // رسالة الـ guard جاهزة للاستجابة HTTP — نستخرج نصها لعرضه داخل artifact.
    const body = (await guard.response
      .json()
      .catch(() => null)) as { error?: { message?: string } } | null;
    const reason =
      body?.error?.message ??
      (guard.response.status === 402
        ? "وصلت لحد الكريدت المطلوب لتوليد الصورة."
        : "تعذر توليد الصورة — رجّع المحاولة بعد شوية.");
    return { kind: "image", title, url: "", error: reason };
  }
  try {
    const result = await generateEducationalImage({ prompt: action.prompt });
    return { kind: "image", title, url: result.url };
  } catch (e) {
    // التوليد فشل بعد الحجز ⇒ استرجاع الكريدت (نفس نمط المسار المستقل).
    await refundAiCreditIfNeeded(credits.supabase, credits.userId, guard.refId);
    return { kind: "image", title, url: "", error: (e as Error).message };
  }
}

function sectionsToMarkdown(title: string, sections: FileAction["sections"]): string {
  const lines: string[] = [`# ${title}`, ""];
  for (const s of sections) {
    if (s.heading) lines.push(`## ${s.heading}`, "");
    if (s.body) lines.push(s.body, "");
  }
  return lines.join("\n").trim();
}

async function runFile(action: FileAction): Promise<AgentArtifact> {
  const base = { kind: "file" as const, title: action.title, format: action.format, sections: action.sections };
  try {
    if (action.format === "md") {
      const content = sectionsToMarkdown(action.title, action.sections);
      return { ...base, content, filename: `${action.title}.md` };
    }
    const result = await generateFile({
      type: action.format,
      content: "report",
      title: action.title,
      data: { sections: action.sections, theme: action.theme },
    });
    if (result.size > MAGIC_ACTION_LIMITS.maxFileBytes) {
      return { ...base, error: "الملف اكبر من الحد المسموح — جرب تقسمه لأجزاء أصغر." };
    }
    return {
      ...base,
      dataUrl: `data:${result.mimeType};base64,${result.buffer.toString("base64")}`,
      filename: result.filename,
      size: result.size,
    };
  } catch (e) {
    return { ...base, error: (e as Error).message || "فشل توليد الملف." };
  }
}

function runQuiz(action: QuizAction): AgentArtifact {
  return {
    kind: "quiz",
    title: action.title,
    subject: action.subject,
    questions: action.questions,
  };
}

async function runAddTask(action: AddTaskAction, ctx: AgentActionRunnerContext): Promise<AgentArtifact> {
  const base = { kind: "task_saved" as const, title: action.title, dueDate: action.dueDate, priority: action.priority };
  if (!ctx.tasks) {
    return { ...base, error: "المهام الشخصية متاحة للطالب المسجّل بس." };
  }
  try {
    const result = await ctx.tasks.addTask({ title: action.title, dueDate: action.dueDate, priority: action.priority });
    if (!result.ok) return { ...base, error: result.error || "فشل تسجيل المهمة." };
    return base;
  } catch (e) {
    return { ...base, error: (e as Error).message || "فشل تسجيل المهمة." };
  }
}

async function runListTasks(_action: ListTasksAction, ctx: AgentActionRunnerContext): Promise<AgentArtifact> {
  if (!ctx.tasks) {
    return { kind: "task_list", tasks: [] };
  }
  try {
    const tasks = await ctx.tasks.listTasks();
    return { kind: "task_list", tasks };
  } catch (e) {
    console.warn("[agent-actions] list_tasks failed:", e);
    return { kind: "task_list", tasks: [] };
  }
}

async function runCompleteTask(action: CompleteTaskAction, ctx: AgentActionRunnerContext): Promise<AgentArtifact> {
  const fallbackTitle = action.title || "المهمة";
  const base = { kind: "task_completed" as const, title: fallbackTitle, coins: 0 };
  if (!ctx.tasks) {
    return { ...base, error: "المهام الشخصية متاحة للطالب المسجّل بس." };
  }
  try {
    const result = await ctx.tasks.completeTask({ taskId: action.taskId, title: action.title });
    if (!result.ok) return { ...base, title: result.title || fallbackTitle, error: result.error || "فشل إنهاء المهمة." };
    return {
      kind: "task_completed",
      title: result.title || fallbackTitle,
      coins: result.coins ?? 0,
      ...(typeof result.balance === "number" ? { balance: result.balance } : {}),
      ...(result.capped ? { capped: true } : {}),
    };
  } catch (e) {
    return { ...base, error: (e as Error).message || "فشل إنهاء المهمة." };
  }
}

/** 🧠 حفظ حقيقة دائمة — صامت عند غياب المنفذ (زوار) وناجح بيشارة لطيفة. */
async function runSaveMemory(action: SaveMemoryAction, ctx: AgentActionRunnerContext): Promise<AgentArtifact> {
  const title = action.value.slice(0, 80);
  if (!ctx.memory) {
    return { kind: "memory_saved", title, error: "الذاكرة الشخصية متاحة للطالب المسجّل بس." };
  }
  try {
    await ctx.memory.save(action.kind, action.value);
    return { kind: "memory_saved", title };
  } catch (e) {
    return { kind: "memory_saved", title, error: (e as Error).message || "فشل حفظ الذاكرة." };
  }
}

/** 🛤️ إنشاء مسار تعلم — خطوات المسار بتتسجل في مخطط الطالب (زائر = خطأ لطيف). */async function runCreatePath(action: CreatePathAction, ctx: AgentActionRunnerContext): Promise<AgentArtifact> {
  const base = { kind: "path_created" as const, title: action.title, subject: action.subject, steps: action.steps };
  if (!ctx.paths) {
    return { ...base, error: "المسارات متاحة للطالب المسجّل بس." };
  }
  try {
    const result = await ctx.paths.create({ pathTitle: action.title, steps: action.steps });
    if (!result.ok) return { ...base, error: result.error || "فشل حفظ المسار في المخطط." };
    return base;
  } catch (e) {
    return { ...base, error: (e as Error).message || "فشل حفظ المسار في المخطط." };
  }
}

/** 🧪 فتح مختبر كود — غياب المنفذ = خطأ لطيف (الزائر/قبل التموير) بدون كسر الرد. */
async function runLabOpen(action: LabOpenAction, ctx: AgentActionRunnerContext): Promise<AgentArtifact> {
  const base = {
    kind: "lab_open" as const,
    title: action.exerciseId ? `تمرين ${action.exerciseId}` : `تمرين: ${action.topic || "برمجة"}`,
    exerciseId: action.exerciseId,
    topic: action.topic,
    language: action.language,
  };
  if (!ctx.lab) {
    return { ...base, error: "مختبر الكود غير مفعّل بعد — EXECUTION_NOT_CONFIGURED." };
  }
  try {
    return await ctx.lab.open({
      exerciseId: action.exerciseId,
      topic: action.topic,
      language: action.language,
    });
  } catch (e) {
    return { ...base, error: `فشل فتح مختبر الكود: ${(e as Error).message || "خطأ غير معروف"}` };
  }
}

/**
 * ⚡ زنقة الفاينل — إنشاء مقترح خطة استعداد (Onboarding هجين).
 * صفر كريدت: deterministic عبر createAgentPrepProposal. الزائر (بلا port)
 * = خطأ لطيف، ونفس نمط runCreatePath في النتيجة.
 */
async function runExamPrep(action: ExamPrepAction, ctx: AgentActionRunnerContext): Promise<AgentArtifact> {
  const base = {
    kind: "exam_prep_created" as const,
    subject: action.subject,
    examDate: action.examDate,
  };
  if (!ctx.examPrep) {
    return { ...base, error: "رحلة الاستعداد متاحة للطالب المسجّل بس." };
  }
  try {
    const result = await ctx.examPrep.create({
      subject: action.subject,
      examDate: action.examDate,
      targetGrade: action.targetGrade,
      topics: action.topics,
    });
    if (!result.ok) return { ...base, error: result.error };
    return { ...base, daysCount: result.daysCount };
  } catch (e) {
    return { ...base, error: (e as Error).message || "فشل إنشاء مقترح الخطة." };
  }
}

/**
 * 🧭 وضع زنقة الفاينل — قراءة فقط عبر منفذ الطالب. غيابه (زائر) = خطأ لطيف،
 * وفشل القراءة ما يكسرش الرد — أرقام صادقة أو لا أرقام.
 */
async function runSurvivalStatus(_action: import("./actions").SurvivalStatusAction, ctx: AgentActionRunnerContext): Promise<AgentArtifact> {
  const base = { kind: "survival_status" as const, subjects: [] as Array<{ subject: string; examDate: string; daysLeft: number; progressPct: number; overdueDays: number; nextTask: string | null }> };
  if (!ctx.survival) {
    return { ...base, error: "وضع زنقة الفاينل متاح للطالب المسجّل بس." };
  }
  try {
    const subjects = await ctx.survival.status();
    if (subjects.length === 0) {
      return { ...base, error: "مفيش خطط زنقة الفاينل نشطة — الطالب ممكن يبدأ رحلة استعداد جديدة بأداة exam_prep." };
    }
    return { ...base, subjects };
  } catch (e) {
    return { ...base, error: (e as Error).message || "فشل قراءة وضع زنقة الفاينل." };
  }
}

/**
 * ⏱️ يوم مذاكرتي — توجيه الطالب لشاشة التنفيذ. لو منفذ الوضع موجود بنرفق
 * مهمة اليوم الحقيقية عشان الوكيل والكارت يتكلموا نفس اللغة.
 */
async function runStudyDay(_action: import("./actions").StudyDayAction, ctx: AgentActionRunnerContext): Promise<AgentArtifact> {
  const base = { kind: "study_day_opened" as const, subject: null as string | null, nextTask: null as string | null };
  if (!ctx.survival) {
    return { ...base, error: "يوم المذاكرة متاح للطالب المسجّل بس." };
  }
  try {
    const subjects = await ctx.survival.status();
    const first = subjects[0];
    return first ? { ...base, subject: first.subject, nextTask: first.nextTask } : base;
  } catch {
    return base;
  }
}

/**
 * 🎮 حالة رحلة زنقة الفاينل — قراءة فقط عبر منفذ الطالب. غيابه (زائر) = خطأ
 * لطيف، وفشل القراءة ما يكسرش الرد — أرقام صادقة أو لا أرقام.
 */
async function runJourneyStatus(_action: import("./actions").JourneyStatusAction, ctx: AgentActionRunnerContext): Promise<AgentArtifact> {
  const base = { kind: "journey_status" as const, journeys: [] as import("./actions").JourneyStatusArtifact["journeys"] };
  if (!ctx.survival?.journey) {
    return { ...base, error: "رحلة زنقة الفاينل متاحة للطالب المسجّل بس." };
  }
  try {
    const journeys = await ctx.survival.journey();
    if (journeys.length === 0) {
      return { ...base, error: "مفيش رحلات زنقة الفاينل نشطة — الطالب يقدر يبدأ واحدة من زنقة الفاينل أو بأداة exam_prep." };
    }
    return { ...base, journeys };
  } catch (e) {
    return { ...base, error: (e as Error).message || "فشل قراءة حالة رحلة زنقة الفاينل." };
  }
}

/**
 * تنفيذ كل الأدوات المطلوبة — كل أداة في try/catch مستقل، وفشلها ما يوقفش الباقي.
 */
export async function runAgentActions(
  actions: MagicAction[],
  ctx: AgentActionRunnerContext,
): Promise<AgentArtifact[]> {
  const artifacts: AgentArtifact[] = [];
  for (const action of actions) {
    try {
      if (action.tool === "web_search") artifacts.push(await runWebSearch(action, ctx));
      else if (action.tool === "diagram") artifacts.push(await runDiagram(action, ctx));
      else if (action.tool === "image") artifacts.push(await runImage(action, ctx));
      else if (action.tool === "file") artifacts.push(await runFile(action));
      else if (action.tool === "quiz") artifacts.push(runQuiz(action));
      else if (action.tool === "add_task") artifacts.push(await runAddTask(action, ctx));
      else if (action.tool === "list_tasks") artifacts.push(await runListTasks(action, ctx));
      else if (action.tool === "complete_task") artifacts.push(await runCompleteTask(action, ctx));
      else if (action.tool === "save_memory") artifacts.push(await runSaveMemory(action, ctx));
      else if (action.tool === "create_path") artifacts.push(await runCreatePath(action, ctx));
      else if (action.tool === "lab_open") artifacts.push(await runLabOpen(action, ctx));
      else if (action.tool === "exam_prep") artifacts.push(await runExamPrep(action, ctx));
      else if (action.tool === "survival_status") artifacts.push(await runSurvivalStatus(action, ctx));
      else if (action.tool === "study_day") artifacts.push(await runStudyDay(action, ctx));
      else if (action.tool === "journey_status") artifacts.push(await runJourneyStatus(action, ctx));
    } catch (e) {
      console.warn("[agent-actions] tool execution failed:", action.tool, e);
    }
  }
  return artifacts;
}
