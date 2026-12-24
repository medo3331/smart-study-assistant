// lib/ai/knowledge/kb-drafts.ts
// Server-only ingestion of untrusted extraction output into private drafts.
// The client can never choose status, visibility, version, or createdBy.

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  knowledgeSourceFromCandidate,
  parseKnowledgeCandidates,
  sanitizeKnowledgeSourceInput,
  toDraftKnowledgeItem,
  type KnowledgeCandidateInput,
  type KnowledgeDraftRow,
  type KnowledgeSourceInput,
} from "./kb-extraction";

export interface KnowledgeDraftCreated {
  id: string;
  topicKey: string;
}

export interface KnowledgeDraftDuplicate {
  id: string;
  topicKey: string;
}

export interface KnowledgeDraftError {
  topicKey?: string;
  reason: "invalid_input" | "db_error";
  message: string;
}

export interface KnowledgeDraftBatchResult {
  ok: boolean;
  created: KnowledgeDraftCreated[];
  duplicates: KnowledgeDraftDuplicate[];
  errors: KnowledgeDraftError[];
}

export interface KnowledgeDraftIngestionContext {
  /** Always supplied by the authenticated server route, never by the body. */
  createdBy: string;
  /** Optional batch-level source; candidate-level source is used otherwise. */
  source?: unknown;
}

interface ExistingKnowledgeItem {
  id: string;
  topic_key: string;
  version: number;
  status: string;
  visibility: string | null;
}

interface KnowledgeItemInsertRow {
  id: string;
  topic_key: string;
  version: number;
  status: string;
  visibility: string | null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown database error";
}

async function findExistingItem(
  service: SupabaseClient,
  topicKey: string,
  version: number,
): Promise<{ row: ExistingKnowledgeItem | null; error: unknown }> {
  try {
    const { data, error } = await service
      .from("knowledge_items")
      .select("id, topic_key, version, status, visibility")
      .eq("topic_key", topicKey)
      .eq("version", version)
      .maybeSingle();
    if (error) return { row: null, error };
    return { row: (data as ExistingKnowledgeItem | null) ?? null, error: null };
  } catch (error) {
    return { row: null, error };
  }
}

async function removeSourceAfterFailedInsert(
  service: SupabaseClient,
  sourceId: string | null,
): Promise<void> {
  if (!sourceId) return;
  try {
    const { error } = await service.from("knowledge_sources").delete().eq("id", sourceId);
    if (error) console.warn("[kb-drafts] could not clean up unused source:", error.message);
  } catch (error) {
    console.warn("[kb-drafts] could not clean up unused source:", errorMessage(error));
  }
}

async function removeItemAfterUnexpectedState(service: SupabaseClient, itemId: string): Promise<void> {
  try {
    const { error } = await service.from("knowledge_items").delete().eq("id", itemId);
    if (error) console.warn("[kb-drafts] could not clean up invalid inserted item:", error.message);
  } catch (error) {
    console.warn("[kb-drafts] could not clean up invalid inserted item:", errorMessage(error));
  }
}

async function insertSource(
  service: SupabaseClient,
  source: KnowledgeSourceInput,
  createdBy: string,
): Promise<{ id: string | null; error: unknown }> {
  try {
    const { data, error } = await service
      .from("knowledge_sources")
      .insert({
        kind: source.kind,
        ref_type: source.refType ?? null,
        ref_id: source.refId ?? null,
        url: source.url ?? null,
        title: source.title ?? null,
        created_by: createdBy,
      })
      .select("id")
      .single();
    if (error) return { id: null, error };
    const id = (data as { id?: unknown } | null)?.id;
    return { id: typeof id === "string" ? id : null, error: id ? null : new Error("Source insert returned no id") };
  } catch (error) {
    return { id: null, error };
  }
}

function toItemInsert(draft: KnowledgeDraftRow, sourceId: string | null, createdBy: string) {
  // Explicit allow-list: no client-provided approval, visibility, reviewer,
  // embedding, or ownership fields can reach the database.
  return {
    topic_key: draft.topicKey,
    subject: draft.subject,
    domain: draft.domain,
    content: draft.content,
    status: "draft" as const,
    visibility: "private" as const,
    version: draft.version,
    language: draft.language,
    primary_source_id: sourceId,
    created_by: createdBy,
  };
}

async function ingestOne(
  service: SupabaseClient,
  candidate: KnowledgeCandidateInput,
  ctx: KnowledgeDraftIngestionContext,
): Promise<
  | { ok: true; action: "created" | "duplicate"; id: string; topicKey: string }
  | { ok: false; reason: "invalid_input" | "db_error"; message: string; topicKey?: string }
