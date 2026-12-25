// lib/files/storage.ts
//
// 📁 ملفات الطالب — Supabase Storage (سيرفر فقط)
//
// كل دالة هنا بتلمس مفتاح الخدمة — ممنوع استيرادها من كومپوننت كلاينت.
//
// ═══ ليه رفع مباشر من المتصفح ═══
// Vercel Functions بيحدّ جسم الطلب بحوالي 4.5 ميجا، فأي ملف PDF محاضرة
// 20 ميجا كان هيقع عند باب الفانكشن. المسار زي ما المحاضرات بتشتغل:
// المتصفح يطلب **تذكرة رفع** (JSON صغير)، يتفتش عليه (نوع/حجم/كوتة)،
// وبعدين يرفع الملف **مباشرة** لـ Supabase Storage بـ presigned PUT.
// الملف عمره ما بيلمس الفانكشن.
//
// ═══ ليه bucket بيتعمل برمجياً ═══
// بدل ما نطلب من حد يشغّل SQL يدوي، أول تذكرة رفع بتتأكد إن الباكيت
// موجود وبتعمله لو مش موجود (idempotent). الباكيت **private** — القراءة
// والكتابة بس عبر روابط موقّعة قصيرة العمر من السيرفر.

import { randomUUID } from "node:crypto";
import { createServiceClient, isServiceKeyConfigured } from "@/lib/supabase/admin";
import {
  MAX_FILE_BYTES,
  fileCategory,
  type FileCategory,
} from "./limits";

// الحدود والفئات مصدرها lib/files/limits.ts (client-safe) — إعادة تصدير
// للحفاظ على الواجهة القديمة لهذه الوحدة.
export { MAX_FILE_BYTES, fileCategory };
export type { FileCategory };

/** اسم الباكيت — بيئة قابلة للتبديل بين staging/production. */
export const FILE_BUCKET = process.env.STUDY_FILES_BUCKET?.trim() || "study-files";

/** عمر رابط الرفع الموقّع: ساعة كافية حتى على نت بطيء. */
export const UPLOAD_URL_TTL_SECONDS = 60 * 60;

/** عمر رابط القراءة/التحميل الموقّع: ساعة. */
export const READ_URL_TTL_SECONDS = 60 * 60;

export class FileStorageError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

function storage() {
  if (!isServiceKeyConfigured()) {
    throw new FileStorageError(
      "STORAGE_NOT_CONFIGURED",
      "تخزين الملفات غير متاح حالياً (مفتاح الخدمة ناقص).",
      503,
    );
  }
  return createServiceClient().storage;
}

function storageFrom() {
  return storage().from(FILE_BUCKET);
}

let bucketReady: Promise<void> | null = null;

/** يتأكد إن الباكيت موجود — أول استدعاء بيعمله لو ناقص، وبعدين يكاش.
 *
 *  ⚠️ بنفحص الوجود **قبل** الإنشاء: Supabase بيفحص حد الحجم قبل فحص
 *  الوجود، فطلب إنشاء بحد أعلى من حد المشروع بيرجّع رسالة غريبة
 *  ("exceeded the maximum allowed size") مع كل instance باردة حتى لو
 *  الباكيت موجود أصلًا. ولما ننشئ فعلاً بننزل في سلّم حدود (1GB → 200MB
 *  → 50MB → بلا حد) — حد المشروع العالمي بيفرض نفسه وقت الرفع. */
export async function ensureFileBucket(): Promise<void> {
  bucketReady ??= (async () => {
    try {
      const listed = await storage().listBuckets();
      if (!listed.error && listed.data?.some((bucket) => bucket.name === FILE_BUCKET)) {
        return; // موجود — مفيش أي إنشاء ولا لوج.
      }
      if (listed.error) {
        console.warn(`files: فحص الباكيتات فشل — ${listed.error.message} — بنكمل للمحاولة.`);
      }
      const MB = 1024 * 1024;
      for (const limit of [1024 * MB, 200 * MB, 50 * MB]) {
        const attempt = await storage().createBucket(FILE_BUCKET, {
          public: false,
          fileSizeLimit: limit,
        });
        if (!attempt.error || /exists/i.test(attempt.error.message)) return;
        console.warn(
          `files: إنشاء الباكيت بحد ${Math.round(limit / MB)}MB فشل — ${attempt.error.message} — بنجرب حد أقل.`
        );
      }
      // آخر احتياطي: بدون حد — حد المشروع العالمي بيتطبق وقت الرفع.
      const withoutLimit = await storage().createBucket(FILE_BUCKET, { public: false });
      if (withoutLimit.error && !/exists/i.test(withoutLimit.error.message)) {
        console.error(`files: فشل إنشاء الباكيت — ${withoutLimit.error.message}`);
      }
    } catch (error) {
      console.error("files: فحص الباكيت فشل", error);
    }
  })();
  return bucketReady;
}

