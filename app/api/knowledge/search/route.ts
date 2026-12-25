// app/api/knowledge/search/route.ts
//
// Phase 5 — Knowledge Intelligence: الاسترجاع التطبيقي للمعرفة المعتمدة.
//
// القواعد:
//  - GET فقط، مستخدم مسجّل (requireUser) — الزائر 401.
//  - الاسترجاع server-side: service role يقرأ ويُصفّي status='approved' في
//    الكود — العناصر غير المعتمدة لا تصل لأي عميل (RLS يحجب العملاء عن
//    الجدول كليًا في db/161-phase5-knowledge-intelligence.sql).
//  - الرد يحتوي العناصر المعتمدة + كتلة Zone 2 جاهزة (label/content) تُبنى
//    داخل untrustedEnvelope عبر MagiclySystemExtras.dataBlocks.
//  - لا بيانات إدارية في الرد (مراجعون/معرفات إنشاء) — نفس قاعدة
//    getPublishedArticles في lib/ai/support-knowledge-base.ts.

import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import {
  filterApprovedItems,
  buildKnowledgePromptBlock,
  normalizeTopicKey,
} from "@/lib/ai/knowledge/kb-retrieval";
import type { KnowledgeItemRow } from "@/lib/ai/knowledge/kb-types";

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

export async function GET(req: Request) {
  const { response } = await requireUser("message");
  if (response) return response;

  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 200);
  const subject = (url.searchParams.get("subject") ?? "").trim().slice(0, 160);
  const domain = (url.searchParams.get("domain") ?? "").trim().slice(0, 60);
  const limitRaw = Number.parseInt(url.searchParams.get("limit") ?? "5", 10);
  const limit = Number.isInteger(limitRaw) ? Math.min(Math.max(limitRaw, 1), 10) : 5;

  const service = createServiceClient();

  // الاسترجاع دائمًا مقيد بـ approved في الكود (البوابة الوحيدة)، والترتيب
  // بالأحدث اعتمادًا. المصدر الأساسي يُضمّن في نفس الاستعلام (FK embed).
  let query = service
    .from("knowledge_items")
    .select(
      "id, topic_key, subject, domain, content, status, visibility, version, language, published_at, primary_source:knowledge_sources(kind, title, url)",
    )
    .eq("status", "approved")
    .eq("visibility", "public")
    .order("published_at", { ascending: false })
    .limit(limit);

  const topicKey = q ? normalizeTopicKey(q) : null;
  if (topicKey) query = query.eq("topic_key", topicKey);
  if (subject) query = query.eq("subject", subject);
  if (domain) query = query.eq("domain", domain);

  const { data, error } = await query;
  if (error) {
    return NextResponse.json(
      { error: { message: "تعذر استرجاع المعرفة المعتمدة." } },
      { status: 500 },
    );
  }

  const rows = (data ?? []) as unknown as ItemWithSourceDb[];

  const itemRows: KnowledgeItemRow[] = rows.map((r) => ({
    id: r.id,
    topicKey: r.topic_key ?? "",
    subject: r.subject ?? null,
    domain: r.domain ?? null,
    content: r.content ?? "",
    status: r.status ?? "",
    visibility: r.visibility ?? null,
    version: typeof r.version === "number" ? r.version : 1,
    language: r.language ?? null,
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

  // البوابة تعمل مرة أخيرة هنا (دفاع عميق): filterApprovedItems يصفي أي حالة
  // ليست approved مهما كان مصدر الصفوف.
  const items = filterApprovedItems(itemRows);
  // كتلة Zone 2 تُبنى من الصفوف الخام — المُنشئ يُصفّي approved داخليًا.
  const block = buildKnowledgePromptBlock(itemRows);

  return NextResponse.json({ items, block, count: items.length });
}
