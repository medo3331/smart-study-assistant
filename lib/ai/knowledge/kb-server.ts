// lib/ai/knowledge/kb-server.ts
//
// Phase 5 (دمج Phase 3 — نقطة الدمج «كتلة المعرفة المعتمدة»):
// الاسترجاع السيرفري للمعرفة المعتمدة على نمط app/api/knowledge/search/route.ts.
//
// العقود:
//  - status='approved' داخل الاستعلام نفسه (البوابة الأولى) — و
//    buildKnowledgePromptBlock يُصفّي المعتمد مجددًا (دفاع عميق — البوابة الأخيرة).
//  - عميل الخدمة (service role) فقط — الجداول محجوبة عن العملاء تمامًا
//    (RLS/REVOKE — db/162-phase5-knowledge-intelligence.sql).
//  - لا نتائج أو أي خطأ ⇒ null (try/catch + warn — non-blocking: الاستدعاء
//    لا يكسر الشات أبدًا — فلسفة null ⇒ لا شيء).
//  - الكتلة الناتجة كتلة Zone 2 (label/content) — تدخل dataBlocks داخل
//    untrustedEnvelope في التجميع الموحد ولا تُلصق بعده أبدًا.
//  - لا مجال ⇒ لا استدعاء إطلاقًا (يتحقق المتصل قبل الاستدعاء؛ دفاع إضافي هنا).

import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/admin";
import { embedTexts, embeddingsEnabled } from "../ingest/embeddings";
import { buildKnowledgePromptBlock } from "./kb-retrieval";
import { MAX_KB_ITEMS_PER_BLOCK, type KnowledgeItemRow } from "./kb-types";

interface ItemWithSourceDb {
  id: string;
  topic_key: string;
  subject: string | null;
  domain: string | null;
  content: string;
  status: string;
  visibility?: string | null;
  version: number;
  language: string | null;
  published_at: string | null;
  primary_source: { kind: string; title: string | null; url: string | null } | null;
}

function toKnowledgeItemRows(rows: ItemWithSourceDb[]): KnowledgeItemRow[] {
  return rows.map((r) => ({
    id: r.id,
    topicKey: r.topic_key ?? "",
    subject: r.subject ?? null,
    domain: r.domain ?? null,
    content: r.content ?? "",
    status: r.status ?? "",
    visibility: r.visibility ?? null,
    version: typeof r.version === "number" ? r.version : 1,
    language: r.language === "ar" || r.language === "en" || r.language === "mixed" ? r.language : null,
    primarySource: r.primary_source
      ? {
          id: r.id,
          kind: r.primary_source.kind,
          refType: null,
          refId: null,
          url: r.primary_source.url,
          title: r.primary_source.title,
        }
      : null,
    publishedAt: r.published_at ?? null,
  }));
}

export interface RetrieveApprovedKnowledgeOpts {
  /** معرف المجال المحسوم سيرفريًا (adaptive.domain / detectDomain) — إلزامي. */
  domain: string;
  /** نص اختياري لتفعيل Semantic Retrieval مع fallback نصي. */
  query?: string;
  /** فلتر مادة اختياري. */
  subject?: string;
  /** أقصى عدد عناصر — افتراضي 5 ومقيّد بسقف MAX_KB_ITEMS_PER_BLOCK. */
  limit?: number;
  /** حقن عميل الخدمة للاختبارات — الافتراضي createServiceClient(). */
  service?: SupabaseClient;
}

/**
 * كتلة «معرفة معتمدة» جاهزة كـ dataBlock (Zone 2) لمجال محسوم — أو null.
 * لا تُلقي أبدًا: أي خطأ DB/بناء ⇒ null + warn (non-blocking).
 */
export async function retrieveApprovedKnowledgeBlock(
  opts: RetrieveApprovedKnowledgeOpts,
): Promise<{ label: string; content: string } | null> {
  const domain = (opts.domain ?? "").trim().slice(0, 60);
  if (!domain) return null;
  const limit = Math.min(Math.max(opts.limit ?? MAX_KB_ITEMS_PER_BLOCK, 1), MAX_KB_ITEMS_PER_BLOCK);
  const subject = opts.subject?.trim().slice(0, 160) || null;

  try {
    const service = opts.service ?? createServiceClient();

    const query = opts.query?.trim();
    if (query && embeddingsEnabled()) {
      try {
        const embedded = await embedTexts([query]);
        const vector = embedded?.vectors[0];
        if (vector) {
          const { data, error } = await service.rpc("match_knowledge_items", {
            query_embedding: vector,
            match_count: limit,
            filter_domain: domain,
            filter_subject: subject,
          });
          if (error) {
            console.warn("[kb-server] semantic knowledge query failed; using keyword fallback:", error.message);
          } else if (Array.isArray(data) && data.length > 0) {
            const rows = (data as unknown as ItemWithSourceDb[]).filter(
              (row) => row.domain === domain && (!subject || row.subject === subject),
            );
            // A semantic RPC can return rows that the final visibility/status
            // gate rejects. In that case, use the safe keyword path rather than
            // returning null and hiding available approved content.
            const block = buildKnowledgePromptBlock(toKnowledgeItemRows(rows), { maxItems: limit });
            if (block) return block;
          }
        }
      } catch (semanticError) {
        console.warn("[kb-server] semantic retrieval unavailable; using keyword fallback:", semanticError);
      }
    }

    // الاسترجاع دائمًا مقيد بـ approved في الاستعلام نفسه (نفس نمط
    // app/api/knowledge/search/route.ts) والترتيب بالأحدث اعتمادًا.
    let keywordQuery = service
      .from("knowledge_items")
      .select(
        "id, topic_key, subject, domain, content, status, visibility, version, language, published_at, primary_source:knowledge_sources(kind, title, url)",
      )
      .eq("status", "approved")
      .eq("visibility", "public")
      .eq("domain", domain);
    if (subject) keywordQuery = keywordQuery.eq("subject", subject);
    const { data, error } = await keywordQuery
      .order("published_at", { ascending: false })
      .limit(limit);

    if (error) {
      console.warn("[kb-server] approved knowledge query failed (non-blocking):", error.message);
      return null;
    }

    const rows = (data ?? []) as unknown as ItemWithSourceDb[];
    const itemRows = toKnowledgeItemRows(rows);

    // البوابة الأخيرة: buildKnowledgePromptBlock يُصفّي approved داخليًا
    // ويبني الكتلة بسقوفها (5 عناصر / طول العنصر / طول الكتلة) — لا عناصر ⇒ null.
    return buildKnowledgePromptBlock(itemRows, { maxItems: limit });
  } catch (e) {
    console.warn("[kb-server] approved knowledge block failed (non-blocking):", e);
    return null;
  }
}
