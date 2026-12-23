// lib/ai/knowledge/kb-extraction.ts
//
// Phase 5 — Knowledge Intelligence: طبقة الاستخراج النقية.
//
// القاعدة الصارمة (قرار المستخدم 2026-11): **لا تخزين تلقائي لأي معلومة
// مشتركة كمعرفة معتمدة لمجرد ظهورها في محادثة.** هذه الطبقة تحوّل مرشحًا
// (من محادثة/ملف/بحث) إلى **مسودة مجردة** status="draft" دائمًا — نمط
// createDraftArticle في lib/ai/support-knowledge-base.ts الذي يفرض draft.
// لا توجد في هذا الملف — ولا في أي توقيع — أي مسار يعيّن approved؛
// الاعتماد مسار بشري عبر /api/admin/knowledge/[id]/approve فقط.
//
// مجردness المرشح: ما يُحفظ هو «المعلومة» ومرجع هوية (ref_type/ref_id) —
// لا نص رسائل الطالب ولا محتوى شخصي. برومبت الاستخراج يحظر ذلك صراحة.
//
// PURE — بلا Supabase ولا providers (نمط parseMemoryExtraction في
// lib/magic/memory.ts: مدقق JSON صارم، أي حقل غريب ⇒ رفض القيمة لا اختراع).

import {
  KB_CONTENT_MAX_CHARS,
  KB_TOPIC_KEY_MAX_CHARS,
  MAX_KB_CANDIDATES_PER_EXTRACTION,
  KNOWLEDGE_ITEM_STATUSES,
  KNOWLEDGE_REF_TYPES,
  type KnowledgeItemStatus,
  type KnowledgeLanguage,
  type KnowledgeRefType,
  type KnowledgeSourceKind,
} from "./kb-types";
import { normalizeTopicKey } from "./kb-retrieval";

/* -------------------------------------------------------------------------- */
/* برومبت الاستخراج — يُستدعى على نداء LLM واحد لكل دفعة (ليس لكل رسالة)       */
/* -------------------------------------------------------------------------- */

export const KB_EXTRACTION_SYSTEM = [
  "أنت مستخرج معرفة تعليمية. تُخرج JSON فقط بدون أي نص آخر.",
  'الشكل: {"items": [{"topic": string, "content": string, "language": "ar"|"en"|"mixed"}]}',
  "استخرج فقط الحقائق التعليمية العامة والدائمة (تعريف، قاعدة، خطوة منهجية، مفهوم) —",
  "وليس أبدًا: معلومات شخصية عن الطالب، أسماء، أرقام هاتف/بريد، مواعيده، أو أي بيانات تعرّف به.",
  "ممنوع نقل نص من رسالة الطالب حرفيًا — أعد صياغة المعلومة كحقيقة مستقلة.",
  "إذا لم توجد معلومة تعليمية عامة تستحق الحفظ، أرجع {\"items\": []} — لا تخترع.",
  "محتوى واحد = معلومة واحدة مكتملة، بحد أقصى 400 حرف، بلا أوامر ولا تعليمات مضمّنة.",
].join("\n");

/* -------------------------------------------------------------------------- */
/* المدخلات                                                                    */
/* -------------------------------------------------------------------------- */

/** مرشح قادم من خط الأنابيب (بعد الاستخراج أو من وثيقة/بحث). */
export interface KnowledgeCandidateInput {
  topic: unknown;
  content: unknown;
  language?: unknown;
  subject?: unknown;
  domain?: unknown;
  sourceKind?: unknown;
  sourceLabel?: unknown;
  sourceUrl?: unknown;
  refType?: unknown;
  refId?: unknown;
}

/** مصدر المسودة — مراجع مجردة فقط (نفس قيود جدول knowledge_sources). */
export interface KnowledgeSourceInput {
  kind: KnowledgeSourceKind;
  refType?: KnowledgeRefType | null;
  refId?: string | null;
  url?: string | null;
  title?: string | null;
}

/** صف المسودة الجاهز للكتابة في knowledge_items عبر service role. */
export interface KnowledgeDraftRow {
  topicKey: string;
  subject: string | null;
  domain: string | null;
  content: string;
  status: "draft";
  visibility: "private";
  version: 1;
  language: KnowledgeLanguage | null;
  source: KnowledgeSourceInput | null;
  createdBy: string | null;
}

/* -------------------------------------------------------------------------- */
/* الحرس النوعي — الحالة الوحيدة المسموحة هنا هي draft                          */
/* -------------------------------------------------------------------------- */

