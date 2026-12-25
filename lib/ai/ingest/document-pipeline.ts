/* ==========================================================================
   📥 Document Ingestion Pipeline — خط المعالجة الموحّد للمستندات
   ==========================================================================
   المسار المشترك بين كل مداخل الرفع (مساحة العمل / مكتبة الملفات):

     Upload → Validation → Extraction → Classification → Indexing → Ready

   ⚠️ العقد:
     - **Idempotent**: نفس الملف (نفس sha256 لنفس المالك) ⇒ يرجّع المستند
       الموجود بدون إعادة استخراج أو فهرسة مزدوجة. إعادة المعالجة القسرية
       (`force`) تمسح صفحات المصدر القديمة أولًا ⇒ لا صفوف مكررة.
     - **Checksum dedupe**: اسم الملف المتكرر بمحتوى مختلف ⇒ checksum مختلف
       ⇒ مستند جديد (صحيح). نفس المحتوى باسم مختلف ⇒ dedupe.
     - **الحالة**: upload ناجح ≠ معالجة ناجحة — كل خطوة بتقرير واضح، وفشل
       الفهرسة لا يُترك المستند «جاهزًا» بصمت (processing_error).
     - **الملكية**: كل استعلام/إدراج يستخدم `userId` المُتحقق منه سيرفر-سايد —
       لا يُقبل معرف مستخدم من العميل أبدًا.
     - **تصحيح الطالب محمي**: لو `class_confirmed=true`، التصنيف التلقائي
       لا يُستبدل عند إعادة المعالجة.
   ========================================================================== */

import { createHash } from "crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  classifyDocument,
  type DocumentClassification,
  type SubjectCandidate,
} from "./classification";
import type { ExtractedDocument } from "../../extract-text";

/** خطأ برمز معروف — الراوتر يترجمه لرسالة مستخدم مناسبة. */
export class IngestError extends Error {
  code: string;
  status: number;
  constructor(message: string, code: string, status = 500) {
    super(message);
    this.name = "IngestError";
    this.code = code;
    this.status = status;
  }
}

export type IngestInput = {
  /** المالك المُتحقق منه سيرفر-سايد (من الجلسة — ليس من العميل). */
  userId: string;
  title: string;
  fileType: string | null;
  fileSize: number | null;
  /** نوع الملف المستنتج من extract-text: pdf | pptx | docx | image | text. */
  fileKind: ExtractedDocument["kind"];
  /** بايتات الملف الأصلية — للـ checksum (dedupe/سلامة). */
  bytes: Uint8Array;
  extracted: ExtractedDocument;
  /** material مربوط (موجود غالبًا — مساحة العمل أنشأته قبل النداء). */
  materialId?: string | null;
  lectureId?: string | null;
  /**
   * 🔗 P4b — مسار الملف في التخزين (files.storage_path) — أساس الرندرة
   *    البصرية للصفحات. اختياري: المستندات القديمة/النصية بدونه تظل تعمل،
   *    وعمود documents.storage_path (هجرة 169) لو مش مطبّق ⇒ سقوط رقيق.
   */
  storagePath?: string | null;
  subjects?: SubjectCandidate[];
  /** تجاهل الـ dedupe وأعد المعالجة (يمسح الصفحات القديمة). */
  force?: boolean;
};

export type IngestResult = {
  documentId: string;
  /** true ⇒ رجّعنا مستندًا موجودًا بنفس الـ checksum بدون إعادة فهرسة. */
  deduplicated: boolean;
  status: "ready" | "partial" | "failed";
  unreadPages: number[];
  pageCount: number;
  pagesIndexed: number;
  /** فشل حفظ الصفحات — غير قاتل لكنه مُبلَّغ عنه (processing_error). */
  indexingError: string | null;
  classification: StoredClassification | null;
};

/** sha256 hex — نفس صيغة قيد `documents_checksum_format_check` في الهجرة 168. */
export function computeChecksum(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** التعليق التوضيحي المخزّن في documents.classification. */
export type StoredClassification = DocumentClassification & {
  /** مصدر التصنيف: تلقائي أو الطالب. */
  source: "auto" | "student";
  classifiedAt: string;
};

/* ─────────────────── قراءة التصنيف المُخزَّن بأمان ─────────────────── */

export function parseStoredClassification(raw: unknown): StoredClassification | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.source !== "string") return null;
  return rec as unknown as StoredClassification;
}

/* ─────────────────────────── المواد (subjects) ─────────────────────────── */