> {
  const createdBy = typeof ctx.createdBy === "string" ? ctx.createdBy.trim() : "";
  if (!createdBy) {
    return { ok: false, reason: "invalid_input", message: "معرف المنشئ غير صالح." };
  }

  const candidateSource = knowledgeSourceFromCandidate(candidate);
  const sourceInput = ctx.source !== undefined ? ctx.source : candidateSource;
  if (sourceInput !== undefined && sourceInput !== null && !sanitizeKnowledgeSourceInput(sourceInput)) {
    return { ok: false, reason: "invalid_input", message: "بيانات المصدر غير صالحة." };
  }

  const draft = toDraftKnowledgeItem(candidate, { createdBy, source: sourceInput });
  if (!draft) {
    return { ok: false, reason: "invalid_input", message: "موضوع أو محتوى المسودة غير صالح." };
  }

  const existing = await findExistingItem(service, draft.topicKey, draft.version);
  if (existing.error) {
    return { ok: false, reason: "db_error", message: "تعذر التحقق من عدم تكرار المسودة.", topicKey: draft.topicKey };
  }
  if (existing.row) {
    return { ok: true, action: "duplicate", id: existing.row.id, topicKey: draft.topicKey };
  }

  let sourceId: string | null = null;
  if (draft.source) {
    const insertedSource = await insertSource(service, draft.source, createdBy);
    if (insertedSource.error || !insertedSource.id) {
      return { ok: false, reason: "db_error", message: "تعذر حفظ مصدر المسودة.", topicKey: draft.topicKey };
    }
    sourceId = insertedSource.id;
  }

  try {
    const { data, error } = await service
      .from("knowledge_items")
      .insert(toItemInsert(draft, sourceId, createdBy))
      .select("id, topic_key, version, status, visibility")
      .single();

    if (error) {
      await removeSourceAfterFailedInsert(service, sourceId);
      // A concurrent request may have inserted the same (topic_key, version).
      // Treat the unique violation as a duplicate rather than a failed request.
      if ((error as { code?: string }).code === "23505") {
        const concurrent = await findExistingItem(service, draft.topicKey, draft.version);
        if (!concurrent.error && concurrent.row) {
          return { ok: true, action: "duplicate", id: concurrent.row.id, topicKey: draft.topicKey };
        }
      }
      return { ok: false, reason: "db_error", message: "تعذر حفظ مسودة المعرفة.", topicKey: draft.topicKey };
    }

    const row = data as KnowledgeItemInsertRow | null;
    if (!row?.id) {
      await removeSourceAfterFailedInsert(service, sourceId);
      return { ok: false, reason: "db_error", message: "حفظ المسودة لم يُرجع معرفًا صالحًا.", topicKey: draft.topicKey };
    }
    // Defense in depth: never report a row as created unless the database
    // actually persisted the required private draft state.
    if (row.status !== "draft" || row.visibility !== "private") {
      // Never leave an unexpectedly public/approved row behind. The insert was
      // performed by us with service role, so removing this new row is safe.
      await removeItemAfterUnexpectedState(service, row.id);
      await removeSourceAfterFailedInsert(service, sourceId);
      return { ok: false, reason: "db_error", message: "حالة المسودة المحفوظة غير متوقعة.", topicKey: draft.topicKey };
    }
    return { ok: true, action: "created", id: row.id, topicKey: draft.topicKey };
  } catch (error) {
    await removeSourceAfterFailedInsert(service, sourceId);
    console.warn("[kb-drafts] insert failed:", errorMessage(error));
    return { ok: false, reason: "db_error", message: "تعذر حفظ مسودة المعرفة.", topicKey: draft.topicKey };
  }
}

/**
 * Validates and persists at most three candidates. Invalid candidates are
 * reported individually; valid ones are still private drafts.
 */
export async function ingestKnowledgeDrafts(
  service: SupabaseClient,
  raw: unknown,
  ctx: KnowledgeDraftIngestionContext,
): Promise<KnowledgeDraftBatchResult> {
  const result: KnowledgeDraftBatchResult = { ok: true, created: [], duplicates: [], errors: [] };
  const invalidIndexes: number[] = [];
  const candidates = parseKnowledgeCandidates(raw, (index) => invalidIndexes.push(index));
  for (const index of invalidIndexes) {
    result.errors.push({
      reason: "invalid_input",
      message: `العنصر ${index + 1} غير صالح: يلزم موضوع ومحتوى نصيان.`,
    });
  }
  if (candidates.length === 0) {
    result.ok = false;
    if (result.errors.length === 0) {
      result.errors.push({ reason: "invalid_input", message: "لا توجد مسودات صالحة في الطلب." });
    }
    return result;
  }

  for (const candidate of candidates) {
    const one = await ingestOne(service, candidate, ctx);
    if (one.ok) {
      if (one.action === "created") result.created.push({ id: one.id, topicKey: one.topicKey });
      else result.duplicates.push({ id: one.id, topicKey: one.topicKey });
    } else {
      result.errors.push({ topicKey: one.topicKey, reason: one.reason, message: one.message });
    }
  }
  result.ok = result.errors.length === 0;
  return result;
}
