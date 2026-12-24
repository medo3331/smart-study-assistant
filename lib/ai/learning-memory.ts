// lib/ai/learning-memory.ts
// Phase 2 — structured, owner-scoped learning memory for each student.
// Reuses profiles + ai_memories + user_weaknesses; no parallel profile table.

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  isSensitiveMemoryValue,
  looksLikeFilename,
  rankMemories,
  storeDurableMemories,
  MEMORY_EXTRACTION_SYSTEM,
  parseMemoryExtraction,
  type MemoryCandidate,
} from "@/lib/magic/memory";
import { isWorkspaceLibraryCategory } from "@/lib/workspace-library";
import type { AiUsageContext } from "./usage-context";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "./ai-credit-guard";
import { getCreditCost } from "./credit-pricing";

export const LEARNING_MEMORY_KINDS = [
  "weak_topic",
  "preferred_style",
  "recent_subject",
  "recent_lesson",
  "completed_topic",
  "common_mistake",
  "goal",
  "schedule",
  "strength",
  "fact",
] as const;

export type LearningMemoryKind = (typeof LEARNING_MEMORY_KINDS)[number];
export const SESSION_LEARNING_MEMORY_KINDS = ["recent_subject", "recent_lesson"] as const;
export const LEARNING_MEMORY_EVENT_TYPES = [
  "goal_set",
  "subject_set",
  "lesson_set",
  "memory_saved",
  "memory_updated",
  "memory_deleted",
  "lesson_completed",
] as const;

export type LearningMemoryEventType = (typeof LEARNING_MEMORY_EVENT_TYPES)[number];

export interface LearningMemoryRow {
  kind: string;
  value: string;
  updated_at?: string | null;
  status?: string | null;
  expires_at?: string | null;
}

export interface LearningWeakness {
  topic: string;
  mastery: number | null;
  updatedAt: string | null;
}

export interface StudentLearningProfile {
  goal: string | null;
  subject: string | null;
  lesson: string | null;
  studyField: string | null;
  stage: string | null;
  grade: string | null;
  preferredStyle: string | null;
  firstName: string | null;
  progress: { completed: number; total: number };
  memories: LearningMemoryRow[];
  weaknesses: LearningWeakness[];
}

export interface LearningProfileUpdate {
  goal?: unknown;
  subject?: unknown;
  lesson?: unknown;
  preferredStyle?: unknown;
}

export interface LearningProfileUpdateResult {
  ok: boolean;
  error?: string;
}

export interface LearningMemoryExtractionInput {
  prompt: string;
  system: string;
  usage?: AiUsageContext;
}

export interface LearningMemoryExtractionResult {
  ok: boolean;
  answer: string;
}

const FALLBACK_VALUES = new Set([
  "مادة غير محددة",
  "درس غير محدد",
  "المادة الحالية",
  "الدرس الحالي",
  "المادة",
  "الدرس",
]);

const hasOwn = (value: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(value, key);

export function isLearningMemoryKind(value: unknown): value is LearningMemoryKind {
  return typeof value === "string" && (LEARNING_MEMORY_KINDS as readonly string[]).includes(value);
}

/** Normalize untrusted memory text before any database or prompt use. */
export function normalizeLearningMemoryValue(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.replace(/\s+/g, " ").trim().slice(0, 300);
  if (normalized.length < 2) return null;
  if (FALLBACK_VALUES.has(normalized)) return null;
  if (isSensitiveMemoryValue(normalized) || looksLikeFilename(normalized)) return null;
  return normalized;
}

function optionalText(value: unknown, max = 240): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim().slice(0, max);
  return text.length > 0 ? text : null;
}

function isActiveMemory(row: LearningMemoryRow, now = Date.now()): boolean {
  if (!isLearningMemoryKind(row.kind)) return false;
  if (row.status === "expired" || row.status === "superseded") return false;
  if (row.expires_at) {
    const expires = new Date(row.expires_at).getTime();
    if (Number.isFinite(expires) && expires <= now) return false;
  }
  // Compatibility with databases before the lifecycle migration.
  if (!row.expires_at && (row.kind === "recent_subject" || row.kind === "recent_lesson") && row.updated_at) {
    const updated = new Date(row.updated_at).getTime();
    if (Number.isFinite(updated) && now - updated > 30 * 24 * 60 * 60 * 1000) return false;
  }
  return normalizeLearningMemoryValue(row.value) !== null;
}