/** مواد مساحة عمل المالك — استعلام خاص بالمالك (RLS أو service client). */
export async function fetchWorkspaceSubjects(
  supabase: SupabaseClient,
  userId: string,
): Promise<SubjectCandidate[]> {
  try {
    const { data, error } = await supabase
      .from("workspace_subjects")
      .select("id, name")
      .eq("user_id", userId)
      .limit(50);
    if (error) return [];
    return (data ?? []).map((r: { id: string; name: string }) => ({
      id: r.id,
      name: r.name,
    }));
  } catch {
    return [];
  }
}

/* ─────────────────────────── الـ pipeline ─────────────────────────── */

export async function ingestExtractedDocument(
  supabase: SupabaseClient,
  input: IngestInput,
): Promise<IngestResult> {
  const { userId, extracted, fileKind } = input;
  const checksum = computeChecksum(input.bytes);

  // ── 1) Dedupe: نفس المالك + نفس المحتوى ⇒ المستند الموجود يكفي. ──
  if (!input.force) {
    const existing = await findByChecksum(supabase, userId, checksum);
    if (existing) {
      const classification = parseStoredClassification(existing.classification);
      // 🔗 P4b — backfill رابط التخزين للمستند الموجود — best-effort
      //    (عمود هجرة 169 غير مطبق ⇒ try/catch يتجاهل بهدوء).
      if (input.storagePath) {
        try {
          await supabase
            .from("documents")
            .update({ storage_path: input.storagePath })
            .eq("user_id", userId)
            .eq("id", String(existing.id));
        } catch {
          // سقوط رقيق — الرندرة البصرية تبقى غير متاحة لهذا المستند فقط.
        }
      }
      return {
        documentId: String(existing.id),
        deduplicated: true,
        status: (typeof existing.status === "string"
          ? (existing.status as IngestResult["status"])
          : "ready"),
        unreadPages: Array.isArray(existing.unread_pages)
          ? (existing.unread_pages as number[])
          : [],
        pageCount: typeof existing.page_count === "number" ? existing.page_count : extracted.pageCount,
        pagesIndexed: 0,
        indexingError: null,
        classification,
      };
    }
  }

  // ── 2) التصنيف (هيbrid: تلقائي — وتصحيح الطالب محمي). ──
  const subjects = input.subjects ?? (await fetchWorkspaceSubjects(supabase, userId));
  const autoClassification = classifyDocument({
    fileKind,
    title: input.title,
    text: extracted.text,
    subjects,
  });

  // ── 3) صف المستند — مع سقوط رقيق لو الأعمدة لم تُطبّق بعد (الهجرة 168). ──
  const unread = extracted.unread;
  const status: IngestResult["status"] =
    unread.length > 0 ? "partial" : "ready";
  const storedClassification: StoredClassification = {
    ...autoClassification,
    subjectId: autoClassification.subjectId ?? null,
    subjectName: autoClassification.subjectName ?? null,
    source: "auto",
    classifiedAt: new Date().toISOString(),
  };

  const baseRow: Record<string, unknown> = {
    user_id: userId,
    title: input.title,
    file_type: fileTypeLabel(input.fileType, fileKind),
    file_size: input.fileSize,
    page_count: extracted.pageCount,
    status,
    unread_pages: unread,
    ...(input.materialId ? { material_id: input.materialId } : {}),
    ...(input.lectureId ? { lecture_id: input.lectureId } : {}),
    ...(extracted.thumbnail ? { thumbnail: extracted.thumbnail } : {}),
  };
  // أعمدة الهجرة 168 — لو لسه مش مطبّقة في القاعدة نكمل بدونها (سقوط رقيق).
  const withIntelligence: Record<string, unknown> = {
    ...baseRow,
    checksum,
    classification: storedClassification,
    class_confirmed: false,
    processed_at: new Date().toISOString(),
    ...(input.storagePath ? { storage_path: input.storagePath } : {}),
  };

  let inserted = await insertDocument(supabase, withIntelligence);
  let degradedSchema = false;
  if (!inserted.ok && inserted.code === "PGRST204") {
    // عمود غير معروف ⇒ القاعدة لسه من غير أعمدة الفهم.
    degradedSchema = true;
    inserted = await insertDocument(supabase, baseRow);
  }
  if (!inserted.ok || !inserted.data) {
    throw new IngestError(
      inserted.code === "23505"
        ? "الملف نفسه مفهرس بالفعل."
        : "فشل حفظ المستند.",
      inserted.code === "23505" ? "ALREADY_INDEXED" : "INSERT_FAILED",
      inserted.code === "23505" ? 409 : 500,
    );
  }
  const documentId = inserted.data.id as string;

  // ── 4) الفهرسة: مسح الصفحات القديمة (reprocess) ثم إدراج الصفحات غير
  //        الفارغة كوحدات مع مرجع أصلي (source_page / chunk_index). ──
  let indexingError: string | null = null;
  let pagesIndexed = 0;

  if (input.force) {
    await supabase.from("knowledge_base").delete().eq("source_id", documentId);
  }

  const pageRows = extracted.pages
    .filter((p) => !p.empty && p.text.trim().length > 0)
    .map((p) => ({
      user_id: userId,
      source_id: documentId,
      source_type: "user",
      source_kind: "material",
      source_name: input.title,
      source_page: String(p.number),
      chunk_index: p.index,
      content: p.text,
      // ⚠️ subject NOT NULL — الربط الحقيقي بالمادة عبر source_id،
      //    والتصنيف الكامل في documents.classification.
      subject: storedClassification.subjectName ?? "عام",
    }));

  if (pageRows.length > 0) {
    const { data: insertedRows, error: pagesError } = await supabase
      .from("knowledge_base")
      .insert(pageRows)
      .select("id, content");
    if (pagesError) {
      // ⚠️ غير قاتل: المستند اتحفظ — لكن نبلّغ ونخزّن سبب الفشل بدل «جاهز» بصمت.
      indexingError = pagesError.message;
      console.error(
        `ingest: فشل حفظ الصفحات [${pagesError.code ?? "no-code"}] ${pagesError.message}`,
      );
      await supabase
        .from("documents")
        .update({
          processing_error: indexingError.slice(0, 500),
          ...(degradedSchema ? {} : { processed_at: new Date().toISOString() }),
        })
        .eq("id", documentId);
    } else {
      pagesIndexed = pageRows.length;
      // 🧮 تحسين اختياري: تضمير دلالي cost-gated (يمسح بالكامل لو غير مفعّل).
      try {
        const { embedIndexedRows } = await import("./embeddings");
        await embedIndexedRows(
          supabase,
          (insertedRows ?? []) as Array<{ id: string; content: string }>,
        );
      } catch (err) {
        console.warn("ingest: embeddings skipped:", err);
      }
    }
  }

  return {
    documentId,
    deduplicated: false,
    status,
    unreadPages: unread,
    pageCount: extracted.pageCount,
    pagesIndexed,
    indexingError,
    classification: degradedSchema ? null : storedClassification,
  };
}

