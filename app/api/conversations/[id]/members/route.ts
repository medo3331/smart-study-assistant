// ===========================================================================
// MAGICLY — C22 — إدارة أعضاء الجروب (مسؤولين للجروب)
// ---------------------------------------------------------------------------
// GET    /api/conversations/[id]/members — الأعضاء بأدوارهم
// PATCH  /api/conversations/[id]/members — { user_id, role: "admin"|"member" }
//          (المالك بس هو اللي يعيّن/يسيّب أدمن)
// DELETE /api/conversations/[id]/members — { user_id } إزالة عضو
//          (المالك يشيل أي حد، الأدمن يشيل عضو عادي، وكل عضو يقدر يسيّب بنفسه user_id = أنا)
// ===========================================================================

import { NextResponse } from "next/server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type MyRole = "member" | "admin" | "owner" | null;

async function resolveConvRole(
  serverClient: Awaited<ReturnType<typeof import("@/lib/supabase/server").createClient>>,
  convId: string,
  userId: string,
): Promise<{ isGroup: boolean; myRole: MyRole } | { error: NextResponse }> {
  const { data: conv } = await serverClient
    .from("conversations")
    .select("id, status, is_group")
    .eq("id", convId)
    .maybeSingle();
  if (!conv || conv.status !== "active") {
    return { error: NextResponse.json({ success: false, error: "Conversation not found." }, { status: 404 }) };
  }
  if (!conv.is_group) {
    return { error: NextResponse.json({ success: false, error: "المحادثة دي مش جروب." }, { status: 400 }) };
  }
  const { data: me } = await serverClient
    .from("conversation_participants")
    .select("role")
    .eq("conversation_id", convId)
    .eq("participant_id", userId)
    .maybeSingle();
  if (!me) {
    return { error: NextResponse.json({ success: false, error: "You are not a participant of this conversation." }, { status: 403 }) };
  }
  return { isGroup: true, myRole: (me.role as MyRole) ?? "member" };
}