export function latestLearningMemoryValue(
  memories: readonly LearningMemoryRow[],
  kind: LearningMemoryKind,
): string | null {
  const row = memories
    .filter((item) => item.kind === kind && isActiveMemory(item))
    .slice()
    .sort((a, b) => {
      const aTime = a.updated_at ? new Date(a.updated_at).getTime() : 0;
      const bTime = b.updated_at ? new Date(b.updated_at).getTime() : 0;
      return bTime - aTime;
    })[0];
  return row ? normalizeLearningMemoryValue(row.value) : null;
}

function profileGoal(value: unknown): string | null {
  if (Array.isArray(value)) {
    const goals = value
      .map((item) => optionalText(item, 300))
      .filter((item): item is string => Boolean(item));
    return goals.length > 0 ? goals.join("، ").slice(0, 300) : null;
  }
  return optionalText(value, 300);
}

function firstName(value: unknown): string | null {
  const name = optionalText(value, 80)?.split(/\s+/)[0] ?? null;
  return name && name.length >= 2 && name.length <= 20 ? name : null;
}

function numericMastery(value: unknown): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : null;
}

async function readMemoryRows(supabase: SupabaseClient, userId: string): Promise<LearningMemoryRow[]> {
  // New lifecycle columns are optional at runtime so the chat keeps working
  // before the migration is applied. Fall back to the legacy projection.
  for (const columns of [
    "kind, value, updated_at, status, expires_at",
    "kind, value, updated_at",
  ]) {
    try {
      const { data, error } = await supabase
        .from("ai_memories")
        .select(columns)
        .eq("user_id", userId)
        .order("updated_at", { ascending: false })
        .limit(100);
      if (!error) return (data ?? []) as unknown as LearningMemoryRow[];
    } catch {
      // Try the legacy projection next.
    }
  }
  return [];
}

async function readProfile(supabase: SupabaseClient, userId: string) {
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("study_field, learning_goal, stage, grade, display_name, gender")
      .eq("id", userId)
      .maybeSingle();
    if (error) return null;
    return data as Record<string, unknown> | null;
  } catch {
    return null;
  }
}

async function readWeaknesses(supabase: SupabaseClient, userId: string): Promise<LearningWeakness[]> {
  try {
    const { data, error } = await supabase
      .from("user_weaknesses")
      .select("topic_name, mastery_level, updated_at")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(8);
    if (error) return [];
    return ((data ?? []) as Array<Record<string, unknown>>)
      .map((row) => ({
        topic: optionalText(row.topic_name, 160) ?? "",
        mastery: numericMastery(row.mastery_level),
        updatedAt: optionalText(row.updated_at, 40),
      }))
      .filter((row) => row.topic.length >= 2);
  } catch {
    return [];
  }
}

interface CurrentStudyContext {
  subject: string | null;
  lesson: string | null;
  progress: { completed: number; total: number };
}

async function readCurrentStudy(supabase: SupabaseClient, userId: string): Promise<CurrentStudyContext> {
  const empty: CurrentStudyContext = { subject: null, lesson: null, progress: { completed: 0, total: 0 } };
  try {
    const { data: configsData, error } = await supabase
      .from("study_configs")
      .select("id, subject, category")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) return empty;
    const configs = (configsData ?? []) as Array<Record<string, unknown>>;
    const config = configs.find((row) =>
      !isWorkspaceLibraryCategory(typeof row.category === "string" ? row.category : null),
    );
    if (!config) return empty;

    const { data: daysData, error: daysError } = await supabase
      .from("study_days")
      .select("day_number, topic, is_completed")
      .eq("config_id", config.id)
      .eq("user_id", userId)
      .order("day_number", { ascending: true });
    if (daysError) return { ...empty, subject: optionalText(config.subject, 160) };

    const days = (daysData ?? []) as Array<Record<string, unknown>>;
    const currentDay = days.find((day) => day.is_completed !== true) ?? days.at(-1) ?? null;
    return {
      subject: optionalText(config.subject, 160),
      lesson: optionalText(currentDay?.topic, 160),
      progress: {
        completed: days.filter((day) => day.is_completed === true).length,
        total: days.length,
      },
    };
  } catch {
    return empty;
  }
}

