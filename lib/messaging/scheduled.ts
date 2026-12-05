// ===========================================================================
// MAGICLY — Messaging — تفريغ الرسائل المجدولة اللي جه موعدها (C22)
// ---------------------------------------------------------------------------
// الرسالة المجدولة بتتخزن في messages بـ scheduled_at بتاريخ مستقبلي، ومخفية
// عن الجميع (فلاتر القراءة بتستبعد scheduled_at > now()). أول ما الوقت يجه،
// أول حد يقرا المحادثة (أو قايمة المحادثات) بيشغّل flushScheduledMessages
// اللي بيحولها لرسالة عادية (scheduled_at = NULL) + إشعارات + Web Push.
// (Vercel cron على الخطة المجانية يومي — فالتفريغ مركب على البولينج الموجود
//  كل 5–10 ثواني، وده كافي عمليًا.)
// ===========================================================================

/** الحد الأقصى للرسايل المجدولة في الاستدعاء الواحد (حماية من الذروة). */
const FLUSH_BATCH = 25;

/**
 * تفريغ الرسائل المجدولة المستحقة في محادثة — تُستدعى من GET endpoints.
 * بترجع عدد الرسايل اللي اتبعتت فعليًا.
 */
export async function flushScheduledMessages(conversationId: string): Promise<number> {
  return flushDue([conversationId]);
}

/** تفريغ الرسائل المجدولة المستحقة في كل محادثاتي (لقايمة المحادثات). */
export async function flushScheduledForConversations(conversationIds: string[]): Promise<number> {
  if (conversationIds.length === 0) return 0;
  return flushDue(conversationIds.slice(0, 100));
}

async function flushDue(conversationIds: string[]): Promise<number> {
  try {
    const { createServiceClient } = await import("@/lib/supabase/admin");
    const service = createServiceClient();
    const nowIso = new Date().toISOString();

    const { data: due, error } = await service
      .from("messages")
      .select("id, conversation_id, sender_id, body, message_type, media_url, mentions, created_at, scheduled_at")
      .in("conversation_id", conversationIds)
      .not("scheduled_at", "is", null)
      .lte("scheduled_at", nowIso)
      .eq("is_deleted", false)
      .order("scheduled_at", { ascending: true })
      .limit(FLUSH_BATCH);
    if (error || !due || due.length === 0) return 0;

    let sent = 0;
    for (const m of due as {
      id: string; conversation_id: string; sender_id: string; body: string;
      message_type: string | null; media_url: string | null; mentions: string[] | null;
      created_at: string; scheduled_at: string;
    }[]) {
      // 1) حوّلها لرسالة عادية (UPDATE بيوصل للعملاء عبر Realtime)
      const { error: upErr } = await service
        .from("messages")
        .update({ scheduled_at: null, updated_at: nowIso })
        .eq("id", m.id)
        .not("scheduled_at", "is", null); // حماية من التفريغ المزدوج المتوازي
      if (upErr) continue;
      sent += 1;

      // 2) إشعارات + Web Push لنفس منطق الإرسال المباشر
      void (async () => {
        try {
          const { data: others } = await service
            .from("conversation_participants")
            .select("participant_id, is_muted")
            .eq("conversation_id", m.conversation_id)
            .neq("participant_id", m.sender_id);
          const targets = (others ?? []).map((o) => o.participant_id);
          if (targets.length === 0) return;

          const { data: meProfile } = await service
            .from("social_profiles")
            .select("display_name")
            .eq("user_id", m.sender_id)
            .maybeSingle();
          const senderName = (meProfile?.display_name as string | null) ?? "طالب";
          const preview = m.message_type === "audio" ? "🎙️ رسالة صوتية"
            : m.message_type === "image" ? "🖼️ صورة"
            : m.message_type === "file" ? "📎 مرفق"
            : m.body.slice(0, 120);
          const linkUrl = `/inbox?conv=${m.conversation_id}`;

          const { socialNotify } = await import("@/lib/community/handlers");
          for (const rid of targets) {
            void socialNotify(service, rid, `💬 رسالة من ${senderName}`, preview, linkUrl);
          }

          const { sendWebPushToUsers } = await import("./push");
          const mutedSet = new Set((others ?? []).filter((o) => o.is_muted).map((o) => o.participant_id));
          const pushTargets = targets.filter((rid) => !mutedSet.has(rid));
          void sendWebPushToUsers(pushTargets, {
            title: `💬 رسالة من ${senderName}`,
            body: preview,
            url: linkUrl,
            tag: `msg-${m.conversation_id}`,
          });

          // منشن — إشعار خاص إضافي (فوق الكتم لأنه منشن مباشر)
          const mentioned = (m.mentions ?? []).filter((uid) => targets.includes(uid));
          if (mentioned.length > 0) {
            for (const rid of mentioned) {
              void socialNotify(service, rid, `🔔 منشنك ${senderName}`, m.body.slice(0, 120) || "(مرفق)", linkUrl);
              void sendWebPushToUsers([rid], {
                title: `🔔 منشنك ${senderName}`,
                body: m.body.slice(0, 120) || "افتح المحادثة",
                url: linkUrl,
                tag: `mention-${m.conversation_id}`,
              });
            }
          }
        } catch (e) {
          console.error("[messaging/scheduled] notify:", e instanceof Error ? e.message : e);
        }
      })();
    }
    return sent;
  } catch (e) {
    console.error("[messaging/scheduled] flush:", e instanceof Error ? e.message : e);
    return 0;
  }
}
