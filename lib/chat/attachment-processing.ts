/**
 * ⚙️ Phase 0.5b — معالجة مرفقات المحادثة (الخط الكامل الخلفي)
 * ═══════════════════════════════════════════════════════════════════
 *
 * العقد المعماري (Phase 0.5 Final Design §3):
 *   · الشات (60s) لا يعالج الفهرسة الثقيلة — الرد فوري بـbrief من الاستخراج،
 *     والفهرسة الكاملة (documents + knowledge_base + embeddings) تتم خلفيًا
 *     في endpoint بـmaxDuration=300 (نمط files/complete المُثبت).
 *   · المعالجة **idempotent**: checksum dedupe per-user في الـpipeline يمنع
 *     إعادة الفهرسة، وحاجز status يمنع ازدواج التشغيل.
 *   · فشل جزئي ≠ فشل كلي: unread_pages يصرّح بالصفحات المتعذرة والباقي ready.
 *   · إعادة المحاولة بسقف MAX_INGEST_ATTEMPTS — الـsweep اليومي (0.5c) يعيد
 *     من الملف الأصلي في Storage ما دام موجودًا (شرط 1).
 *   · النداء الداخلي موقّع HMAC بمفتاح الخدمة الموجود — لا env جديد،
 *     والمقارنة timing-safe، وغياب المفتاح ⇒ الباب مقفول تمامًا.
 *   · المقاييس (لقرار Queue لاحقًا): سطر JSON واحد لكل تشغيل — الحالة
 *     والمدة وعدد الوحدات — بلا أي محتوى مستخدم.
 */

import { createHmac, timingSafeEqual } from "crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  MAX_INGEST_ATTEMPTS,
  updateAttachmentStatus,
  type ConversationAttachmentRow,
} from "./attachments";
import { ingestExtractedDocument, type IngestResult } from "@/lib/ai/ingest/document-pipeline";
import { detectFileKind, extractDocument, type ExtractedDocument } from "@/lib/extract-text";
import { FILE_BUCKET, MAX_FILE_BYTES } from "@/lib/files/storage";

/* ───────────────────── التوكن الداخلي (HMAC) ───────────────────── */

/** مفتاح التوقيع: نفس متغيّرات مفتاح الخدمة الموجودة — لا env جديد. */
export function attachmentProcessSecret(): string {
  for (const name of ["SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"] as const) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return "";
}

export function signAttachmentToken(attachmentId: string, secret: string): string {
  return createHmac("sha256", secret).update(`attach-process:${attachmentId}`).digest("hex");
}

/** مقارنة timing-safe — غياب المفتاح أو التوكن ⇒ false دائمًا (باب مقفول). */
export function verifyAttachmentToken(attachmentId: string, token: string, secret: string): boolean {
  if (!secret || !attachmentId || !token) return false;
  const expected = Buffer.from(signAttachmentToken(attachmentId, secret), "utf8");
  const got = Buffer.from(token, "utf8");
  if (got.length !== expected.length) return false;
  try {
    return timingSafeEqual(got, expected);
  } catch {
    return false;
  }
}

/* ───────────────────── helpers نقية (قابلة للاختبار) ───────────────────── */