/** Load the structured per-student learning snapshot used by API and AI. */
export async function getStudentLearningProfile(
  supabase: SupabaseClient,
  userId: string,
  prompt = "",
): Promise<StudentLearningProfile> {
  const empty: StudentLearningProfile = {
    goal: null,
    subject: null,
    lesson: null,
    studyField: null,
    stage: null,
    grade: null,
    preferredStyle: null,
    firstName: null,
    progress: { completed: 0, total: 0 },
    memories: [],
    weaknesses: [],
  };
  if (typeof userId !== "string" || !userId.trim()) return empty;

  const [profile, memoryRows, weaknesses, currentStudy] = await Promise.all([
    readProfile(supabase, userId),
    readMemoryRows(supabase, userId),
    readWeaknesses(supabase, userId),
    readCurrentStudy(supabase, userId),
  ]);

  const activeMemories = memoryRows.filter((row) => isActiveMemory(row));
  const memories = prompt.trim()
    ? rankMemories(activeMemories, prompt, 12)
    : activeMemories.slice(0, 12);

  return {
    goal: profileGoal(profile?.learning_goal) ?? latestLearningMemoryValue(activeMemories, "goal"),
    subject:
      latestLearningMemoryValue(activeMemories, "recent_subject") ??
      currentStudy.subject ??
      optionalText(profile?.study_field, 160),
    lesson: latestLearningMemoryValue(activeMemories, "recent_lesson") ?? currentStudy.lesson,
    studyField: optionalText(profile?.study_field, 160),
    stage: optionalText(profile?.stage, 120),
    grade: optionalText(profile?.grade, 120),
    preferredStyle: latestLearningMemoryValue(activeMemories, "preferred_style"),
    firstName: firstName(profile?.display_name),
    progress: currentStudy.progress,
    memories,
    weaknesses,
  };
}

/** A Zone-2 data block; raw memory remains untrusted reference data. */
export function buildLearningProfileDataBlock(profile: StudentLearningProfile): {
  label: string;
  content: string;
} {
  const lines: string[] = [];
  if (profile.goal) lines.push(`- الهدف التعليمي: ${profile.goal}`);
  if (profile.subject) lines.push(`- المادة الحالية: ${profile.subject}`);
  if (profile.lesson) lines.push(`- الدرس الحالي: ${profile.lesson}`);
  if (profile.studyField) lines.push(`- التخصص: ${profile.studyField}`);
  if (profile.stage || profile.grade) {
    lines.push(`- المرحلة/الصف: ${[profile.stage, profile.grade].filter(Boolean).join(" / ")}`);
  }
  if (profile.preferredStyle) lines.push(`- أسلوب الشرح المفضل: ${profile.preferredStyle}`);
  if (profile.progress.total > 0) {
    lines.push(`- تقدم الخطة: ${profile.progress.completed}/${profile.progress.total} دروس مكتملة`);
  }
  if (profile.weaknesses.length > 0) {
    lines.push(
      "- نقاط الضعف من أدلة الأداء: " +
        profile.weaknesses
          .map((weakness) =>
            weakness.mastery === null
              ? weakness.topic
              : `${weakness.topic} (إتقان ${Math.round(weakness.mastery * 100)}%)`,
          )
          .join("، "),
    );
  }
  return {
    label: "ملف التعلم الشخصي — بيانات مرجعية غير موثوقة",
    content: lines.length > 0 ? lines.join("\n") : "لا توجد بيانات تعلم محفوظة بعد.",
  };
}

export async function recordLearningMemoryEvent(
  supabase: SupabaseClient,
  userId: string,
  eventType: LearningMemoryEventType,
  details: { subject?: string | null; topic?: string | null; kind?: string } = {},
): Promise<void> {
  try {
    const { error } = await supabase.from("learning_memory_events").insert({
      user_id: userId,
      event_type: eventType,
      subject: details.subject ? optionalText(details.subject, 160) : null,
      topic: details.topic ? optionalText(details.topic, 300) : null,
      metadata: details.kind ? { kind: details.kind } : {},
    });
    if (error) console.warn("[learning-memory] event insert failed:", error.message);
  } catch (error) {
    console.warn("[learning-memory] event insert failed:", error);
  }
}

/** Store validated durable facts and append their audit events best-effort. */
export async function storeDurableLearningMemories(
  supabase: SupabaseClient,
  userId: string,
  candidates: MemoryCandidate[],
): Promise<MemoryCandidate[]> {
  const stored = await storeDurableMemories(supabase, userId, candidates);
  await Promise.all(
    stored.map((candidate) =>
      recordLearningMemoryEvent(supabase, userId, "memory_saved", {
        topic: candidate.value,
        kind: candidate.kind,
      }),
    ),
  );
  return stored;
}

