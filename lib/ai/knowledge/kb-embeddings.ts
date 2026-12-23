// lib/ai/knowledge/kb-embeddings.ts
// Best-effort background embeddings for curated, approved public content.
// This module must never make an admin approval or a student request fail.

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { EMBED_DIMS, embedTexts, embeddingsEnabled } from "../ingest/embeddings";

export type KnowledgeEmbeddingResult =
  | { ok: true; id: string; action: "embedded" | "skipped"; reason?: "already_embedded" }
  | {
      ok: false;
      id: string;
      reason: "not_retrievable" | "embeddings_disabled" | "embedding_failed" | "db_error";
      message: string;
    };

interface ApprovedKnowledgeRow {
  id: string;
  content: string;
  status: string;
  visibility: string | null;
  embedding: unknown;
  version: number;
  updated_at: string;
}

function validVector(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length === EMBED_DIMS &&
    value.every((entry) => typeof entry === "number" && Number.isFinite(entry))
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown embedding error";
}

/**
 * Generates an embedding only for an approved + public row. The status and
 * visibility predicates are repeated on the UPDATE to close race conditions
 * where an admin archives or privatizes a row while embedding is in flight.
 */
export async function ensureKnowledgeItemEmbedding(
  service: SupabaseClient,
  id: string,
  options: { force?: boolean } = {},
): Promise<KnowledgeEmbeddingResult> {
  const itemId = typeof id === "string" ? id.trim() : "";
  if (!itemId) {
    return { ok: false, id: itemId, reason: "not_retrievable", message: "معرف المعرفة غير صالح." };
  }

  let row: ApprovedKnowledgeRow | null;
  try {
    const { data, error } = await service
      .from("knowledge_items")
      .select("id, content, status, visibility, embedding, version, updated_at")
      .eq("id", itemId)
      .eq("status", "approved")
      .eq("visibility", "public")
      .maybeSingle();
    if (error) {
      return { ok: false, id: itemId, reason: "db_error", message: "تعذر قراءة عنصر المعرفة." };
    }
    row = (data as ApprovedKnowledgeRow | null) ?? null;
  } catch {
    return { ok: false, id: itemId, reason: "db_error", message: "تعذر قراءة عنصر المعرفة." };
  }

  // Do not reveal whether a private/draft row exists through this endpoint.
  if (!row || row.status !== "approved" || row.visibility !== "public") {
    return { ok: false, id: itemId, reason: "not_retrievable", message: "العنصر غير متاح للبحث الدلالي." };
  }

  if (!options.force && row.embedding !== null && row.embedding !== undefined) {
    return { ok: true, id: itemId, action: "skipped", reason: "already_embedded" };
  }

  if (!embeddingsEnabled()) {
    return { ok: false, id: itemId, reason: "embeddings_disabled", message: "تضمين النصوص غير مفعّل." };
  }

  let vector: number[];
  try {
    const embedded = await embedTexts([row.content]);
    const candidate = embedded?.vectors[0];
    if (!validVector(candidate)) {
      return { ok: false, id: itemId, reason: "embedding_failed", message: "تعذر توليد تضمين صالح." };
    }
    vector = candidate;
  } catch (error) {
    console.warn("[kb-embeddings] generation failed:", messageOf(error));
    return { ok: false, id: itemId, reason: "embedding_failed", message: "تعذر توليد تضمين صالح." };
  }

  try {
    const { data, error } = await service
      .from("knowledge_items")
      .update({ embedding: vector })
      .eq("id", itemId)
      .eq("version", row.version)
      .eq("updated_at", row.updated_at)
      .eq("status", "approved")
      .eq("visibility", "public")
      .select("id")
      .maybeSingle();
    if (error) {
      return { ok: false, id: itemId, reason: "db_error", message: "تعذر حفظ تضمين المعرفة." };
    }
    if (!data) {
      return { ok: false, id: itemId, reason: "not_retrievable", message: "تغيرت حالة العنصر قبل حفظ التضمين." };
    }
    return { ok: true, id: itemId, action: "embedded" };
  } catch (error) {
    console.warn("[kb-embeddings] update failed:", messageOf(error));
    return { ok: false, id: itemId, reason: "db_error", message: "تعذر حفظ تضمين المعرفة." };
  }
}

/** Batch helper for a future cron/backfill; every item retains the same gate. */
export async function ensureKnowledgeItemsEmbeddings(
  service: SupabaseClient,
  ids: string[],
  options: { force?: boolean; maxItems?: number } = {},
): Promise<KnowledgeEmbeddingResult[]> {
  const uniqueIds = [...new Set(ids.filter((id) => typeof id === "string" && id.trim()))].slice(
    0,
    Math.min(Math.max(options.maxItems ?? 20, 1), 50),
  );
  const results: KnowledgeEmbeddingResult[] = [];
  for (const id of uniqueIds) {
    results.push(await ensureKnowledgeItemEmbedding(service, id, options));
  }
  return results;
}