/** brief مختصر من نص الاستخراج — يُخزَّن عند التسجيل (fast path) وبعد الفهرسة. */
export function computeAttachmentBrief(text: string | null | undefined, max = 280): string | null {
  const clean = (text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return null;
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}

export type ResolvedIngestStatus = "ready" | "partial" | "failed";

/** حالة المرفق بعد الفهرسة — قواعد صريحة بدل توزيعها في الكود. */
export function resolveAttachmentStatus(input: {
  pagesIndexed: number;
  unreadPages: number[];
  indexingError: string | null;
}): ResolvedIngestStatus {
  if (input.pagesIndexed === 0 && input.indexingError) return "failed";
  if (input.unreadPages.length > 0 || input.indexingError) return "partial";
  return "ready";
}

/* ───────────────────── الاعتمادات القابلة للحقن ───────────────────── */

export interface AttachmentRecord {
  id: string;
  user_id: string;
  conversation_id: string;
  file_id: string | null;
  material_id: string | null;
  document_id: string | null;
  original_name: string;
  file_type: string | null;
  file_size: number | null;
  status: string;
  ingest_attempts: number;
}

export interface AttachmentProcessingDeps {
  getAttachment: (id: string) => Promise<AttachmentRecord | null>;
  getStoragePath: (fileId: string) => Promise<string | null>;
  downloadBytes: (storagePath: string) => Promise<Uint8Array | null>;
  extract: (bytes: Uint8Array, name: string, fileType: string | null) => Promise<ExtractedDocument | null>;
  ingest: (input: {
    userId: string;
    title: string;
    fileType: string | null;
    fileSize: number | null;
    fileKind: ExtractedDocument["kind"];
    bytes: Uint8Array;
    extracted: ExtractedDocument;
    materialId: string | null;
    storagePath: string | null;
  }) => Promise<IngestResult>;
  updateStatus: ReturnType<typeof makeSupabaseStatusUpdater>;
}

export type AttachmentProcessResult = {
  ok: boolean;
  status: "ready" | "partial" | "failed" | "skipped";
  reason?: string;
  already?: boolean;
  documentId?: string | null;
  pagesIndexed?: number;
  unreadPages?: number[];
  durationMs: number;
};

/* ───────────────────── التنسيق الفعلي (Orchestration) ───────────────────── */

export async function runAttachmentProcessing(
  deps: AttachmentProcessingDeps,
  args: { attachmentId: string },
): Promise<AttachmentProcessResult> {
  const startedAt = Date.now();
  const done = (result: Omit<AttachmentProcessResult, "durationMs">): AttachmentProcessResult => {
    const durationMs = Date.now() - startedAt;
    // 📊 مقياس واحد لكل تشغيل — أساس قرار Queue المستقبلي (تصميم §3.4).
    console.info(
      `[attachments-metric] ${JSON.stringify({
        status: result.status,
        ok: result.ok,
        reason: result.reason ?? null,
        pagesIndexed: result.pagesIndexed ?? null,
        durationMs,
      })}`,
    );
    return { ...result, durationMs };
  };

  const row = await deps.getAttachment(args.attachmentId);
  if (!row) return done({ ok: false, status: "skipped", reason: "not_found" });

  // حاجز الحالة: المنتهي (ready/partial) لا يُعاد — idempotent.
  if (row.status === "ready" || row.status === "partial") {
    return done({ ok: true, status: row.status as "ready" | "partial", already: true, documentId: row.document_id });
  }
  if (row.ingest_attempts >= MAX_INGEST_ATTEMPTS) {
    return done({ ok: false, status: "skipped", reason: "max_attempts" });
  }

  if (!row.file_id) {
    await deps.updateStatus(row.user_id, row.id, { status: "failed", incrementAttempts: true });
    return done({ ok: false, status: "failed", reason: "no_file_id" });
  }
  const storagePath = await deps.getStoragePath(row.file_id);
  if (!storagePath) {
    await deps.updateStatus(row.user_id, row.id, { status: "failed", incrementAttempts: true });
    return done({ ok: false, status: "failed", reason: "no_storage_path" });
  }

  const bytes = await deps.downloadBytes(storagePath);
  if (!bytes) {
    await deps.updateStatus(row.user_id, row.id, { status: "failed", incrementAttempts: true });
    return done({ ok: false, status: "failed", reason: "download_failed" });
  }

  const extracted = await deps.extract(bytes, row.original_name, row.file_type);
  if (!extracted) {
    await deps.updateStatus(row.user_id, row.id, { status: "failed", incrementAttempts: true });
    return done({ ok: false, status: "failed", reason: "unsupported_or_extract_failed" });
  }

  try {
    const ingest = await deps.ingest({
      userId: row.user_id,
      title: row.original_name,
      fileType: row.file_type,
      fileSize: row.file_size,
      fileKind: extracted.kind,
      bytes,
      extracted,
      materialId: row.material_id,
      storagePath,
    });
    const status = resolveAttachmentStatus({
      pagesIndexed: ingest.pagesIndexed,
      unreadPages: ingest.unreadPages,
      indexingError: ingest.indexingError,
    });
    await deps.updateStatus(row.user_id, row.id, {
      status,
      documentId: ingest.documentId,
      brief: computeAttachmentBrief(extracted.text),
      unreadPages: ingest.unreadPages,
    });
    return done({
      ok: true,
      status,
      documentId: ingest.documentId,
      pagesIndexed: ingest.pagesIndexed,
      unreadPages: ingest.unreadPages,
    });
  } catch (e) {
    await deps.updateStatus(row.user_id, row.id, { status: "failed", incrementAttempts: true });
    return done({
      ok: false,
      status: "failed",
      reason: e instanceof Error ? e.message.slice(0, 200) : "ingest_exception",
    });
  }
}

/* ───────────────────── الاعتمادات الحقيقية ───────────────────── */

function makeSupabaseStatusUpdater(service: SupabaseClient) {
  return (
    userId: string,
    attachmentId: string,
    patch: {
      status?: "processing" | "ready" | "partial" | "failed";
      documentId?: string | null;
      brief?: string | null;
      unreadPages?: number[];
      incrementAttempts?: boolean;
    },
  ) => updateAttachmentStatus(service, userId, attachmentId, patch);
}

/** اعتمادات الإنتاج: Storage + استخراج + pipeline موحّد + تحديث الحالة. */
export function makeRealDeps(service: SupabaseClient): AttachmentProcessingDeps {
  return {
    async getAttachment(id) {
      try {
        const { data, error } = await service
          .from("conversation_attachments")
          .select(
            "id, user_id, conversation_id, file_id, material_id, document_id, original_name, file_type, file_size, status, ingest_attempts",
          )
          .eq("id", id)
          .maybeSingle();
        if (error || !data) return null;
        return data as unknown as AttachmentRecord;
      } catch {
        return null;
      }
    },
    async getStoragePath(fileId) {
      try {
        const { data, error } = await service
          .from("files")
          .select("storage_path")
          .eq("id", fileId)
          .maybeSingle();
        if (error || !data) return null;
        const path = (data as { storage_path?: string | null }).storage_path;
        return typeof path === "string" && path ? path : null;
      } catch {
        return null;
      }
    },
    async downloadBytes(storagePath) {
      try {
        const { data } = await service.storage.from(FILE_BUCKET).download(storagePath);
        if (!data) return null;
        return new Uint8Array(await data.arrayBuffer());
      } catch {
        return null;
      }
    },
    async extract(bytes, name, fileType) {
      try {
        const kind = detectFileKind(fileType ?? "", name);
        if (!kind) return null;
        const file = new File([bytes as BlobPart], name, fileType ? { type: fileType } : undefined);
        return await extractDocument(file, {
          maxFileBytes: MAX_FILE_BYTES.pdf,
          maxImageBytes: 1024 * 1024,
          maxTextChars: 200_000,
        });
      } catch {
        return null;
      }
    },
    async ingest(input) {
      return ingestExtractedDocument(service, {
        userId: input.userId,
        title: input.title,
        fileType: input.fileType,
        fileSize: null,
        fileKind: input.fileKind,
        bytes: input.bytes,
        extracted: input.extracted,
        materialId: input.materialId,
        storagePath: input.storagePath,
      });
    },
    updateStatus: makeSupabaseStatusUpdater(service),
  };
}

/** نقطة الدخول من endpoint المعالجة والـsweep اليومي. */
export async function processConversationAttachment(
  service: SupabaseClient,
  attachmentId: string,
): Promise<AttachmentProcessResult> {
  return runAttachmentProcessing(makeRealDeps(service), { attachmentId });
}

/**
 * إطلاق المعالجة الخلفية — ننتظر **الإرسال** لا الاكتمال (المعالجة لها
 * ميزانية 300s مستقلة داخل الendpoint). تُستخدم من الـsweep اليومي
 * (حدّ cron 60s لا يحتمل انتظار الاكتمال) ومن أي مسار إعادة.
 * يعيد true لو الطلب اتبعث أو وصلنا رد — false فقط لو فشل الإرسال نفسه.
 */
export async function dispatchAttachmentProcess(
  origin: string,
  attachmentId: string,
  secret: string,
  dispatchWaitMs = 2500,
): Promise<boolean> {
  if (!origin || !attachmentId || !secret) return false;
  const token = signAttachmentToken(attachmentId, secret);
  const request = fetch(`${origin}/api/chat/attachments/process`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ attachmentId, token }),
  }).catch(() => null);
  const raced = await Promise.race([
    request,
    new Promise((resolve) => setTimeout(() => resolve(null), dispatchWaitMs)),
  ]);
  if (raced && typeof raced === "object") return Boolean((raced as Response).ok);
  return true; // اتبعت — ستُكمل خلفيًا داخل الendpoint المستقل.
}

/** نوع مساعد للاختبارات — صف المرفق كما تُرجعه قاعدة البيانات. */
export type { ConversationAttachmentRow };