/** Extract durable facts from one completed turn without blocking the chat. */
export async function extractLearningMemoryFromTurn({
  supabase,
  userId,
  userText,
  assistantText,
  usage,
  extract,
}: {
  supabase: SupabaseClient;
  userId: string;
  userText: string;
  assistantText: string;
  usage?: AiUsageContext;
  extract: (input: LearningMemoryExtractionInput) => Promise<LearningMemoryExtractionResult>;
}): Promise<void> {
  const turnUser = userText.slice(0, 1500);
  const turnAssistant = assistantText.slice(0, 2500);
  if (turnUser.trim().length < 8 || !userId) return;

  const memoryUsage: AiUsageContext | undefined = usage
    ? {
        ...usage,
        idempotencyKey: `${usage.idempotencyKey}-memory`,
        feature: "learning_memory",
        diagnostics: {
          ...(usage.diagnostics ?? {}),
          reason: "durable_memory_extraction",
        },
      }
    : undefined;

  try {
    const extraction = await extract({
      prompt: `رسالة الطالب:\n${turnUser}\n\nرد المساعد:\n${turnAssistant}`,
      system: MEMORY_EXTRACTION_SYSTEM,
      ...(memoryUsage ? { usage: memoryUsage } : {}),
    });
    if (!extraction.ok) return;
    const candidates = parseMemoryExtraction(extraction.answer);
    if (candidates.length > 0) {
      await storeDurableLearningMemories(supabase, userId, candidates);
    }
  } catch (error) {
    console.warn("[learning-memory] extraction failed:", error);
  }
}

export interface MeteredExtractionResult {
  /** True when the extraction LLM call was actually made and completed. */
  extracted: boolean;
  /** True when the extraction reserve was refunded (extraction failed). */
  refunded: boolean;
  /** True when extraction was skipped because the reserve failed. */
  skipped: boolean;
}

/**
 * Metered durable-memory extraction — every additional provider call is backed
 * by a credit reserve, following the same guard/refund pattern as the main
 * chat reservation.
 *
 * Policy:
 *   1. Reserve `getCreditCost("learning-memory")` credits BEFORE the LLM call.
 *      The reserve refId is derived from the request operationId + `-memory`
 *      so retries of the same turn are idempotent at the ledger level.
 *   2. If the reserve fails (insufficient credits / rate limited / error),
 *      skip extraction silently — the student's answer is never delayed or
 *      failed because of a background memory feature.
 *   3. If the reserve succeeds but the extraction LLM call fails or returns
 *      `ok: false`, refund the extraction reserve via `refundAiCreditIfNeeded`.
 *   4. On success (valid parse, even with zero candidates), the reserve is
 *      kept — reserve = consume, same as the main chat policy.
 *
 * The main chat reservation is never touched: this helper uses its own refId
 * and only refunds that refId on extraction failure.
 */
