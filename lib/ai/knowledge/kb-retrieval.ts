// lib/ai/knowledge/kb-retrieval.ts
//
// Phase 5 — Knowledge Intelligence: طبقة الاسترجاع النقية.
//
// هذا الملف PURE — بلا Supabase ولا Next. الاستدعاء الفعلي لقاعدة البيانات
// يقع في app/api/knowledge/search (service role يفلتر approved في الكود،
// وRLS يحجب العملاء تمامًا عن العناصر غير المعتمدة — انظر ملف الميجراسيون
// db/161-phase5-knowledge-intelligence.sql).
//
// المنطقة التي تدخل فيها المعرفة: Zone 2 داخل untrustedEnvelope — أي أن
// المعرفة المعتمدة نفسها تبقى «مرجعًا لا تعليمات» (نفس هرم الثقة في
// lib/ai/prompt-architecture.ts). null ⇒ لا كتلة (البرومبت يبقى بحجمه).

import {
  KB_BLOCK_MAX_CHARS,
  KB_ITEM_PROMPT_MAX_CHARS,
  MAX_KB_ITEMS_PER_BLOCK,
  KNOWLEDGE_BLOCK_LABEL,
  isRetrievableStatus,
  type ApprovedKnowledgeItem,
  type KnowledgeItemRow,
} from "./kb-types";

/* -------------------------------------------------------------------------- */
/* مفتاح الموضوع المطبّع عربيًا                                                */
/* -------------------------------------------------------------------------- */

/**
 * تطبيع عربي لاستخلاص topic_key — نفس قواعد normalizeArabicTokens في
 * lib/magic/memory.ts (همزات، تاء مربوطة، ياء، تشكيل، ترقيم) حتى يتقاطع
 * موضوع السؤال مع موضوع العنصر. إعادة التنفيذ هنا بدل الاستيراد لتبقى هذه
 * الطبقة standalone (قرار تعديل القواعد مستقبلاً يُطبق في المكانين معًا
 * — الاختبارات تثبت التكافؤ على أمثلة مشتركة).
 */
export function normalizeTopicKey(text: string): string | null {
  const tokens = (text ?? "")
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670]/g, "") // التشكيل
    .replace(/[إأآا]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2)
    .slice(0, 8); // موضوع = حتى 8 كلمات معنوية — لا ملخصات طويلة كمفاتيح

  const key = tokens.join("-").slice(0, 160).replace(/-+$/, "");
  return key.length >= 2 ? key : null;
}

/* -------------------------------------------------------------------------- */
/* بوابة approved فقط — الدفاع العميق                                          */
/* -------------------------------------------------------------------------- */

/**
 * يقبل صفوفًا من أي مصدر (استعلام DB، ذاكرة اختبار) ويرجّع المعتمد فقط.
 * الحالة تُقرأ من الصف نفسه — لا يثق المتصل في فلترة سابقة.
 */
export function filterApprovedItems(rows: KnowledgeItemRow[]): ApprovedKnowledgeItem[] {
  const out: ApprovedKnowledgeItem[] = [];
  for (const row of rows ?? []) {
    if (!row || !isRetrievableStatus(row.status)) continue;
    if (row.visibility !== "public") continue;
    const content = (row.content ?? "").trim();
    if (!content) continue;
    out.push({
      id: row.id,
      topicKey: row.topicKey,
      subject: row.subject ?? null,
      domain: row.domain ?? null,
      content,
      version: typeof row.version === "number" && row.version >= 1 ? row.version : 1,
      language:
        row.language === "ar" || row.language === "en" || row.language === "mixed"
          ? row.language
          : null,
      sourceKind:
        row.primarySource && row.primarySource.kind ? (row.primarySource.kind as ApprovedKnowledgeItem["sourceKind"]) : null,
      sourceLabel: row.primarySource?.title?.trim() || row.primarySource?.url?.trim() || null,
      publishedAt: row.publishedAt ?? null,
    });
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* بناء كتلة Zone 2                                                            */
/* -------------------------------------------------------------------------- */

/** سطر عنصر واحد داخل الكتلة — المحتوى + إسناد المصدر (إلزامي). */
export function formatKnowledgeItem(item: ApprovedKnowledgeItem): string {
  const head = `- [KB ${item.id} • v${item.version}${item.language ? ` • ${item.language}` : ""}] `;
  const body = item.content.slice(0, KB_ITEM_PROMPT_MAX_CHARS);
  const attribution =
    item.sourceKind || item.sourceLabel
      ? ` (المصدر: ${item.sourceKind ?? "غير محدد"}${item.sourceLabel ? ` — ${item.sourceLabel}` : ""})`
      : " (المصدر: غير محدد)";
  return `${head}${body}${attribution}`;
}

/**
 * يبني كتلة «معرفة معتمدة» جاهزة للحقن في Zone 2 عبر MagiclySystemExtras.
 *
 * القواعد:
 *  - يقبل صفوف DB الخام ويُصفّي المعتمد هنا دائمًا (دفاع عميق — المتصل
 *    قد يخطئ في الفلترة).
 *  - سقف 5 عناصر لكل كتلة + سقف طول لكل عنصر + سقف إجمالي للكتلة.
 *  - لا عناصر ⇒ null (لا تُحقن أي كتلة — لا رأس ولا غلاف فارغ).
 */
export function buildKnowledgePromptBlock(
  rows: KnowledgeItemRow[],
  opts: { maxItems?: number } = {},
): { label: string; content: string } | null {
  const approved = filterApprovedItems(rows);
  if (approved.length === 0) return null;

  const maxItems = Math.max(1, Math.min(opts.maxItems ?? MAX_KB_ITEMS_PER_BLOCK, MAX_KB_ITEMS_PER_BLOCK));
  const lines: string[] = [];
  let total = 0;

  for (const item of approved.slice(0, maxItems)) {
    const line = formatKnowledgeItem(item);
    if (total + line.length > KB_BLOCK_MAX_CHARS) break;
    lines.push(line);
    total += line.length;
  }

  if (lines.length === 0) return null;
  return { label: KNOWLEDGE_BLOCK_LABEL, content: lines.join("\n") };
}
