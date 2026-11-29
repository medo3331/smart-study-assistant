/* ==========================================================================
   🧹 تنظيف ملفات المحاضرات اليتيمة — lib/ai/upload-cleanup.ts
   ══════════════════════════════════════════════════════════════════════════

   **سيرفر بس** (service client). بيشتغل من الـ cron اليومي.

   ═══ ليه ده بديل قاعدة الـ lifecycle ═══
   قديمًا كان التوصية في `db/13-lecture-uploads-bucket.sql` إن تتضاف قاعدة
   في Supabase Dashboard تمسح كل ملف أقدم من 24 ساعة. بعد ما بقى ملف
   التسجيل هو نفسه المطلوب (استوديو المحاضرة بيقرأ منه — شوف
   `/api/lectures/[id]/audio`)، القاعدة الزمنية بقت **خطيرة**: هتمسح
   تسجيلات الطلاب الشغالة.

   البديل هنا أدق: بيمسح بس الملف اللي **مفيش أي صف في `public.lectures`
   بيشاور عليه** (رفع زائر بلا جلسة، أو حفظ فشل) **وبعد عمر معقول**
   (ORPHAN_MIN_AGE_HOURS — نفس هامش الـ 24 ساعة القديم + مهلة).
   الملف المرتبط بمحاضرة محفوظة **مايتمسش أبدًا** مهما قدم.

   ═══ ليه بمشي على مجلدات الأيام ═══
   المسارات متولّدة في `buildObjectPath` بصيغة `yyyy/mm/dd/<uuid>.<ext>` —
   فمجلد اليوم هو filter طبيعي بدل مسح الباكيت كله كل تشغيل.
   ====================================================================== */

import type { SupabaseClient } from "@supabase/supabase-js";

import { LECTURE_UPLOAD_BUCKET } from "./transcription-storage";

/** عمر اليتيم الأدنى قبل الحذف. 48 ساعة: يغطي مهلة «حاول تاني»
 *  بتاعة الطالب بعد فشل حفظ، وهو أطول من الـ 24 ساعة القديمة بهامش. */
export const ORPHAN_MIN_AGE_HOURS = 48;

/** عدد مجلدات الأيام اللي بنمشي عليها كل تشغيل (الأحدث أولًا). */
export const DAY_FOLDERS_TO_SCAN = 7;

/** حاصل ضرب الدوال النقية — بيتختبَر من غير شبكة. */
export function pickOrphanPaths(
  objects: Array<{ path: string; createdAtMs: number | null }>,
  referencedPaths: ReadonlySet<string>,
  nowMs: number,
): string[] {
  const cutoff = nowMs - ORPHAN_MIN_AGE_HOURS * 60 * 60 * 1000;
  return objects
    .filter((o) => !referencedPaths.has(o.path))
    .filter((o) => o.createdAtMs !== null && o.createdAtMs < cutoff)
    .map((o) => o.path);
}

/** مجلدات الأيام السبعة الأخيرة بتوقيت UTC — بنفس صيغة `buildObjectPath`. */
export function recentDayFolders(now: Date, count = DAY_FOLDERS_TO_SCAN): string[] {
  const folders: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(d.getUTCDate()).padStart(2, "0");
    folders.push(`${yyyy}/${mm}/${dd}`);
  }
  return folders;
}

export type OrphanCleanupResult = {
  scanned: number;
  deleted: number;
  errors: string[];
};

/**
 * يمسح ملفات الرفع اليتيمة من باكيت المحاضرات.
 * `supabase` هنا لازم يكون **service client** — القراءة من `lectures`
 * بتنادي بدون RLS عشان نشوف أي مسار مهما كان صاحبه.
 */
export async function cleanupOrphanLectureUploads(
  supabase: SupabaseClient,
): Promise<OrphanCleanupResult> {
  const errors: string[] = [];
  let scanned = 0;
  let deleted = 0;

  const storage = supabase.storage.from(LECTURE_UPLOAD_BUCKET);
  const nowMs = Date.now();

  for (const folder of recentDayFolders(new Date(nowMs))) {
    const { data: objects, error } = await storage.list(folder, { limit: 1000 });
    if (error) {
      // المجلد الفاضي بيرجع خطأ؟ لأ — بيرجع مصفوفة فاضية. أي خطأ هنا
      // حقيقي (باكيت مش موجود/صلاحيات) فنسجّله ونكمل الباقي.
      errors.push(`list ${folder}: ${error.message}`);
      continue;
    }
    if (!objects || objects.length === 0) continue;
    scanned += objects.length;

    const paths = objects.map((o) => `${folder}/${o.name}`);
    const { data: referenced, error: refError } = await supabase
      .from("lectures")
      .select("storage_path")
      .in("storage_path", paths);
    if (refError) {
      errors.push(`lectures in (${paths.length} paths): ${refError.message}`);
      continue;
    }
    const referencedPaths = new Set((referenced ?? []).map((r) => r.storage_path as string));

    const orphans = pickOrphanPaths(
      objects.map((o) => ({
        path: `${folder}/${o.name}`,
        // FileObject القديم بيحمّل التوقيت في `created_at` ISO — لو مش
        // موجود نعتبره قديم كفاية (null → مش بيمسح؛ آمن أكثر).
        createdAtMs: o.created_at ? Date.parse(o.created_at) : null,
      })),
      referencedPaths,
      nowMs,
    );
    if (orphans.length === 0) continue;

    const { error: removeError } = await storage.remove(orphans);
    if (removeError) {
      errors.push(`remove ${folder}: ${removeError.message}`);
      continue;
    }
    deleted += orphans.length;
  }

  return { scanned, deleted, errors };
}