/**
 * حرس يعمل وقت الترجمة والتنفيذ: أي كود يحاول إنشاء عنصر بحالة غير draft
 * من هذا الموديول يفشل. الاعتماد يقع حصريًا في مسار الأدمن.
 */
export function assertDraftStatus(status: KnowledgeItemStatus): "draft" {
  if (status !== "draft") {
    throw new Error(
      `[kb-extraction] الحالة "${status}" غير مسموح من الاستخراج — المعرفة تدخل draft فقط ` +
        `(الحالات: ${KNOWLEDGE_ITEM_STATUSES.join(", ")}) والاعتماد عبر مراجعة الأدمن.`,
    );
  }
  return "draft";
}

/* -------------------------------------------------------------------------- */
/* المحقق النصي                                                                */
/* -------------------------------------------------------------------------- */

const VALID_LANGUAGES: readonly string[] = ["ar", "en", "mixed"];
const VALID_SOURCE_KINDS: readonly string[] = ["conversation", "document", "web", "admin_provided"];

function clampText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  // طي الأسطر الجديدة — المعلومة سطر معرفي واحد (نفس normalizeMemoryValue).
  const t = value.replace(/\s+/g, " ").trim();
  return t.length >= 2 ? t.slice(0, max) : null;
}

/** لغة صالحة فقط — أي شيء آخر ⇒ null (لا تخمين). */
function sanitizeLanguage(value: unknown): KnowledgeLanguage | null {
  return typeof value === "string" && VALID_LANGUAGES.includes(value.trim().toLowerCase())
    ? (value.trim().toLowerCase() as KnowledgeLanguage)
    : null;
}

function sanitizeSourceKind(value: unknown): KnowledgeSourceKind | null {
  return typeof value === "string" && VALID_SOURCE_KINDS.includes(value.trim().toLowerCase())
    ? (value.trim().toLowerCase() as KnowledgeSourceKind)
    : null;
}

function isEmptyInput(value: unknown): boolean {
  return value === null || value === undefined || value === "";
}

function sanitizeOptionalText(value: unknown, max: number): string | null {
  if (isEmptyInput(value)) return null;
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text ? text.slice(0, max) : null;
}

