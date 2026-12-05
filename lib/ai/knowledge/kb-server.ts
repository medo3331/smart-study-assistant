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
import { buildKnowledgePromptBlock } from "./kb-retrieval";
import { MAX_KB_ITEMS_PER_BLOCK, type KnowledgeItemRow } from "./kb-types";

interface ItemWithSourceDb {
  id: string;
  topic_key: string;
  subject: string | null;
  domain: string | null;
  content: string;
  status: string;
  version: number;
  language: string | null;
  published_at: string | null;
  primary_source: { kind: string; title: string | null; url: string | null } | null;
}

export interface RetrieveApprovedKnowledgeOpts {
  /** معرف المجال المحسوم سيرفريًا (adaptive.domain / detectDomain) — إلزامي. */
  domain: string;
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

  try {
    const service = opts.service ?? createServiceClient();
    // الاسترجاع دائمًا مقيد بـ approved في الاستعلام نفسه (نفس نمط
    // app/api/knowledge/search/route.ts) والترتيب بالأحدث اعتمادًا.
    const { data, error } = await service
      .from("knowledge_items")
      .select(
        "id, topic_key, subject, domain, content, status, version, language, published_at, primary_source:knowledge_sources(kind, title, url)",
      )
      .eq("status", "approved")
      .eq("domain", domain)
      .order("published_at", { ascending: false })
      .limit(limit);

    if (error) {
      console.warn("[kb-server] approved knowledge query failed (non-blocking):", error.message);
      return null;
    }

    const rows = (data ?? []) as unknown as ItemWithSourceDb[];
    const itemRows: KnowledgeItemRow[] = rows.map((r) => ({
      id: r.id,
      topicKey: r.topic_key ?? "",
      subject: r.subject ?? null,
      domain: r.domain ?? null,
      content: r.content ?? "",
      status: r.status ?? "",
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

    // البوابة الأخيرة: buildKnowledgePromptBlock يُصفّي approved داخليًا
    // ويبني الكتلة بسقوفها (5 عناصر / طول العنصر / طول الكتلة) — لا عناصر ⇒ null.
    return buildKnowledgePromptBlock(itemRows, { maxItems: limit });
  } catch (e) {
    console.warn("[kb-server] approved knowledge block failed (non-blocking):", e);
    return null;
  }
}