/** GET — الأعضاء بأدوارهم (أي عضو يقدر يشوفهم) */
export async function GET(
  _req: Request,
  { params: paramsPromise }: { params: Promise<{ id: string }> }
) {
  const params = await paramsPromise;
  try {
    const serverClient = await (await import("@/lib/supabase/server")).createClient();
    const { data: { user }, error: authError } = await serverClient.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }
    if (!UUID_RE.test(params.id)) {
      return NextResponse.json({ success: false, error: "Invalid id." }, { status: 400 });
    }

    const resolved = await resolveConvRole(serverClient, params.id, user.id);
    if ("error" in resolved) return resolved.error;

    const { data: rows, error } = await serverClient
      .from("conversation_participants")
      .select("participant_id, role, joined_at")
      .eq("conversation_id", params.id)
      .order("joined_at", { ascending: true });
    if (error) {
      console.error("[members] GET", error);
      return NextResponse.json({ success: false, error: "Failed to load members." }, { status: 500 });
    }

    const ids = (rows ?? []).map((r: { participant_id: string }) => r.participant_id);
    const { data: profs } = ids.length > 0
      ? await serverClient.from("social_profiles").select("user_id, display_name, avatar_url, last_active_at").in("user_id", ids)
      : { data: [] };
    const profById = new Map(((profs ?? []) as { user_id: string; display_name: string | null; avatar_url: string | null; last_active_at: string | null }[]).map((p) => [p.user_id, p]));

    const members = ((rows ?? []) as { participant_id: string; role: string; joined_at: string }[]).map((r) => ({
      user_id: r.participant_id,
      role: r.role,
      joined_at: r.joined_at,
      display_name: profById.get(r.participant_id)?.display_name ?? null,
      avatar_url: profById.get(r.participant_id)?.avatar_url ?? null,
      last_active_at: profById.get(r.participant_id)?.last_active_at ?? null,
    }));

    return NextResponse.json({ success: true, members, my_role: resolved.myRole });
  } catch (e) {
    console.error("[members] GET unexpected", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}

/** POST — إضافة أعضاء للجروب (المالك/الأدمن فقط) — { user_ids: string[] } */
export async function POST(req: Request, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  try {
    const serverClient = await (await import("@/lib/supabase/server")).createClient();
    const { data: { user }, error: authError } = await serverClient.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }
    if (!UUID_RE.test(params.id)) {
      return NextResponse.json({ success: false, error: "Invalid id." }, { status: 400 });
    }

    const body = await req.json().catch(() => null);
    const userIds: string[] = [...new Set((Array.isArray(body?.user_ids) ? body.user_ids : []).filter(
      (id: unknown) => typeof id === "string" && UUID_RE.test(id as string),
    ) as string[])].slice(0, 30);
    if (userIds.length === 0) {
      return NextResponse.json({ success: false, error: "اختار عضو واحد على الأقل." }, { status: 400 });
    }

    const resolved = await resolveConvRole(serverClient, params.id, user.id);
    if ("error" in resolved) return resolved.error;
    if (resolved.myRole !== "owner" && resolved.myRole !== "admin") {
      return NextResponse.json({ success: false, error: "المالك والمسؤولين بس اللي بيضيفوا أعضاء." }, { status: 403 });
    }

    const { createServiceClient } = await import("@/lib/supabase/admin");
    const service = createServiceClient();

    // المستخدمون المطلوبون موجودين فعلًا؟
    const { data: profiles } = await service.from("profiles").select("id").in("id", userIds);
    const found = new Set((profiles ?? []).map((p: { id: string }) => p.id));
    if (found.size !== userIds.length) {
      return NextResponse.json({ success: false, error: "بعض المستخدمين المختارين مش موجودين." }, { status: 400 });
    }

    // مين منهم عضو بالفعل؟
    const { data: existing } = await service
      .from("conversation_participants")
      .select("participant_id")
      .eq("conversation_id", params.id)
      .in("participant_id", userIds);
    const existingSet = new Set((existing ?? []).map((e: { participant_id: string }) => e.participant_id));
    const toAdd = userIds.filter((id) => !existingSet.has(id));
    if (toAdd.length === 0) {
      return NextResponse.json({ success: false, error: "الأعضاء دول جوه الجروب بالفعل." }, { status: 409 });
    }

    const { error: insError } = await service
      .from("conversation_participants")
      .insert(toAdd.map((pid) => ({ conversation_id: params.id, participant_id: pid, role: "member" })));
    if (insError) {
      console.error("[members] POST insert", insError);
      return NextResponse.json({ success: false, error: "تعذّر إضافة الأعضاء." }, { status: 500 });
    }

    // إشعار المع-added بوجودهم في الجروب
    const { data: conv } = await service.from("conversations").select("group_name").eq("id", params.id).maybeSingle();
    const { socialNotify } = await import("@/lib/community/handlers");
    for (const pid of toAdd) {
      void socialNotify(
        service,
        pid,
        "👥 أضيفوك لجروب",
        `اتضفت لجروب «${conv?.group_name ?? "مذاكرة"}» — افتح الرسايل.`,
        "/inbox",
      );
    }

    return NextResponse.json({ success: true, added: toAdd.length });
  } catch (e) {
    console.error("[members] POST unexpected", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}

/** PATCH — تعيين/تنزيل أدمن (المالك فقط) */
export async function PATCH(req: Request, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  try {
    const serverClient = await (await import("@/lib/supabase/server")).createClient();
    const { data: { user }, error: authError } = await serverClient.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }
    if (!UUID_RE.test(params.id)) {
      return NextResponse.json({ success: false, error: "Invalid id." }, { status: 400 });
    }

    const body = await req.json().catch(() => null);
    const targetId = typeof body?.user_id === "string" ? body.user_id : "";
    const role = body?.role;
    if (!UUID_RE.test(targetId) || (role !== "admin" && role !== "member")) {
      return NextResponse.json({ success: false, error: "Invalid body." }, { status: 400 });
    }

    const resolved = await resolveConvRole(serverClient, params.id, user.id);
    if ("error" in resolved) return resolved.error;
    if (resolved.myRole !== "owner") {
      return NextResponse.json({ success: false, error: "المالك بس هو اللي يدير الأدمنية." }, { status: 403 });
    }
    if (targetId === user.id) {
      return NextResponse.json({ success: false, error: "مينفعش تغيّر دورك بنفسك." }, { status: 400 });
    }

    const { data: target } = await serverClient
      .from("conversation_participants")
      .select("role")
      .eq("conversation_id", params.id)
      .eq("participant_id", targetId)
      .maybeSingle();
    if (!target) {
      return NextResponse.json({ success: false, error: "العضو مش موجود في الجروب." }, { status: 404 });
    }
    if (target.role === "owner") {
      return NextResponse.json({ success: false, error: "مينفعش تغيّر دور مالك الجروب." }, { status: 400 });
    }

    const { error: upError } = await serverClient
      .from("conversation_participants")
      .update({ role })
      .eq("conversation_id", params.id)
      .eq("participant_id", targetId);
    if (upError) {
      console.error("[members] PATCH", upError);
      return NextResponse.json({ success: false, error: "تعذّر تحديث الدور." }, { status: 500 });
    }

    const { socialNotify } = await import("@/lib/community/handlers");
    void socialNotify(
      serverClient,
      targetId,
      role === "admin" ? "👑 مسؤول جروب" : "👥 تحديث دور",
      role === "admin" ? "أصبحت مسؤولًا في جروب مذاكرة." : "تم تنزيل دورك لعضو عادي في جروب مذاكرة.",
      "/inbox",
    );

    return NextResponse.json({ success: true });
  } catch (e) {
    console.error("[members] PATCH unexpected", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}

/** DELETE — إزالة عضو (المالك أي حد، الأدمن عضو عادي) أو مغادرة الجروب بنفسي */
export async function DELETE(req: Request, { params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  try {
    const serverClient = await (await import("@/lib/supabase/server")).createClient();
    const { data: { user }, error: authError } = await serverClient.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    }
    if (!UUID_RE.test(params.id)) {
      return NextResponse.json({ success: false, error: "Invalid id." }, { status: 400 });
    }

    const body = await req.json().catch(() => null);
    const targetId = typeof body?.user_id === "string" ? body.user_id : "";
    if (!UUID_RE.test(targetId)) {
      return NextResponse.json({ success: false, error: "Invalid body." }, { status: 400 });
    }

    const resolved = await resolveConvRole(serverClient, params.id, user.id);
    if ("error" in resolved) return resolved.error;
    const myRole = resolved.myRole;
    if (myRole === null) {
      return NextResponse.json({ success: false, error: "You are not a participant." }, { status: 403 });
    }

    const leaving = targetId === user.id;
    const { data: target } = await serverClient
      .from("conversation_participants")
      .select("role")
      .eq("conversation_id", params.id)
      .eq("participant_id", targetId)
      .maybeSingle();
    if (!target) {
      return NextResponse.json({ success: false, error: "العضو مش موجود في الجروب." }, { status: 404 });
    }
    const targetRole = (target.role as string) ?? "member";

    if (targetRole === "owner") {
      return NextResponse.json({ success: false, error: "مينفعش يشيل مالك الجروب." }, { status: 400 });
    }

    if (leaving) {
      // مغادرة: لو المالك عايز يسيّب لازم يسيّب حد أدمن قبلها
      if (myRole === "owner") {
        const { data: otherAdmins } = await serverClient
          .from("conversation_participants")
          .select("participant_id")
          .eq("conversation_id", params.id)
          .in("role", ["owner", "admin"])
          .neq("participant_id", user.id);
        if ((otherAdmins ?? []).length === 0) {
          return NextResponse.json({ success: false, error: "عيّن أدمن قبل ما تسيّب الجروب." }, { status: 400 });
        }
      }
    } else {
      // إزالة غيري: المالك يشيل أي حد، الأدمن يشيل عضو عادي بس
      const allowed = myRole === "owner" || (myRole === "admin" && targetRole === "member");
      if (!allowed) {
        return NextResponse.json({ success: false, error: "مش مسموح لك تشيل العضو ده." }, { status: 403 });
      }
    }

    const { error: delError } = await serverClient
      .from("conversation_participants")
      .delete()
      .eq("conversation_id", params.id)
      .eq("participant_id", targetId);
    if (delError) {
      console.error("[members] DELETE", delError);
      return NextResponse.json({ success: false, error: "تعذّر إزالة العضو." }, { status: 500 });
    }

    if (!leaving) {
      const { socialNotify } = await import("@/lib/community/handlers");
      void socialNotify(serverClient, targetId, "👥 جروب مذاكرة", "تم إزالتك من جروب مذاكرة.", "/inbox");
    }

    return NextResponse.json({ success: true, left: leaving });
  } catch (e) {
    console.error("[members] DELETE unexpected", e);
    return NextResponse.json({ success: false, error: "Unexpected error." }, { status: 500 });
  }
}