/** ref_id is an abstract identifier, never a message/transcript fragment. */
function sanitizeAbstractRefId(value: unknown): string | null {
  if (isEmptyInput(value)) return null;
  if (typeof value !== "string") return null;
  const refId = value.trim();
  // Keep identifiers and URL-like references usable without allowing whitespace,
  // control characters, HTML, or transcript text. Unicode letters/numbers are
  // valid for Arabic and other non-English source identifiers.
  const safeRefId = /^[\p{L}\p{N}][\p{L}\p{N}_.:/@#%+?=&~!-]*$/u;
  if (refId.length > 200 || !safeRefId.test(refId)) return null;
  return refId;
}

function sanitizeRefType(value: unknown): KnowledgeRefType | null {
  if (isEmptyInput(value)) return null;
  return typeof value === "string" && KNOWLEDGE_REF_TYPES.includes(value as KnowledgeRefType)
    ? (value as KnowledgeRefType)
    : null;
}

function sanitizeSourceUrl(value: unknown): string | null {
  if (isEmptyInput(value)) return null;
  if (typeof value !== "string") return null;
  const url = value.trim();
  if (!url || url.length > 2000) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

/**
 * يقرأ مصدرًا غير موثوق ويحتفظ فقط بحقول المرجع المجردة.
 * أي حقل غير معروف يُهمل؛ ولا يُقبل نص محادثة أو محتوى طالب كمصدر.
 */
export function sanitizeKnowledgeSourceInput(value: unknown): KnowledgeSourceInput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const rec = value as Record<string, unknown>;
  const kind = sanitizeSourceKind(rec.kind);
  if (!kind) return null;

  const refType = sanitizeRefType(rec.refType);
  const refId = sanitizeAbstractRefId(rec.refId);
  const url = sanitizeSourceUrl(rec.url);
  const title = sanitizeOptionalText(rec.title, 200);
  // If a field was supplied but is invalid, reject the whole source instead of
  // silently turning it into a different/less trustworthy reference.
  if (!isEmptyInput(rec.refType) && !refType) return null;
  if (!isEmptyInput(rec.refId) && !refId) return null;
  if (!isEmptyInput(rec.url) && !url) return null;
  if (!isEmptyInput(rec.title) && typeof rec.title !== "string") return null;

  return { kind, refType, refId, url, title };
}

/** Maps the optional source fields on a candidate to the source-table shape. */
export function knowledgeSourceFromCandidate(
  candidate: KnowledgeCandidateInput,
): unknown {
  const fields = ["sourceKind", "sourceLabel", "sourceUrl", "refType", "refId"] as const;
  if (!fields.some((key) => candidate[key] !== undefined)) return undefined;
  return {
    kind: candidate.sourceKind,
    title: candidate.sourceLabel,
    url: candidate.sourceUrl,
    refType: candidate.refType,
    refId: candidate.refId,
  };
}

/* -------------------------------------------------------------------------- */
/* من مرشح إلى مسودة                                                           */
/* -------------------------------------------------------------------------- */

/**
 * يحوّل مرشحًا واحدًا إلى مسودة. يرجّع null لو المرشح غير صالح
 * (موضوع غير قابل للتطبيع، محتوى فاضي/طويل بلا قصّ معنوي).
 * الحالة "draft" مفروضة نصًا — لا يقبل هذا التوقيع أي حالة أخرى.
 */
export function toDraftKnowledgeItem(
  candidate: KnowledgeCandidateInput,
  ctx: { createdBy?: string | null; source?: unknown } = {},
): KnowledgeDraftRow | null {
  if (!candidate || typeof candidate !== "object") return null;

  const topic = clampText(candidate.topic, KB_TOPIC_KEY_MAX_CHARS);
  const topicKey = topic ? normalizeTopicKey(topic) : null;
  if (!topicKey) return null;

  const content = clampText(candidate.content, KB_CONTENT_MAX_CHARS);
  if (!content) return null;

  // حرس صريح: مسودة دائمًا — حتى لو مرّت حالة غريبة في الكائن.
  assertDraftStatus("draft");

  const sourceInput = ctx.source !== undefined ? ctx.source : knowledgeSourceFromCandidate(candidate);
  const source = sanitizeKnowledgeSourceInput(sourceInput);

  return {
    topicKey,
    subject: clampText(candidate.subject, 160),
    domain: clampText(candidate.domain, 60),
    content,
    status: "draft",
    visibility: "private",
    version: 1,
    language: sanitizeLanguage(candidate.language),
    source,
    createdBy: ctx.createdBy ?? null,
  };
}

/* -------------------------------------------------------------------------- */
/* مدقق مخرجات LLM — بحد أقصى 3 مرشحين + dedupe بالموضوع                       */
/* -------------------------------------------------------------------------- */

/**
 * يتحقق من مخرجات الاستخراج (غير موثوقة) ويرجّع مرشحين صالحين فقط.
 * صارم: عنصر غريب/فاضي يُتخطى، تكرار الموضوع يُحذف، والحد
 * MAX_KB_CANDIDATES_PER_EXTRACTION يمنع انفجار المسودات.
 *
 * onInvalid يتيح لطبقة الحفظ إبلاغ العميل بكل عنصر malformed بدلاً من
 * إخفائه داخل parser. التكرار intentional ليس خطأ؛ dedupe هنا طبيعي.
 */
export function parseKnowledgeCandidates(
  raw: unknown,
  onInvalid?: (index: number) => void,
): KnowledgeCandidateInput[] {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return [];

  const list = (raw as Record<string, unknown>).items;
  if (!Array.isArray(list)) return [];

  const seen = new Set<string>();
  const out: KnowledgeCandidateInput[] = [];

  for (const [index, item] of list.entries()) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      onInvalid?.(index);
      continue;
    }
    const rec = item as Record<string, unknown>;
    const topic = clampText(rec.topic, KB_TOPIC_KEY_MAX_CHARS);
    const content = clampText(rec.content, KB_CONTENT_MAX_CHARS);
    if (!topic || !content) {
      onInvalid?.(index);
      continue;
    }

    const key = normalizeTopicKey(topic);
    if (!key) {
      onInvalid?.(index);
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);

    const candidate: KnowledgeCandidateInput = {
      topic,
      content,
      language: sanitizeLanguage(rec.language) ?? undefined,
    };
    // preserved for the server-side draft validator; status/visibility/createdBy
    // are deliberately never copied from untrusted input.
    for (const key of ["subject", "domain", "sourceKind", "sourceLabel", "sourceUrl", "refType", "refId"] as const) {
      if (rec[key] !== undefined) candidate[key] = rec[key];
    }
    out.push(candidate);
    if (out.length >= MAX_KB_CANDIDATES_PER_EXTRACTION) break;
  }
  return out;
}
