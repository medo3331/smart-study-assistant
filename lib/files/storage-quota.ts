/**
 * 💾 حصة التخزين الإجمالية لملفات مساحة العمل — حسب الباقة + سقف فيزيائي
 * ═══════════════════════════════════════════════════════════════════════
 *
 * ليه؟ مرفقات الشات ليها حصص (attachment-quota)، لكن ملفات مساحة العمل
 * (باكت files — PDF 100MB / فيديو حتى 1GB للملف) كانت **بدون أي حد
 * إجمالي**: طالب واحد يقدر نظريًا يرفع مئات الجيجابايت. دي الحصة اللي
 * بتخلي أرقام الباقات حقيقية مش شكلية.
 *
 * العقد:
 *   · الحصص **سقوف مش حجز** — بنجمع الحجم الفعلي من `files` (stage='ready')
 *     ونقارنه بالسقف. الصفوف اللي لسه 'uploading' مش بتتحسب — `complete`
 *     بيعيد الفحص بالحجم الحقيقي من التخزين قبل التفعيل.
 *   · فيديو له حصة منفصلة أصغر — هو أكبر مصدر خطر تكلفة (ملف واحد كان
 *     مسموح لغاية 1GB).
 *   · 🧱 سقف فيزيائي إجمالي (كل المستخدمين) من `STORAGE_PHYSICAL_CAP_GB`
 *     — لازم يكون ≤ مساحة خطة Supabase الفعلية. غايب/صفر ⇒ معطّل.
 *   · fail-open محافظ: فشل العدّ ⇒ سماح مع تسجيل تحذير (زي attachment-quota)
 *     — العدّ مش سبب لكسر الرفع، والحماية الأساسية حدود الملف الواحد.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveServiceTier } from "@/lib/ai/service-registry";

export type WorkspaceQuotaDecision =
  | { allowed: true; usedBytes: number; capBytes: number }
  | { allowed: false; reason: string; usedBytes: number; capBytes: number };

/** سقف التخزين الإجمالي الأساسي لكل مستخدم — بيتضاعف بالباقة. */
const BASE_TOTAL_BYTES = 2 * 1024 * 1024 * 1024; // 2GB
const TIER_TOTAL_MULTIPLIERS = {
  free: 1,
  basic: 3,
  pro: 10,
  ultra: 25,
} as const;

/** حصة الفيديو المنفصلة — سقف صريح أصغر من الإجمالي (مصدر خطر التكلفة). */
const TIER_VIDEO_TOTAL_BYTES = {
  free: 200 * 1024 * 1024, // 200MB
  basic: 500 * 1024 * 1024, // 500MB
  pro: 1024 * 1024 * 1024, // 1GB
  ultra: 2 * 1024 * 1024 * 1024, // 2GB
} as const;

const PAGE_SIZE = 1000;

/** السقف الفيزيائي الإجمالي (GB) من env — 0/غايب/غير صالح ⇒ معطّل. */
export function physicalStorageCapBytes(): number {
  const gb = Number(process.env.STORAGE_PHYSICAL_CAP_GB);
  return Number.isFinite(gb) && gb > 0 ? Math.floor(gb * 1024 * 1024 * 1024) : 0;
}

function formatGb(bytes: number): string {
  const gb = bytes / (1024 * 1024 * 1024);
  return gb >= 1 ? `${gb % 1 === 0 ? gb : gb.toFixed(1)} جيجا` : `${Math.round(bytes / (1024 * 1024))} ميجا`;
}

/**
 * جمع بايتات الملفات (stage='ready') مع خروج مبكر لو عدّينا فوق حد —
 * صفحات 1000 صف. فشل أي صفحة ⇒ رمي (النداء بيعمل fail-open).
 */
async function sumFileBytes(
  supabase: SupabaseClient,
  opts: { userId?: string; fileType?: string },
  earlyExitOver?: number,
): Promise<number> {
  let sum = 0;
  for (let from = 0; ; from += PAGE_SIZE) {
    let q = supabase.from("files").select("file_size").eq("stage", "ready");
    if (opts.userId) q = q.eq("profile_id", opts.userId);
    if (opts.fileType) q = q.eq("file_type", opts.fileType);
    const { data, error } = await q.range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as Array<{ file_size: number | null }>;
    for (const r of rows) {
      if (typeof r.file_size === "number") sum += r.file_size;
    }
    if (rows.length < PAGE_SIZE) break;
    if (earlyExitOver !== undefined && sum > earlyExitOver) break;
  }
  return sum;
}