/** مسار الكائن: files/{userId}/yyyy/mm/dd/uuid.ext — مش قابل للتخمين. */
export function buildFilePath(userId: string, filename: string): string {
  const ext = filename.split(".").pop()?.toLowerCase() || "bin";
  const now = new Date();
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(now.getUTCDate()).padStart(2, "0");
  return `${userId}/${yyyy}/${mm}/${dd}/${randomUUID()}.${ext}`;
}

/** تذكرة رفع موقّعة على مسار واحد — بعد فحص النوع والحجم. */
export async function createFileUploadTicket(input: {
  userId: string;
  filename: string;
  size: number;
}): Promise<{ path: string; signedUrl: string; token: string }> {
  const category = fileCategory(input.filename);
  if (!category) {
    throw new FileStorageError(
      "INVALID_FILE_TYPE",
      "نوع الملف غير مدعوم. المسموح: PDF, Word, نص, صور, فيديو, صوت.",
      400,
    );
  }
  if (!Number.isFinite(input.size) || input.size <= 0) {
    throw new FileStorageError("EMPTY_FILE", "الملف فاضي.", 400);
  }
  if (input.size > MAX_FILE_BYTES[category]) {
    const mb = Math.round(MAX_FILE_BYTES[category] / (1024 * 1024));
    throw new FileStorageError(
      "FILE_TOO_LARGE",
      `حجم الملف كبير أوي. أقصى مسموح ${mb} ميجا للملفات دي.`,
      413,
    );
  }

  await ensureFileBucket();
  const path = buildFilePath(input.userId, input.filename);
  const { data, error } = await storageFrom().createSignedUploadUrl(path, { upsert: false });
  if (error || !data?.signedUrl || !data.token) {
    console.error(`files: فشل توليد رابط الرفع — ${error?.message}`);
    throw new FileStorageError(
      "UPLOAD_TICKET_FAILED",
      "مقدرناش نجهّز رفع الملف دلوقتي. حاول تاني.",
      502,
    );
  }
  return { path, signedUrl: data.signedUrl, token: data.token };
}

/** التحقق الحقيقي بعد الرفع: من Supabase نفسها، مش من كلام المتصفح. */
export async function verifyUploadedObject(
  path: string,
): Promise<{ exists: true; size: number } | { exists: false }> {
  const dir = path.split("/").slice(0, -1).join("/");
  const name = path.split("/").at(-1) ?? "";
  const { data, error } = await storageFrom().list(dir, {
    search: name,
    limit: 1,
  });
  if (error) {
    console.error(`files: فشل التحقق من الرفع — ${error.message}`);
    return { exists: false };
  }
  const object = data?.find((entry) => entry.name === name);
  if (!object) return { exists: false };
  return { exists: true, size: object.metadata?.size ?? 0 };
}

/** رابط قراءة/تحميل موقّع لملف واحد. */
export async function readFileUrl(path: string): Promise<string> {
  const { data, error } = await storageFrom()
    .createSignedUrl(path, READ_URL_TTL_SECONDS);
  if (error || !data?.signedUrl) {
    throw new FileStorageError(
      "READ_URL_FAILED",
      "مقدرناش نجهّز رابط فتح الملف. حاول تاني.",
      502,
    );
  }
  return data.signedUrl;
}

/**
 * 📥 تحميل بايتات ملف من التخزين — لمسار الشات بالتذكرة الموقّعة:
 * الملف اترفع مباشرة من جهاز الطالب، والسيرفر بيقراه من هنا بدل ما
 * يستلمه في جسم الطلب (بيتجاوز حد Vercel ~4.5MB).
 */
export async function downloadFileBytes(
  path: string,
  bucket: string = FILE_BUCKET,
): Promise<Uint8Array> {
  const { data, error } = await storage().from(bucket).download(path);
  if (error || !data) {
    throw new FileStorageError(
      "DOWNLOAD_FAILED",
      `فشل قراءة الملف من التخزين — ${error?.message ?? "غير موجود"}`,
      404,
    );
  }
  return new Uint8Array(await data.arrayBuffer());
}

/** حذف كائن من التخزين (best-effort — الحذف هنا مش بيرمي). */
export async function deleteObject(path: string): Promise<void> {
  try {
    await storageFrom().remove([path]);
  } catch (error) {
    console.error(`files: فشل حذف الكائن ${path}`, error);
  }
}

/** رفع مباشر من السيرفر (يستخدمه الـ server action القديم). */
export async function uploadObject(path: string, body: ArrayBuffer | Blob): Promise<void> {
  const { error } = await storageFrom().upload(path, body, {
    upsert: false,
  });
  if (error) {
    throw new FileStorageError(
      "UPLOAD_FAILED",
      `فشل رفع الملف إلى التخزين: ${error.message}`,
      502,
    );
  }
}