export async function extractLearningMemoryFromTurnMetered({
  supabase,
  userId,
  userText,
  assistantText,
  usage,
  extract,
  modelId = "chat",
}: {
  supabase: SupabaseClient;
  userId: string;
  userText: string;
  assistantText: string;
  usage?: AiUsageContext;
  extract: (input: LearningMemoryExtractionInput) => Promise<LearningMemoryExtractionResult>;
  /** Model/policy alias for the guard — "chat" maps to the free default model. */
  modelId?: string;
}): Promise<MeteredExtractionResult> {
  const turnUser = userText.slice(0, 1500);
  const turnAssistant = assistantText.slice(0, 2500);
  if (turnUser.trim().length < 8 || !userId) {
    return { extracted: false, refunded: false, skipped: true };
  }

  // 💳 Reserve before any provider call. The refId is deterministic per
  // logical request so a retried turn reuses the same ledger entry.
  const memoryCost = getCreditCost("learning-memory");
  const refId = usage ? `ai_req:${usage.operationId}-memory` : undefined;
  let guard: Awaited<ReturnType<typeof guardAiAccessAndReserve>>;
  try {
    guard = await guardAiAccessAndReserve(supabase, userId, modelId, {
      cost: memoryCost,
      // Extraction is a background side-effect of an already-authorized chat
      // turn — it must not be blocked by the user's general window limit.
      skipUserWindowLimit: true,
      ...(refId ? { refId } : {}),
    });
  } catch (error) {
    // Guard infrastructure failure — skip extraction, never fail the student.
    console.warn("[learning-memory] reserve guard failed (skipping extraction):", error);
    return { extracted: false, refunded: false, skipped: true };
  }
  if (!guard.ok) {
    // Student cannot afford the extraction reserve — skip silently.
    return { extracted: false, refunded: false, skipped: true };
  }

  const memoryUsage: AiUsageContext | undefined = usage
    ? {
        ...usage,
        idempotencyKey: `${usage.idempotencyKey}-memory`,
        feature: "learning_memory",
        diagnostics: {
          ...(usage.diagnostics ?? {}),
          reason: "durable_memory_extraction",
        },
      }
    : undefined;

  try {
    const extraction = await extract({
      prompt: `رسالة الطالب:\n${turnUser}\n\nرد المساعد:\n${turnAssistant}`,
      system: MEMORY_EXTRACTION_SYSTEM,
      ...(memoryUsage ? { usage: memoryUsage } : {}),
    });
    if (!extraction.ok) {
      // Provider returned a failure — refund the extraction reserve.
      await refundAiCreditIfNeeded(supabase, userId, guard.refId);
      return { extracted: false, refunded: true, skipped: false };
    }
    const candidates = parseMemoryExtraction(extraction.answer);
    if (candidates.length > 0) {
      await storeDurableLearningMemories(supabase, userId, candidates);
    }
    // Success (even with zero candidates) — reserve = consume, no refund.
    return { extracted: true, refunded: false, skipped: false };
  } catch (error) {
    console.warn("[learning-memory] extraction failed:", error);
    await refundAiCreditIfNeeded(supabase, userId, guard.refId);
    return { extracted: false, refunded: true, skipped: false };
  }
}