/**
 * فحص حصة التخزين الإجمالية قبل إصدار تذكرة رفع (وبعد الرفع في complete
 * بالحجم الحقيقي). الترتيب: حصة الباقة → حصة الفيديو → السقف الفيزيائي.
 */
export async function checkWorkspaceStorageQuota(
  supabase: SupabaseClient,
  input: { userId: string; incomingBytes: number; fileType?: string | null },
): Promise<WorkspaceQuotaDecision> {
  const incoming =
    Number.isFinite(input.incomingBytes) && input.incomingBytes > 0 ? Math.floor(input.incomingBytes) : 0;

  // ١) حصة الباقة الإجمالية (fail-open ⇒ free).
  let tier: keyof typeof TIER_TOTAL_MULTIPLIERS = "free";
  try {
    tier = (await resolveServiceTier(supabase, input.userId)) as keyof typeof TIER_TOTAL_MULTIPLIERS;
  } catch { /* free */ }
  const totalCap = BASE_TOTAL_BYTES * (TIER_TOTAL_MULTIPLIERS[tier] ?? 1);

  // ٢) الفيديو: حصة منفصلة أصغر.
  const isVideo = input.fileType === "video";
  const videoCap = TIER_VIDEO_TOTAL_BYTES[tier] ?? TIER_VIDEO_TOTAL_BYTES.free;

  try {
    const used = await sumFileBytes(supabase, { userId: input.userId });
    if (used + incoming > totalCap) {
      return {
        allowed: false,
        usedBytes: used,
        capBytes: totalCap,
        reason: `مساحة ملفاتك ممتلئة (${formatGb(used)} من ${formatGb(totalCap)}) — احذف ملفات قديمة أو رقّ خطتك.`,
      };
    }
    if (isVideo) {
      const videoUsed = await sumFileBytes(supabase, { userId: input.userId, fileType: "video" });
      if (videoUsed + incoming > videoCap) {
        return {
          allowed: false,
          usedBytes: videoUsed,
          capBytes: videoCap,
          reason: `مساحة الفيديو بتاعتك ممتلئة (${formatGb(videoUsed)} من ${formatGb(videoCap)}) — احذف فيديوهات قديمة أو رقّ خطتك.`,
        };
      }
    }

    // ٣) 🧱 السقف الفيزيائي على كل المستخدمين — حماية خطة Supabase الفعلية.
    const physCap = physicalStorageCapBytes();
    if (physCap > 0) {
      // خروج مبكر: أول ما العدّ يعدي السقف نوقف فورًا (مش نعدّ كل الـ DB).
      const totalAll = await sumFileBytes(supabase, {}, physCap);
      if (totalAll + incoming > physCap) {
        console.warn(`[storage-quota] السقف الفيزيائي اتخطى — ${formatGb(totalAll)} / ${formatGb(physCap)}`);
        return {
          allowed: false,
          usedBytes: totalAll,
          capBytes: physCap,
          reason: "التخزين ممتلئ مؤقتًا — جرّب تاني بعد شوية أو تواصل مع الدعم.",
        };
      }
    }

    return { allowed: true, usedBytes: 0, capBytes: totalCap };
  } catch (err) {
    // fail-open — فشل العدّ مش سبب لكسر الرفع (يُسجَّل فقط).
    console.warn("[storage-quota] فشل فحص الحصة (fail-open):", err instanceof Error ? err.message : err);
    return { allowed: true, usedBytes: 0, capBytes: totalCap };
  }
}

/**
 * حالة التخزين للعرض في الواجهة (بدون فحص) — المستخدم/السقف حسب الباقة.
 * فشل العدّ ⇒ صفر (الواجهة تعرض الحالة بدل إنذار كاذب).
 */
export async function getWorkspaceStorageStatus(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ usedBytes: number; capBytes: number }> {
  let tier: keyof typeof TIER_TOTAL_MULTIPLIERS = "free";
  try {
    tier = (await resolveServiceTier(supabase, userId)) as keyof typeof TIER_TOTAL_MULTIPLIERS;
  } catch { /* free */ }
  const capBytes = BASE_TOTAL_BYTES * (TIER_TOTAL_MULTIPLIERS[tier] ?? 1);
  try {
    const usedBytes = await sumFileBytes(supabase, { userId });
    return { usedBytes, capBytes };
  } catch {
    return { usedBytes: 0, capBytes };
  }
}
