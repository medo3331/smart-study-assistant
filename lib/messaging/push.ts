// ===========================================================================
// MAGICLY — Messaging — إرسال Web Push للطلاب (C22)
// ---------------------------------------------------------------------------
// sendWebPushToUsers: يقرأ اشتراكات push_subscriptions (service client) ويرسل
// إشعار متصفح يوصل حتى لو التاب مقفول. الفشل لرسالة واحدة مايوقفش الباقي،
// والاشتراكات الميتة (410/404) بتتمسح تلقائيًا. VAPID غير مضبوط = تجاهل صامت
// (نفس سلوك cron تذكير السلسلة).
// ===========================================================================

type PushPayload = {
  title: string;
  body: string;
  url?: string;
  tag?: string;
};

/** إرسال Web Push لمستخدم واحد (تجاهل صامت عند أي فشل). */
export async function sendWebPushToUser(userId: string, payload: PushPayload): Promise<void> {
  try {
    await sendWebPushToUsers([userId], payload);
  } catch {
    /* تجاهل — Push ميزة إضافية */
  }
}

/** إرسال Web Push لمجموعة مستخدمين — أخطاء لكل اشتراك معزولة. */
export async function sendWebPushToUsers(userIds: string[], payload: PushPayload): Promise<void> {
  if (userIds.length === 0) return;
  try {
    const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ?? "";
    const privateKey = process.env.VAPID_PRIVATE_KEY?.trim() ?? "";
    if (!publicKey || !privateKey) return; // الميزة مش مضبوطة على البيئة دي

    const webpush = (await import("web-push")).default;
    const subject = process.env.VAPID_SUBJECT?.trim() || "mailto:support@magicly.app";
    webpush.setVapidDetails(subject, publicKey, privateKey);

    const { createServiceClient } = await import("@/lib/supabase/admin");
    const service = createServiceClient();
    const { data: subs } = await service
      .from("push_subscriptions")
      .select("id, user_id, subscription")
      .in("user_id", userIds);

    for (const sub of (subs ?? []) as { id: string; subscription: unknown }[]) {
      try {
        await webpush.sendNotification(
          sub.subscription as Parameters<typeof webpush.sendNotification>[0],
          JSON.stringify(payload),
        );
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        // 404/410 = الاشتراك باظ (متصفح جديد/إلغاء) — نمسحه عشان مايتجمعش زبالة
        if (status === 404 || status === 410) {
          await service.from("push_subscriptions").delete().eq("id", sub.id);
        }
      }
    }
  } catch (e) {
    console.error("[messaging/push] unexpected:", e instanceof Error ? e.message : e);
  }
}
