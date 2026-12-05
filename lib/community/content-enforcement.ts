// ===========================================================================
// MAGICLY — Community C16: فرض قواعد المحتوى تلقائيًا
// ---------------------------------------------------------------------------
// لما منشور أو رسالة يتعكسوا على قائمة الكلمات الممنوعة أو فحص الـAI:
//   ١) تسجيل الحادثة في سجل الإشراف (logBlockedContent)
//   ٢) رسالة تحذير فورية لصاحب المحتوى (notification نوع warning)
//   ٣) تقييد تلقائي حسب نوع الإساءة (mod_issue_action عبر service client)
// fail-open: أي فشل في التقييد مش بيمنع رفض المحتوى نفسه.
// ===========================================================================

import type { SupabaseClient } from "@supabase/supabase-js";

// درجة الخطورة → أيام التقييد (null = تحذير فقط)
const SEVERITY: Record<string, { days: number | null; label: string }> = {
  threat: { days: 7, label: "تهديد أو عنف" },
  hate: { days: 5, label: "خطاب كراهية" },
  harassment: { days: 3, label: "تحرّش أو مضايقة" },
  doxxing: { days: 5, label: "نشر بيانات شخصية" },
  impersonation: { days: 3, label: "انتحال شخصية" },
  illegal: { days: 7, label: "محتوى غير قانوني" },
  bullying: { days: 2, label: "تنمّر أو إهانة" },
  spam: { days: 1, label: "سبام أو إعلانات مزعجة" },
  blocked_word: { days: 1, label: "عبارة مسيئة" },
  other: { days: 1, label: "مخالفة لقواعد المجتمع" },
};

export async function enforceContentViolation(
  userId: string,
  contentType: "post" | "comment" | "message",
  text: string,
  category?: string,
): Promise<void> {
  const severity = SEVERITY[category ?? "other"] ?? SEVERITY.other;

  try {
    // ١) تسجيل في سجل الإشراف
    const { logBlockedContent } = await import("@/lib/community/moderation");
    void logBlockedContent(userId, contentType, text, category);

    // ٢) رسالة تحذير فورية
    const { socialNotify } = await import("@/lib/community/handlers");
    const { createServiceClient } = await import("@/lib/supabase/admin");
    const service = createServiceClient();

    await socialNotify(
      service,
      userId,
      `⚠️ تحذير من قواعد المجتمع — ${severity.label}`,
      contentType === "message"
        ? "الرسالة اللي بعتها تحتوي محتوى مخالف فماوصلتش. تكرار المخالفة هيوصل لتقييد حسابك."
        : "المحتوى اللي نشرته مخالف لقواعد المجتمع فما نشرش. تكرار المخالفة هيوصل لتقييد حسابك.",
      contentType === "message" ? "/inbox" : "/community",
    );

    // ٣) عقوبات تدريجية (C24): التحذير مرتين — والتقييد من المخالفة الثالثة.
    //    العدّ شامل للحالية (تسجّلت في سجل التدقيق فوق).
    let priorViolations = 0;
    try {
      const { count, error: cntErr } = await service
        .from("moderation_audit_log")
        .select("id", { count: "exact", head: true })
        .eq("actor_id", userId)
        .eq("action", "ai_content_blocked");
      if (!cntErr) priorViolations = count ?? 0;
    } catch { /* لو فشل العد نعتبرها أولى */ }

    const shouldRestrict = priorViolations >= 3 && !!severity.days && severity.days > 0;

    // 🔔 تنبيه أمني فوري لكل فريق الإشراف ببيانات المخالف (C24)
    try {
      const { data: admins } = await service.from("site_admins").select("user_id").limit(50);
      const { data: prof } = await service
        .from("social_profiles")
        .select("display_name, handle")
        .eq("user_id", userId)
        .maybeSingle();
      const who = (prof?.display_name as string | null) ?? "طالب";
      const handle = (prof?.handle as string | null) ? ` (@${prof?.handle})` : "";
      const snippet = (text ?? "").slice(0, 80);
      for (const a of (admins ?? []) as { user_id: string }[]) {
        void socialNotify(
          service,
          a.user_id,
          `🛡️ تنبيه أمني — ${severity.label}`,
          `${who}${handle} حاول إرسال محتوى مخالف (${contentType}): «${snippet}» — مخالفة رقم ${priorViolations}${shouldRestrict ? " وتم تقييده تلقائيًا" : " (تحذير)"}.`,
          "/admin/community/moderation",
        );
      }
    } catch (e) {
      console.error("[content-enforcement] admin notify failed:", e);
    }

    if (shouldRestrict) {
      const { error } = await (service as SupabaseClient).rpc("mod_issue_action", {
        p_user_id: userId,
        p_action_type: "restrict",
        p_reason: `فرض تلقائي — ${severity.label} (المخالفة رقم ${priorViolations})`,
        p_days: severity.days,
        p_report_id: null,
      });
      if (error) {
        console.error("[content-enforcement] auto-restrict failed:", error);
      } else {
        await socialNotify(
          service,
          userId,
          "⛔ حسابك اتقيّد مؤقتًا",
          `التقييد ${severity.days} يوم بسبب تكرار المخالفات (${severity.label} — المرة رقم ${priorViolations}). تقدر تعترض من لوحة الاعتراضات في المجتمع.`,
          "/community/moderation",
        );
      }
    }
  } catch (e) {
    // fail-open: رفض المحتوى حصل بالفعل عند المتصل — هنا بس بيسجل
    console.error("[content-enforcement]", e);
  }
}