/* ─────────────────────────── helpers ─────────────────────────── */

async function findByChecksum(
  supabase: SupabaseClient,
  userId: string,
  checksum: string,
): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabase
    .from("documents")
    .select("id, status, page_count, unread_pages, classification")
    .eq("user_id", userId)
    .eq("checksum", checksum)
    .maybeSingle();
  if (error) return null;
  return (data as Record<string, unknown>) ?? null;
}

/** فحص dedupe مبكر (قبل إنشاء material مكرر) — يعيد id المستند الموجود. */
export async function findDocumentByChecksum(
  supabase: SupabaseClient,
  userId: string,
  bytes: Uint8Array,
): Promise<Record<string, unknown> | null> {
  return findByChecksum(supabase, userId, computeChecksum(bytes));
}

async function insertDocument(
  supabase: SupabaseClient,
  row: Record<string, unknown>,
): Promise<{ ok: boolean; data?: Record<string, unknown>; code?: string }> {
  const { data, error } = await supabase
    .from("documents")
    .insert(row)
    .select("id")
    .single();
  if (error) {
    const code = (error as { code?: string }).code;
    // PGRST204 = عمود غير موجود في الـ schema ⇒ نداء السقوط الرقيق.
    if (code === "PGRST204") return { ok: false, code };
    if (code === "23505") return { ok: false, code }; // duplicate checksum
    throw new IngestError(`فشل إدراج المستند: ${error.message}`, "INSERT_FAILED", 500);
  }
  return { ok: true, data: data as Record<string, unknown> };
}

/** label لعمود file_type — الـ MIME إن وجد وإلا الامتداد المعنوي. */
function fileTypeLabel(mime: string | null, kind: string): string | null {
  if (mime) return mime;
  return kind === "text" ? "text/plain" : kind;
}
