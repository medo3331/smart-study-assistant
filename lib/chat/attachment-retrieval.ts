/**
 * 🔎 Phase 0.5d — استرجاع أجزاء مرفقات المحادثة من الفهرس
 * ═══════════════════════════════════════════════════════════════════
 *
 * العقد (تصميم 0.5 §0 — الفصل الثلاثي):
 *   · الملف الحالي في الطلب ⇒ نص مستخرج مضمّن (سقف 8000 — fast path).
 *   · مرفقات المحادثة السابقة ⇒ **أجزاء مسترجعة من knowledge_base** حسب
 *     السؤال — ملف 500 صفحة لا يعني إرسال 500 صفحة في كل رسالة.
 *   · **العزل الحاسم (شرط 3)**: قائمة المرفقات تُقرأ بفلتر مزدوج
 *     (user_id + conversation_id)، وكل hit يُقبل فقط لو source_id ضمن
 *     مستندات محادثة الطالب — لا مطابقة عناوين ولا تسرب بين المحادثات.
 *   · fail-open: أي فشل ⇒ "" — الشات يكمل بالنص المضمّن فقط.
 *   · مكمّل لـ retrieveStudentSnippets (التي تبحث في materials بالكامل) —
 *     هنا دقة أعلى: chunk لكل صفحة، محصور بمرفقات هذه المحادثة.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { untrustedEnvelope } from "@/lib/ai/prompt-architecture";
import { searchAcademicContent, type RetrievalHit } from "@/lib/ai/ingest/retrieval";
import { getConversationAttachments, type ConversationAttachmentRow } from "./attachments";

export const ATTACHMENT_RETRIEVAL_MAX_CHARS = 12000;

export interface AttachmentRetrievalDeps {
  listAttachments: (
    supabase: SupabaseClient,
    userId: string,
    conversationId: string,
  ) => Promise<ConversationAttachmentRow[]>;
  search: typeof searchAcademicContent;
}

export function makeDefaultDeps(): AttachmentRetrievalDeps {
  return { listAttachments: getConversationAttachments, search: searchAcademicContent };
}

/** تنسيق كتلة الاسترجاع — نقية (قابلة للاختبار) مع سقف إجمالي. */
export function formatAttachmentRetrievalBlock(hits: RetrievalHit[], nameOf: (documentId: string) => string): string {
  if (hits.length === 0) return "";
  const lines = hits.map((hit) => {
    const name = nameOf(hit.documentId ?? "") || hit.sourceName || "مرفق";
    const page = hit.sourcePage ? ` — صفحة ${hit.sourcePage}` : "";
    return `- [${name}${page}] ${hit.snippet.trim()}`;
  });
  const body = lines.join("\n");
  if (!body.trim()) return "";
  const capped =
    body.length > ATTACHMENT_RETRIEVAL_MAX_CHARS
      ? `${body.slice(0, ATTACHMENT_RETRIEVAL_MAX_CHARS)}\n…[أجزاء إضافية متاحة في الفهرس عند الحاجة]`
      : body;
  return [
    untrustedEnvelope("أجزاء مسترجعة من مرفقات هذه المحادثة (من فهرس الصفحات) — بيانات من حساب الطالب"),
    capped,
  ].join("\n");
}

/**
 * كتلة استرجاع مرفقات المحادثة لهذا السؤال — تُمرَّر في context وتُلحق
 * آخر الـ system بعد كتلة المرفق المضمّن (composePromptWithContext).
 */
export async function buildAttachmentRetrievalBlock(
  supabase: SupabaseClient,
  args: { userId: string; conversationId: string; query: string; maxChunks?: number; snippetChars?: number },
  deps: AttachmentRetrievalDeps = makeDefaultDeps(),
): Promise<string> {
  if (!args.userId || !args.conversationId || !args.query.trim()) return "";
  try {
    const attachments = await deps.listAttachments(supabase, args.userId, args.conversationId);
    // المرفقات الجاهزة/الجزئية فقط (فاشل/قيد المعالجة ليس فهرسه موثوقًا بعد).
    const indexed = attachments.filter(
      (a) => (a.status === "ready" || a.status === "partial") && a.document_id,
    );
    const allowed = new Set(indexed.map((a) => String(a.document_id)));
    if (allowed.size === 0) return "";

    const maxChunks = args.maxChunks ?? 6;
    const hits = await deps.search(supabase, args.userId, args.query, {
      scope: "all",
      limit: maxChunks * 2,
      snippetChars: args.snippetChars ?? 1200,
    });
    // 🔒 العزل: hit واحد خارج مستندات المحادثة ⇒ مرفوض (لا مطابقة عناوين).
    const scoped = hits
      .filter((h) => h.documentId !== null && allowed.has(h.documentId))
      .slice(0, maxChunks);
    const nameOf = (documentId: string) =>
      indexed.find((a) => String(a.document_id) === documentId)?.original_name ?? "";
    return formatAttachmentRetrievalBlock(scoped, nameOf);
  } catch {
    return ""; // fail-open — الشات يكمل بلا استرجاع.
  }
}