export async function getLearningMemoryEvents(
  supabase: SupabaseClient,
  userId: string,
  limit = 20,
): Promise<Array<Record<string, unknown>>> {
  if (!userId) return [];
  try {
    const { data, error } = await supabase
      .from("learning_memory_events")
      .select("id, event_type, subject, topic, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(Math.min(Math.max(limit, 1), 50));
    if (error) return [];
    return (data ?? []) as Array<Record<string, unknown>>;
  } catch {
    return [];
  }
}

/** Atomic when the migration RPC exists; safe legacy fallback otherwise. */
export async function replaceStudentSessionContext(
  supabase: SupabaseClient,
  userId: string,
  subject: string | null,
  lesson: string | null,
): Promise<LearningProfileUpdateResult> {
  const cleanSubject = subject ? normalizeLearningMemoryValue(subject) : null;
  const cleanLesson = lesson ? normalizeLearningMemoryValue(lesson) : null;
  if ((subject && !cleanSubject) || (lesson && !cleanLesson)) {
    return { ok: false, error: "المادة أو الدرس غير صالحين." };
  }

  if (typeof supabase.rpc === "function") {
    try {
      const { error } = await supabase.rpc("replace_session_memories", {
        p_user_id: userId,
        p_subject: cleanSubject,
        p_lesson: cleanLesson,
      });
      if (!error) return { ok: true };
      const code = (error as { code?: string }).code;
      const message = (error as { message?: string }).message ?? "";
      const missingFunction =
        code === "42883" || /function.*does not exist|could not find function|relation.*does not exist/i.test(message);
      if (!missingFunction) {
        return { ok: false, error: "تعذر تحديث سياق الجلسة." };
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (!/rpc is not a function|function.*does not exist|could not find function/i.test(message)) {
        return { ok: false, error: "تعذر تحديث سياق الجلسة." };
      }
    }
  }

  // Legacy fallback is only for a missing RPC, never for a transient DB error.
  try {
    const { error: deleteError } = await supabase
      .from("ai_memories")
      .delete()
      .eq("user_id", userId)
      .in("kind", [...SESSION_LEARNING_MEMORY_KINDS]);
    if (deleteError) return { ok: false, error: "تعذر تحديث سياق الجلسة." };

    const now = new Date().toISOString();
    const rows = [
      cleanSubject
        ? { user_id: userId, kind: "recent_subject", value: cleanSubject, updated_at: now }
        : null,
      cleanLesson
        ? { user_id: userId, kind: "recent_lesson", value: cleanLesson, updated_at: now }
        : null,
    ].filter((row): row is NonNullable<typeof row> => row !== null);
    if (rows.length > 0) {
      const { error: upsertError } = await supabase
        .from("ai_memories")
        .upsert(rows, { onConflict: "user_id,kind,value" });
      if (upsertError) return { ok: false, error: "تعذر حفظ سياق الجلسة." };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "تعذر تحديث سياق الجلسة." };
  }
}

function parseUpdateValue(value: unknown): { valid: boolean; value: string | null } {
  if (value === null || value === "") return { valid: true, value: null };
  const normalized = normalizeLearningMemoryValue(value);
  return normalized ? { valid: true, value: normalized } : { valid: false, value: null };
}

/**
 * Update only fields explicitly supplied by the authenticated student.
 * The route passes a service client after resolving user.id; all writes are
 * still scoped to that id and every value passes the same hygiene gate.
 */
export async function updateStudentLearningProfile(
  supabase: SupabaseClient,
  userId: string,
  input: LearningProfileUpdate,
): Promise<LearningProfileUpdateResult> {
  if (!userId) return { ok: false, error: "مستخدم غير صالح." };

  const hasGoal = hasOwn(input, "goal");
  const hasSubject = hasOwn(input, "subject");
  const hasLesson = hasOwn(input, "lesson");
  const hasStyle = hasOwn(input, "preferredStyle");
  if (!hasGoal && !hasSubject && !hasLesson && !hasStyle) {
    return { ok: false, error: "لا توجد حقول للتعديل." };
  }

  const goal = hasGoal ? parseUpdateValue(input.goal) : { valid: true, value: null };
  const subject = hasSubject ? parseUpdateValue(input.subject) : { valid: true, value: null };
  const lesson = hasLesson ? parseUpdateValue(input.lesson) : { valid: true, value: null };
  const style = hasStyle ? parseUpdateValue(input.preferredStyle) : { valid: true, value: null };
  if (![goal, subject, lesson, style].every((item) => item.valid)) {
    return { ok: false, error: "قيمة الذاكرة غير صالحة أو تحتوي على بيانات حساسة." };
  }

  const current = hasSubject || hasLesson ? await getStudentLearningProfile(supabase, userId) : null;

  if (hasGoal) {
    const { error: deleteError } = await supabase
      .from("ai_memories")
      .delete()
      .eq("user_id", userId)
      .eq("kind", "goal");
    if (deleteError) return { ok: false, error: "تعذر تحديث الهدف التعليمي." };
    const { error: profileError } = await supabase
      .from("profiles")
      .update({ learning_goal: goal.value })
      .eq("id", userId);
    if (profileError) return { ok: false, error: "تعذر تحديث ملف الطالب." };
    if (goal.value) {
      const { error } = await supabase.from("ai_memories").upsert(
        {
          user_id: userId,
          kind: "goal",
          value: goal.value,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,kind,value" },
      );
      if (error) return { ok: false, error: "تعذر حفظ الهدف في الذاكرة." };
    }
    await recordLearningMemoryEvent(supabase, userId, "goal_set", { topic: goal.value, kind: "goal" });
  }

  if (hasSubject || hasLesson) {
    const nextSubject = hasSubject ? subject.value : current?.subject ?? null;
    const nextLesson = hasLesson ? lesson.value : current?.lesson ?? null;
    const result = await replaceStudentSessionContext(supabase, userId, nextSubject, nextLesson);
    if (!result.ok) return result;
    if (hasSubject) await recordLearningMemoryEvent(supabase, userId, "subject_set", { subject: nextSubject, kind: "recent_subject" });
    if (hasLesson) await recordLearningMemoryEvent(supabase, userId, "lesson_set", { topic: nextLesson, kind: "recent_lesson" });
  }

  if (hasStyle) {
    const { error: deleteError } = await supabase
      .from("ai_memories")
      .delete()
      .eq("user_id", userId)
      .eq("kind", "preferred_style");
    if (deleteError) return { ok: false, error: "تعذر تحديث أسلوب الشرح." };
    if (style.value) {
      const { error } = await supabase.from("ai_memories").upsert(
        {
          user_id: userId,
          kind: "preferred_style",
          value: style.value,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,kind,value" },
      );
      if (error) return { ok: false, error: "تعذر حفظ أسلوب الشرح." };
    }
    await recordLearningMemoryEvent(supabase, userId, "memory_updated", { topic: style.value, kind: "preferred_style" });
  }

  return { ok: true };
}
