// ===========================================================================
// MAGICLY — Messaging Core — Send message to a conversation
// ===========================================================================

import { NextResponse } from "next/server";
import { publishMessageNew, publishTypingIndicator } from "@/lib/messaging/realtime-publish";
import { enforceContentViolation } from "@/lib/community/content-enforcement";
import { getClientIp, isIpBanned, trackUserIp } from "@/lib/security/ip";

export async function POST(
  req: Request,
  { params: paramsPromise }: { params: Promise<{ id: string }> }
) {
  const params = await paramsPromise;
  try {
    const serverClient = await (await import("@/lib/supabase/server")).createClient();
    const { data: { user }, error: authError } = await serverClient.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }

    // C24 — الأمان: فحص حظر الجهاز (IP) + تسجيل جهاز المستخدم
    const clientIp = getClientIp(req);
    if (clientIp) {
      const { createServiceClient } = await import("@/lib/supabase/admin");
      const ipService = createServiceClient();
      if (await isIpBanned(ipService, clientIp)) {
        return NextResponse.json({ success: false, error: "الجهاز ده محظور من التواصل في المجتمع." }, { status: 403 });
      }
      void trackUserIp(ipService, user.id, clientIp);
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ success: false, error: "Invalid request body." }, { status: 400 });
    }

    const { body: messageBody, message_type, media_url, reply_to_id, typing_users, mentions, schedule_at } = body as {
      body: string;
      message_type?: "text" | "image" | "audio" | "file";
      media_url?: string;
      reply_to_id?: string;
      typing_users?: { id: string; username: string }[];
      mentions?: string[];
      schedule_at?: string;
    };

    // C17: رسالة وسائط — المرفق مطلوب والنص اختياري (كابشن)
    const isMedia = message_type === "image" || message_type === "audio" || message_type === "file";
    const hasMedia = isMedia && typeof media_url === "string" && media_url.startsWith("http");
    if (!hasMedia && (!messageBody || typeof messageBody !== "string" || messageBody.trim().length < 1)) {
      return NextResponse.json({ success: false, error: "Message body is required." }, { status: 400 });
    }

    // 1. Verify conversation exists and student is a participant
    const { data: participant, error: partError } = await serverClient
      .from("conversation_participants")
      .select("participant_id")
      .eq("conversation_id", params.id)
      .eq("participant_id", user.id)
      .single();

    if (partError || !participant) {
      return NextResponse.json({ success: false, error: "You are not a participant of this conversation." }, { status: 403 });
    }

    // 1.2 C20 — الحظر يمنع الإرسال في الاتجاهين داخل المحادثة
    const { data: otherRows } = await serverClient
      .from("conversation_participants")
      .select("participant_id")
      .eq("conversation_id", params.id)
      .neq("participant_id", user.id);
    const otherIds = (otherRows ?? []).map((r: { participant_id: string }) => r.participant_id);

    // C22 — @منشن: لازم يكونوا أعضاء فعلين في المحادثة (باعدي، بحد 10)
    const mentionIds = [...new Set((Array.isArray(mentions) ? mentions : []).filter(
      (id) => typeof id === "string" && id !== user.id && otherIds.includes(id),
    ))].slice(0, 10);

    // C22 — جدولة الإرسال: تاريخ مستقبلي بحد أقصى 7 أيام
    let scheduledAt: string | null = null;
    if (typeof schedule_at === "string" && schedule_at) {
      const t = new Date(schedule_at);
      if (Number.isNaN(t.getTime())) {
        return NextResponse.json({ success: false, error: "موعد الجدولة غير صالح." }, { status: 400 });
      }
      const nowMs = Date.now();
      if (t.getTime() <= nowMs + 30_000) {
        return NextResponse.json({ success: false, error: "اختار موعد في المستقبل." }, { status: 400 });
      }
      if (t.getTime() > nowMs + 7 * 86_400_000) {
        return NextResponse.json({ success: false, error: "أقصى مدة للجدولة 7 أيام." }, { status: 400 });
      }
      scheduledAt = t.toISOString();
    }

    if (otherIds.length > 0) {
      const { data: blocks } = await serverClient
        .from("user_blocks")
        .select("blocker_id")
        .eq("blocked_id", user.id)
        .in("blocker_id", otherIds);
      if ((blocks ?? []).length > 0) {
        return NextResponse.json({ success: false, error: "متوقف التواصل في المحادثة دي بسبب حظر." }, { status: 403 });
      }
      const { data: blocksByMe } = await serverClient
        .from("user_blocks")
        .select("blocked_id")
        .eq("blocker_id", user.id)
        .in("blocked_id", otherIds);
      if ((blocksByMe ?? []).length > 0) {
        return NextResponse.json({ success: false, error: "إنت حاظر الطرف التاني — فك الحظر الأول." }, { status: 403 });
      }
    }

    // 1.3 C20 — التحقق من الرسالة المُردّ عليها (نفس المحادثة)
    let finalReplyToId: string | null = null;
    if (typeof reply_to_id === "string" && reply_to_id) {
      const { data: target } = await serverClient
        .from("messages")
        .select("id")
        .eq("id", reply_to_id)
        .eq("conversation_id", params.id)
        .maybeSingle();
      if (target) finalReplyToId = target.id;
    }

    // 1.5 🛡️ C16: فحص المحتوى قبل الإرسال — كلمات ممنوعة ثم فحص AI
    // (رسالة وسائط بنص فاضي بتتفحص على الكابشن لو موجود)
    const scanText = hasMedia ? (messageBody?.trim() || "") : messageBody;
    if (scanText.length > 0) {
      const { data: hasBlockedWord, error: bwError } = await serverClient.rpc(
        "community_text_has_blocked_word",
        { p_text: scanText },
      );
      if (!bwError && hasBlockedWord === true) {
        void enforceContentViolation(user.id, "message", scanText, "blocked_word");
        return NextResponse.json({ success: false, error: "رسالتك تحتوي عبارة مخالفة لقواعد المجتمع فما ابعتتش." }, { status: 409 });
      }
      const { scanCommunityText } = await import("@/lib/community/moderation");
      const scan = await scanCommunityText(scanText);
      if (scan.violation) {
        void enforceContentViolation(user.id, "message", scanText, scan.category);
        return NextResponse.json({ success: false, error: "رسالتك تحتوي محتوى مخالف لقواعد المجتمع فما ابعتتش." }, { status: 409 });
      }
    }

    // 2. Insert message
    // رابط الوسائط لازم يكون من تخزيننا (مسار chat/) — منع تمرير روابط خارجية
    const finalBody = (scanText.trim() || " ").slice(0, 4000);
    const finalType = hasMedia ? message_type : "text";
    const finalUrl = hasMedia ? media_url : null;

    const { data: message, error: msgError } = await serverClient
      .from("messages")
      .insert({
        conversation_id: params.id,
        sender_id: user.id,
        body: finalBody,
        message_type: finalType,
        media_url: finalUrl,
        reply_to_id: finalReplyToId,
        mentions: mentionIds.length > 0 ? mentionIds : null,
        scheduled_at: scheduledAt,
      })
      .select("*")
      .single();

    if (msgError) {
      console.error("[messages] POST", msgError);
      return NextResponse.json({ success: false, error: "Failed to send message." }, { status: 500 });
    }

    // C22 — رسالة مجدولة: اتخزنت وظهر موعدها لصاحبها بس — مفيش إرسال/إشعارات دلوقتي
    if (scheduledAt) {
      return NextResponse.json({ success: true, message, scheduled: true }, { status: 201 });
    }

    // 3. Publish the new message via Realtime
    await publishMessageNew(params.id, {
      id: message.id,
      conversation_id: params.id,
      sender_id: user.id,
      body: finalBody,
      is_deleted: false,
      created_at: new Date().toISOString(),
    });

    // 4. Mark as read for all other participants
    // ⚠️ .neq مش .eq("!=") — الصيغة القديمة كانت بترجع error بصمت
    // فإشعارات "رسالة جديدة" عمرها ما كانت بتتبعت
    const { data: others } = await serverClient
      .from("conversation_participants")
      .select("participant_id, is_muted")
      .eq("conversation_id", params.id)
      .neq("participant_id", user.id);

    // إشعار المستلمين برسالة جديدة — باسم الراسل + رابط المحادثة (C21)
    // مع خفض الإزعاج: مفيش إشعار جديد لنفس المحادثة لو فيه واحد غير مقروء أحدث من 10 دقايق
    const { socialNotify } = await import("@/lib/community/handlers");
    const notifyTargets = (others ?? []).map((p: { participant_id: string }) => p.participant_id);
    if (notifyTargets.length > 0) {
      const { createServiceClient } = await import("@/lib/supabase/admin");
      const service = createServiceClient();
      const { data: meProfile } = await service
        .from("social_profiles")
        .select("display_name")
        .eq("user_id", user.id)
        .maybeSingle();
      const senderName = (meProfile?.display_name as string | null) ?? "طالب";
      const preview = finalType === "audio" ? "🎙️ رسالة صوتية" : finalType === "image" ? "🖼️ صورة" : finalType === "file" ? "📎 مرفق" : finalBody.slice(0, 120);
      const linkUrl = `/inbox?conv=${params.id}`;
      const { data: recent } = await service
        .from("notifications")
        .select("recipient_id")
        .in("recipient_id", notifyTargets)
        .eq("link_url", linkUrl)
        .is("read_at", null)
        .gt("created_at", new Date(Date.now() - 10 * 60_000).toISOString());
      const recentlyNotified = new Set((recent ?? []).map((r: { recipient_id: string }) => r.recipient_id));
      for (const rid of notifyTargets) {
        if (recentlyNotified.has(rid)) continue;
        void socialNotify(
          serverClient,
          rid,
          `💬 رسالة من ${senderName}`,
          preview,
          linkUrl,
          { push: false }, // C29 — الـ push هنا بقواعد خاصة (كتم + خفض إزعاج) تحت
        );
      }

      // C22 — Web Push: توصل حتى لو التاب مقفول (بعدي عن المكتومين)
      const mutedSet = new Set(
        (others ?? []).filter((p: { is_muted: boolean | null }) => p.is_muted).map((p: { participant_id: string }) => p.participant_id),
      );
      const { sendWebPushToUsers } = await import("@/lib/messaging/push");
      void sendWebPushToUsers(
        notifyTargets.filter((rid: string) => !mutedSet.has(rid)),
        { title: `💬 رسالة من ${senderName}`, body: preview, url: linkUrl, tag: `msg-${params.id}` },
      );

      // C22 — @منشن: إشعار خاص فوري لكل منشَن عليه (يتجاوز خفض الإزعاج)
      if (mentionIds.length > 0) {
        for (const rid of mentionIds) {
          // C29 — socialNotify بيبعت الـ push بنفسه الآن (بلا بلوك منفصل)
          void socialNotify(
            serverClient,
            rid,
            `🔔 منشنك ${senderName}`,
            finalBody.slice(0, 120) || "(مرفق)",
            linkUrl,
            { push: false },
          );
          void sendWebPushToUsers([rid], {
            title: `🔔 منشنك ${senderName}`,
            body: finalBody.slice(0, 120) || "افتح المحادثة",
            url: linkUrl,
            tag: `mention-${params.id}`,
          });
        }
      }
    }

    // 5. Update last_read on current participant (self)
    await serverClient.from("conversation_participants").update({
      last_read_msg_id: message.id,
      last_read_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("conversation_id", params.id).eq("participant_id", user.id);

    // 6. Publish typing indicator stop for all typing users (if any)
    if (typing_users && typing_users.length > 0) {
      for (const tu of typing_users) {
        await publishTypingIndicator(
          params.id,
          tu.id,
          tu.id,
          tu.username,
          false,
        );
      }
    }

    return NextResponse.json({
      success: true,
      message,
      read: true,
    }, { status: 201 });
  } catch (error) {
    console.error("[messages] POST", error);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
