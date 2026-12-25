// ===========================================================================
// MAGICLY — C23 — مراقبة المحادثات (وصول الإشراف/Admin)
// ---------------------------------------------------------------------------
// GET /api/admin/community/chat-monitor              — كل المحادثات (آخر نشاط)
// GET /api/admin/community/chat-monitor?conv_id=UUID — رسايل محادثة واحدة
// صلاحية: community.moderate — للمراجعة ومنع الشغب فقط. كل فتح بيتسجل في
// moderation_audit_log (من بقيّ على محادثة مين).
// ===========================================================================

import { NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { resolveActor, actorHasPermission } from "@/lib/policy";
import { createServiceClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function guard() {
  const cookieStore = await cookies();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { get: (name) => cookieStore.get(name)?.value } },
  );
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || user.is_anonymous) return null;
  const actor = await resolveActor(supabase, user.id, user.email ?? null);
  if (!actorHasPermission(actor, "community.moderate")) return null;
  return { userId: user.id, service: createServiceClient() };
}

async function nameMap(service: ReturnType<typeof createServiceClient>, ids: string[]) {
  if (ids.length === 0) return new Map<string, { display_name: string | null; avatar_url: string | null }>();
  const { data: profs } = await service
    .from("social_profiles")
    .select("user_id, display_name, avatar_url")
    .in("user_id", ids);
  return new Map(((profs ?? []) as { user_id: string; display_name: string | null; avatar_url: string | null }[]).map((p) => [p.user_id, p]));
}

export async function GET(req: Request) {
  const g = await guard();
  if (!g) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });

  try {
    const url = new URL(req.url);
    const convId = url.searchParams.get("conv_id");

    // ── قراءة رسايل محادثة واحدة
    if (convId) {
      if (!UUID_RE.test(convId)) {
        return NextResponse.json({ success: false, error: "Invalid conv_id." }, { status: 400 });
      }
      const { data: conv } = await g.service
        .from("conversations")
        .select("id, title, is_group, group_name, status, created_at")
        .eq("id", convId)
        .maybeSingle();
      if (!conv) return NextResponse.json({ success: false, error: "Conversation not found." }, { status: 404 });

      const [msgsRes, partsRes] = await Promise.all([
        g.service
          .from("messages")
          .select("id, sender_id, body, message_type, media_url, is_deleted, edited_at, created_at, mentions, scheduled_at")
          .eq("conversation_id", convId)
          .order("created_at", { ascending: true })
          .limit(300),
        g.service.from("conversation_participants").select("participant_id, role, joined_at").eq("conversation_id", convId),
      ]);

      const ids = [...new Set((partsRes.data ?? []).map((p: { participant_id: string }) => p.participant_id))];
      const names = await nameMap(g.service, ids);

      const members = ((partsRes.data ?? []) as { participant_id: string; role: string; joined_at: string }[]).map((p) => ({
        user_id: p.participant_id,
        role: p.role,
        joined_at: p.joined_at,
        display_name: names.get(p.participant_id)?.display_name ?? null,
        avatar_url: names.get(p.participant_id)?.avatar_url ?? null,
      }));

      const messages = ((msgsRes.data ?? []) as Record<string, unknown>[]).map((m) => ({
        ...m,
        sender_name: names.get(m.sender_id as string)?.display_name ?? "طالب",
      }));

      // تدقيق: مين فتح المحادثة للمراقبة
      await g.service.from("moderation_audit_log").insert({
        actor_id: g.userId,
        action: "chat_monitor_view",
        target_type: "conversation",
        target_id: convId,
        details: { is_group: conv.is_group },
      });

      return NextResponse.json({ success: true, conversation: conv, members, messages });
    }

    // ── قايمة كل المحادثات (آخر 200 حسب النشاط) + بحث باسم عضو
    const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();

    const { data: convs } = await g.service
      .from("conversations")
      .select("id, title, is_group, group_name, status, updated_at, created_at")
      .neq("status", "deleted")
      .order("updated_at", { ascending: false })
      .limit(200);

    const convRows = convs ?? [];
    const convIds = convRows.map((c: { id: string }) => c.id);

    const [partsRes, msgsRes] = await Promise.all([
      convIds.length > 0
        ? g.service.from("conversation_participants").select("conversation_id, participant_id, role").in("conversation_id", convIds)
        : Promise.resolve({ data: [] }),
      convIds.length > 0
        ? g.service
            .from("messages")
            .select("conversation_id, sender_id, body, message_type, is_deleted, created_at")
            .in("conversation_id", convIds)
            .order("created_at", { ascending: false })
            .limit(convIds.length * 10)
        : Promise.resolve({ data: [] }),
    ]);

    const allIds = [...new Set((partsRes.data ?? []).map((p: { participant_id: string }) => p.participant_id))];
    const names = await nameMap(g.service, allIds);

    const lastMsgByConv = new Map<string, { body: string; sender_id: string; created_at: string; is_deleted: boolean; message_type: string | null }>();
    const countByConv = new Map<string, number>();
    for (const m of (msgsRes.data ?? []) as { conversation_id: string; body: string; sender_id: string; created_at: string; is_deleted: boolean; message_type: string | null }[]) {
      countByConv.set(m.conversation_id, (countByConv.get(m.conversation_id) ?? 0) + 1);
      if (!lastMsgByConv.has(m.conversation_id)) lastMsgByConv.set(m.conversation_id, m);
    }

    let result = convRows.map((c: { id: string; title: string; is_group: boolean | null; group_name: string | null; status: string; updated_at: string; created_at: string }) => {
      const members = (partsRes.data ?? [])
        .filter((p: { conversation_id: string }) => p.conversation_id === c.id)
        .map((p: { participant_id: string; role: string }) => ({
          user_id: p.participant_id,
          role: p.role,
          display_name: names.get(p.participant_id)?.display_name ?? "طالب",
        }));
      const last = lastMsgByConv.get(c.id);
      return {
        id: c.id,
        title: c.is_group ? (c.group_name || c.title || "جروب") : (members.find((m: { user_id: string }) => m.user_id !== undefined)?.display_name ?? c.title ?? "محادثة"),
        is_group: c.is_group ?? false,
        status: c.status,
        updated_at: c.updated_at,
        created_at: c.created_at,
        members,
        message_count: countByConv.get(c.id) ?? 0,
        last_message: last
          ? {
              preview: last.is_deleted ? "(رسالة محذوفة)" : last.message_type === "audio" ? "🎙️ رسالة صوتية" : last.message_type === "image" ? "🖼️ صورة" : last.message_type === "file" ? "📎 مرفق" : last.body.slice(0, 120),
              sender_name: names.get(last.sender_id)?.display_name ?? "طالب",
              created_at: last.created_at,
            }
          : null,
      };
    });

    // بحث باسم عضو
    if (q) {
      result = result.filter((c: { members: { display_name: string | null }[] }) =>
        c.members.some((m) => (m.display_name ?? "").toLowerCase().includes(q)),
      );
    }

    return NextResponse.json({ success: true, conversations: result });
  } catch (e) {
    console.error("[admin/chat-monitor] GET unexpected", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
